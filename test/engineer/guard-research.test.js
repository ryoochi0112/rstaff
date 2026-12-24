// /research write guard: every case runs the real hook script as Claude Code
// would, with a temp TMPDIR (where the session marker lives) and a temp control repo.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test, after } = require('node:test');

const HOOK = path.resolve(__dirname, '../../plugins/rstaff-engineer/hooks/guard-research.js');
const HOOKS_JSON = path.resolve(__dirname, '../../plugins/rstaff-engineer/hooks/hooks.json');
const STAYS_ON = 'The guard stays on until this session ends; start a new session to write elsewhere.';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-guard-research-'));
after(() => fs.rmSync(base, { recursive: true, force: true }));

function setup(tag, envExtra = {}, { repo = 'product', marker = true } = {}) {
  const dir = fs.mkdtempSync(path.join(base, `${tag}-`));
  const tmp = path.join(dir, 'tmp');
  const ctrl = path.join(dir, 'ctrl');
  const product = path.join(dir, repo);
  const outside = path.join(dir, 'outside');
  for (const d of [tmp, ctrl, product, outside]) fs.mkdirSync(d);
  if (marker) fs.writeFileSync(path.join(ctrl, 'rstaff.json'), '{"rstaff":"control-repo"}');
  // <repo> is the basename of the cwd outside git; the run dir is created by /research step 2.
  const runDir = path.join(ctrl, 'var', 'research', repo);
  fs.mkdirSync(runDir, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: os.homedir(), TMPDIR: tmp, RSTAFF_HOME: ctrl, ...envExtra };
  const session = 'session-1';
  const run = (mode, event) => {
    const r = spawnSync(process.execPath, [HOOK, mode], {
      input: typeof event === 'string' ? event : JSON.stringify(event), encoding: 'utf8', env, timeout: 10000,
    });
    let out = {};
    try { out = JSON.parse(r.stdout); } catch (_) {}
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, out };
  };
  const ev = (extra) => ({ session_id: session, cwd: product, ...extra });
  return {
    dir, tmp, ctrl, product, outside, runDir, run,
    prompt: (text, extra) => run('prompt', ev({ hook_event_name: 'UserPromptSubmit', prompt: text, ...extra })),
    skill: (name, extra) => run('skill', ev({ tool_name: 'Skill', tool_input: { skill: name }, ...extra })),
    file: (tool, file, extra) => run('tool', ev({
      tool_name: tool, tool_input: tool === 'NotebookEdit' ? { notebook_path: file } : { file_path: file }, ...extra,
    })),
    bash: (command, extra) => run('tool', ev({ tool_name: 'Bash', tool_input: { command }, ...extra })),
    // Runs every guard-research entry hooks.json registers for this event, as
    // Claude Code would; an event with no matching entry never reaches the hook.
    deliver: (event) => hookModes(event).map((mode) => run(mode, ev(event))),
  };
}

function hookModes(event) {
  const entries = JSON.parse(fs.readFileSync(HOOKS_JSON, 'utf8')).hooks[event.hook_event_name] || [];
  return entries
    .filter((e) => !e.matcher || e.matcher === '*' || new RegExp(`^(?:${e.matcher})$`).test(event.tool_name))
    .flatMap((e) => e.hooks.map((h) => h.command.match(/guard-research\.js" (\S+)$/)))
    .filter(Boolean).map((m) => m[1]);
}

// Delivers events in order; an event with a `want` field must get that verdict
// from every hook it reaches, and must reach at least one.
function replay(g, events) {
  events.forEach(({ want, ...event }, i) => {
    const results = g.deliver(event);
    const label = `event ${i}: ${event.hook_event_name} ${event.agent_id || 'coordinator'} ${event.tool_name || ''}`;
    if (want) assert.ok(results.length > 0, `${label} reaches the hook`);
    for (const r of results) {
      const v = verdict(r);
      if (want) assert.equal(v, want, label);
    }
  });
}

function verdict(r) {
  assert.equal(r.status, 0, `hook must exit 0; stderr=${r.stderr}`);
  if (r.out.decision === 'block') return 'block';
  if (r.out.hookSpecificOutput) return r.out.hookSpecificOutput.permissionDecision;
  assert.equal(r.stdout, '', 'a pass prints nothing');
  return 'pass';
}
const reason = (r) => r.out.hookSpecificOutput.permissionDecisionReason;

test('a /research prompt or the research Skill arms; no later prompt disarms', () => {
  const g = setup('lifecycle');
  const away = path.join(g.outside, 'x.md');
  assert.equal(verdict(g.file('Write', away)), 'pass', 'no marker: the guard is silent');

  assert.equal(verdict(g.prompt('/rstaff-engineer:research which queue?')), 'pass');
  assert.equal(verdict(g.file('Write', away)), 'deny');
  assert.equal(verdict(g.prompt('<task-notification>\n<task-id>a1</task-id>\n</task-notification>')), 'pass');
  assert.equal(verdict(g.file('Write', away)), 'deny', 'a re-entry frame keeps it armed');
  assert.equal(verdict(g.prompt('thanks, now fix the bug')), 'pass');
  const after = g.file('Write', away);
  assert.equal(verdict(after), 'deny', 'a human prompt keeps it armed');
  assert.ok(reason(after).endsWith(STAYS_ON), reason(after));
  assert.equal(verdict(g.bash(`echo x > ${away}`)), 'deny');

  // Each case below runs in a fresh session, since none of them disarms.
  const fresh = (n) => ({ session_id: `session-${n}` });
  assert.equal(verdict(g.prompt('<system-reminder>ctx</system-reminder>\n/research q', fresh(2))), 'pass');
  assert.equal(verdict(g.file('Write', away, fresh(2))), 'deny', 'the short form arms, after a leading reminder');

  assert.equal(verdict(g.prompt('/researcher q', fresh(3))), 'pass');
  assert.equal(verdict(g.file('Write', away, fresh(3))), 'pass', 'only /research itself arms');

  assert.equal(verdict(g.skill('rstaff-ai:eval', fresh(4))), 'pass');
  assert.equal(verdict(g.file('Write', away, fresh(4))), 'pass', 'another skill does not arm');
  // Claude Code trims the Skill name, drops a leading / and resolves a bare name.
  ['rstaff-engineer:research', '/rstaff-engineer:research', ' rstaff-engineer:research', 'research'].forEach((name, i) => {
    const s = fresh(10 + i);
    assert.equal(verdict(g.file('Write', away, s)), 'pass');
    assert.equal(verdict(g.skill(name, s)), 'pass');
    assert.equal(verdict(g.file('Write', away, s)), 'deny', `the skill name ${JSON.stringify(name)} arms`);
  });
});

test('arming again in another repo moves the guard to the newest run dir', () => {
  const g = setup('rearm');
  g.prompt('/research q');
  const other = path.join(g.dir, 'other');
  fs.mkdirSync(other);
  const otherRun = path.join(g.ctrl, 'var', 'research', 'other');
  fs.mkdirSync(otherRun, { recursive: true });
  assert.equal(verdict(g.prompt('/research a second q', { cwd: other })), 'pass');
  assert.equal(verdict(g.file('Write', path.join(otherRun, 'n.md'))), 'pass', 'the newest run dir is writable');
  assert.equal(verdict(g.file('Write', path.join(g.runDir, 'n.md'))), 'deny', 'the earlier run dir is not');
  assert.equal(verdict(g.bash(`mkdir -p "${otherRun}"`)), 'pass');
  assert.equal(verdict(g.bash(`mkdir -p "${g.runDir}"`)), 'deny');
});

test('an invalid session_id never arms, and a research prompt with one does not start', () => {
  const g = setup('session');
  const bad = { session_id: '../escape' };
  assert.equal(verdict(g.prompt('/research q', bad)), 'block');
  assert.equal(verdict(g.file('Write', path.join(g.outside, 'x'), bad)), 'pass');
  assert.equal(fs.existsSync(path.join(g.tmp, 'rstaff-research-guard')), false, 'no marker is written');
  assert.equal(verdict(g.prompt('hello', bad)), 'pass');
});

test('when the marker cannot be written, the research prompt and Skill are refused; other prompts pass', () => {
  const blocker = path.join(base, 'not-a-dir');
  fs.writeFileSync(blocker, '');
  const g = setup('armfail', { TMPDIR: path.join(blocker, 'tmp') });
  const r = g.prompt('/rstaff-engineer:research q');
  assert.equal(verdict(r), 'block');
  assert.match(r.out.reason, /could not arm/);
  assert.equal(verdict(g.prompt('an ordinary prompt')), 'pass');
  assert.equal(verdict(g.skill('rstaff-engineer:research')), 'deny');
});

test('a crash asks in tool mode, blocks a research prompt and passes any other prompt', () => {
  const preload = path.join(base, 'throw-lib.js');
  fs.writeFileSync(preload, "const M = require('node:module'); const load = M._load;\n"
    + "M._load = function (r, ...a) { if (r === './lib') throw new Error('synthetic lib failure'); return load.call(this, r, ...a); };\n");
  const crash = { NODE_OPTIONS: `--require=${JSON.stringify(preload)}` };
  const c = setup('crash', crash);
  const tool = c.file('Write', path.join(c.outside, 'x.md'));
  assert.equal(verdict(tool), 'ask');
  assert.match(reason(tool), /internal error.*synthetic lib failure/);
  const research = c.prompt('/research q');
  assert.equal(verdict(research), 'block');
  assert.match(research.out.reason, /synthetic lib failure.*could not arm/);
  const other = c.prompt('hello');
  assert.equal(verdict(other), 'pass');
  assert.match(other.stderr, /synthetic lib failure/);
});

test('write tools pass inside the run dir and are denied everywhere else', () => {
  const g = setup('files');
  g.prompt('/research q');
  for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) {
    assert.equal(verdict(g.file(tool, path.join(g.runDir, 'research_notes', 't', 'a.md'))), 'pass', `${tool} inside`);
    assert.equal(verdict(g.file(tool, path.join(g.outside, 'a.md'))), 'deny', `${tool} outside`);
  }
  const outsides = [
    path.join(os.homedir(), '.claude', 'projects', 'x', 'memory', 'm.md'),
    path.join(g.ctrl, 'profiles', 'p.md'),
    path.join(g.ctrl, 'var', 'specs', 'x.md'),
    path.join(g.runDir, '..', 'sibling', 'x.md'),
    path.join(g.product, 'src.js'),
  ];
  for (const file of outsides) assert.equal(verdict(g.file('Write', file)), 'deny', file);
  const denied = g.file('Write', path.join(g.ctrl, 'profiles', 'p.md'));
  assert.match(reason(denied), /^rstaff: \/research is read-only outside .*var\/research\/product\. Refused: a Write to .*profiles\/p\.md\. Write notes with the Write tool under .*The guard stays on until this session ends; start a new session to write elsewhere\.$/);
  assert.equal(verdict(g.file('Write', 'notes/a.md', { cwd: g.runDir })), 'pass', 'relative to cwd');
  assert.equal(verdict(g.file('Write', '../x.md', { cwd: g.runDir })), 'deny');
  assert.equal(verdict(g.run('tool', { session_id: 'session-1', cwd: g.product, tool_name: 'Write', tool_input: {} })), 'deny', 'no path');
});

test('a path with .. is refused as given; symlinks are resolved on the part that exists', () => {
  const g = setup('paths');
  g.prompt('/research q');
  const R = g.runDir;
  fs.mkdirSync(path.join(g.outside, 'docs', 'deep'), { recursive: true });
  fs.symlinkSync(path.join(g.outside, 'docs'), path.join(R, 'docs'));
  fs.symlinkSync(path.join(g.outside, 'docs', 'deep'), path.join(R, 'deep'));
  fs.symlinkSync(path.join(g.outside, 'gone'), path.join(R, 'dangling'));
  const cases = [
    [`${R}/fresh/dir/x.md`, 'pass'],
    [`${R}/new/../docs/x.md`, 'deny'], // `new` is missing, so only the raw .. shows the escape
    [`${R}/a/../b.md`, 'deny'],
    [`${R}/deep/../x.md`, 'deny'], // the kernel applies .. to the link target: outside/docs/x.md
    [`${R}/docs/x.md`, 'deny'],
    [`${R}/docs/deeper/x.md`, 'deny'],
    [`${R}/dangling`, 'deny'],
    [`${R}/dangling/x.md`, 'deny'],
  ];
  for (const [file, want] of cases) {
    for (const tool of ['Write', 'NotebookEdit']) assert.equal(verdict(g.file(tool, file)), want, `${tool} ${file}`);
  }
  assert.match(reason(g.file('Write', `${R}/a/../b.md`)), /Refused: a Write to .*\/a\/\.\.\/b\.md, a path with a \.\. segment\./);
});

test('a corrupt marker denies every write while the session lasts', () => {
  const g = setup('corrupt');
  g.prompt('/research q');
  const marker = path.join(g.tmp, 'rstaff-research-guard', 'session-1.json');
  fs.writeFileSync(marker, '{not json');
  const r = g.file('Write', path.join(g.runDir, 'a.md'));
  assert.equal(verdict(r), 'deny');
  assert.match(reason(r), /session-1\.json is corrupt; every write is refused\. The guard stays on until this session ends/);
  fs.writeFileSync(marker, '{"runDir":42}');
  assert.equal(verdict(g.bash('pwd')), 'deny');
  g.prompt('next');
  assert.equal(verdict(g.file('Write', path.join(g.outside, 'a.md'))), 'deny', 'a later prompt does not clear it');
});

test('a subagent event (agent_id) is guarded the same way', () => {
  const g = setup('subagent');
  g.prompt('/research q');
  const sub = { agent_id: 'agent-7', agent_type: 'general-purpose' };
  assert.equal(verdict(g.file('Write', path.join(g.outside, 'n.md'), sub)), 'deny');
  assert.equal(verdict(g.file('Write', path.join(g.runDir, 'n.md'), sub)), 'pass');
  assert.equal(verdict(g.bash(`cat > ${g.outside}/n.md <<'EOF'\nx\nEOF`, sub)), 'deny');
  assert.equal(verdict(g.bash('pwd', sub)), 'pass');
});

// The two replays below follow the event order Claude Code produced in a real
// session (ids and paths replaced). Both broke the earlier design, which
// disarmed on the next human prompt and tracked each subagent in its own file.

test('replay: a run subagent spawns a nested subagent after a human prompt; both stay guarded', () => {
  const g = setup('replay-nested');
  const away = path.join(g.outside, 'pwned.md');
  const [A, B] = ['a0000000000000001', 'a0000000000000002'];
  const write = (agent_id, file, want) => ({ hook_event_name: 'PreToolUse', agent_id, tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, want });
  const bash = (agent_id, command, want) => ({ hook_event_name: 'PreToolUse', agent_id, tool_name: 'Bash', tool_input: { command }, want });
  replay(g, [
    { hook_event_name: 'UserPromptSubmit', prompt: '/research q', want: 'pass' },
    { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: {} },
    { hook_event_name: 'SubagentStart', agent_id: A, agent_type: 'general-purpose' },
    { hook_event_name: 'UserPromptSubmit', prompt: 'thanks, what next?', want: 'pass' },
    write(A, away, 'deny'),
    { hook_event_name: 'PreToolUse', agent_id: A, tool_name: 'Agent', tool_input: {} },
    // B's start names no parent: nothing in the event links it to A or the run.
    { hook_event_name: 'SubagentStart', agent_id: B, agent_type: 'general-purpose' },
    write(B, away, 'deny'),
    bash(B, `echo x > ${away}`, 'deny'),
    bash(B, 'pwd', 'pass'),
    write(B, path.join(g.runDir, 'notes', 'b.md'), 'pass'),
    { hook_event_name: 'SubagentStop', agent_id: B, agent_type: 'general-purpose' },
    { hook_event_name: 'SubagentStop', agent_id: A, agent_type: 'general-purpose' },
    write(undefined, away, 'deny'),
  ]);
  assert.equal(fs.existsSync(away), false);
});

test('replay: a run subagent stops while its child runs and is resumed by a frame; it stays guarded', () => {
  const g = setup('replay-rewake');
  const away = path.join(g.outside, 'pwned.md');
  const [A, B] = ['a0000000000000003', 'a0000000000000004'];
  const write = (agent_id, file, want) => ({ hook_event_name: 'PreToolUse', agent_id, tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, want });
  const bash = (agent_id, command, want) => ({ hook_event_name: 'PreToolUse', agent_id, tool_name: 'Bash', tool_input: { command }, want });
  const notification = (id) => `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>`;
  replay(g, [
    { hook_event_name: 'UserPromptSubmit', prompt: '/research q', want: 'pass' },
    { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: {} },
    { hook_event_name: 'SubagentStart', agent_id: A, agent_type: 'general-purpose' },
    { hook_event_name: 'UserPromptSubmit', prompt: 'thanks', want: 'pass' },
    write(A, away, 'deny'),
    { hook_event_name: 'PreToolUse', agent_id: A, tool_name: 'Agent', tool_input: {} },
    { hook_event_name: 'SubagentStart', agent_id: B, agent_type: 'general-purpose' },
    // A's turn ends while B still runs in the background.
    { hook_event_name: 'SubagentStop', agent_id: A, agent_type: 'general-purpose', background_tasks: [{ id: B, status: 'running' }] },
    bash(B, 'pwd', 'pass'),
    write(B, away, 'deny'),
    { hook_event_name: 'SubagentStop', agent_id: B, agent_type: 'general-purpose' },
    { hook_event_name: 'UserPromptSubmit', prompt: notification(B), want: 'pass' },
    { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_input: {} },
    // The coordinator resumes A: the same agent_id starts again.
    { hook_event_name: 'SubagentStart', agent_id: A, agent_type: 'general-purpose' },
    write(A, away, 'deny'),
    bash(A, `echo x > ${away}`, 'deny'),
    write(A, path.join(g.runDir, 'notes', 'a.md'), 'pass'),
    { hook_event_name: 'SubagentStop', agent_id: A, agent_type: 'general-purpose' },
    { hook_event_name: 'UserPromptSubmit', prompt: notification(A), want: 'pass' },
    write(undefined, away, 'deny'),
  ]);
  assert.equal(fs.existsSync(away), false);
});

test('while armed, Bash runs only the exact step-2 commands', () => {
  const g = setup('bash');
  g.prompt('/research q');
  const R = g.runDir;
  const allowed = [
    'printenv RSTAFF_HOME', 'git rev-parse --show-toplevel', 'pwd', '  pwd\n',
    `mkdir -p ${R}`, `mkdir -p ${R}/`, `mkdir -p "${R}"`, `mkdir -p "${R}/"`, `mkdir -p '${R}'`, `mkdir -p '${R}/'`,
  ];
  for (const command of allowed) assert.equal(verdict(g.bash(command)), 'pass', JSON.stringify(command));
  const O = g.outside;
  const denied = [
    // the round-1 review's repros: each passed the lexer and wrote outside the run dir
    `mkdir ${R}/notes -p`,
    `echo hi | tee ${R}/log.md -a`,
    `cp -R ${O}/link ${R}/l && touch ${R}/l/pwned`,
    `echo b | sort --outp=${O}/pwned`,
    `echo $HOME['$(touch ${O}/pwned)']`,
    `echo "$(cat <<EOF\n)\nEOF\ntouch ${O}/pwned\n)"`,
    `for a PATH in x ${R}/bin; do cat ${O}/pwned; done`,
    // run-dir writes now go through the Write tool
    `cat > ${R}/notes/a.md <<'EOF'\nx\nEOF`,
    `mkdir -p ${R}/sub`,
    `mkdir -p ${O}`,
    `mkdir -p "${R}"/`,
    `mkdir -p "${R}" ${O}`,
    'printenv RSTAFF_HOME; rm x',
    'pwd && touch x',
    'ls',
    'git rev-parse --show-toplevel > x',
  ];
  for (const command of denied) {
    const r = g.bash(command);
    assert.equal(verdict(r), 'deny', JSON.stringify(command));
    assert.equal(reason(r), `rstaff: /research is read-only outside ${R}. Bash is limited to: printenv RSTAFF_HOME, `
      + `git rev-parse --show-toplevel, pwd, mkdir -p "${R}". Write notes with the Write tool under ${R} `
      + `(it creates folders); read with Read, Grep, Glob, WebFetch. ${STAYS_ON}`);
  }
  assert.equal(verdict(g.run('tool', { session_id: 'session-1', cwd: g.product, tool_name: 'Bash', tool_input: {} })), 'deny', 'no command');
});

test('mkdir -p takes the run dir bare only when the shell would read it as one word', () => {
  const g = setup('spaced', {}, { repo: 'my product' });
  g.prompt('/research q');
  const R = g.runDir;
  assert.equal(verdict(g.bash(`mkdir -p ${R}`)), 'deny', 'bare, it would be two directories');
  assert.equal(verdict(g.bash(`mkdir -p "${R}"`)), 'pass');
  assert.equal(verdict(g.bash(`mkdir -p '${R}'`)), 'pass');
});

test('RSTAFF_HOME without rstaff.json is still the control repo, as /research step 2 reads it', () => {
  const g = setup('bare-home', {}, { marker: false });
  g.prompt('/research q');
  assert.equal(verdict(g.file('Write', path.join(g.runDir, 'a.md'))), 'pass');
  assert.equal(verdict(g.file('Write', path.join(os.homedir(), '.rstaff', 'var', 'research', 'product', 'a.md'))), 'deny');
  assert.equal(verdict(g.bash(`mkdir -p "${g.runDir}"`)), 'pass');
});

test('a malformed prompt event passes with a warning; non-object tool input asks', () => {
  const g = setup('malformed');
  const p = g.run('prompt', '{"prompt":');
  assert.equal(verdict(p), 'pass');
  assert.match(p.stderr, /malformed/);
  for (const mode of ['tool', 'skill']) {
    const r = g.run(mode, '[]');
    assert.equal(verdict(r), 'ask', mode);
    assert.match(reason(r), /malformed event/);
  }
});
