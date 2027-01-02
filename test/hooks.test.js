// rstaff hook contract tests — node:test, zero dependencies.
// Each hook is spawned as Claude Code would (JSON event on stdin) and its
// stdout/stderr contract is asserted. Run: node --test test/
// NOTE: secret literals below are split with `+` so they don't match the
// scanner at authoring time; they reassemble to real formats at runtime.
'use strict';
const assert = require('node:assert');
const { test, after } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const HOOKS = path.join(__dirname, '..', 'plugins', 'rstaff', 'hooks');
const hookPath = script => path.join(HOOKS, script);
const lib = require(path.join(HOOKS, 'lib.js'));
const payloads = require(path.join(__dirname, '..', 'maintainer', 'lib-guard-payloads.js'));
const { rowEvent, fillDirs, makeGuardDirs } = require(path.join(__dirname, '..', 'maintainer', 'lib-guard-selftest.js'));
const { spawnSyncFileStdin } = require(path.join(__dirname, 'fixtures', 'spawn-file-stdin.js'));
const guardDirs = makeGuardDirs();
after(() => guardDirs.cleanup());

function runHook(script, args, event, env, timeout) {
  return runHookRaw(script, args, JSON.stringify(event || {}), env, undefined, timeout);
}
function runHookRaw(script, args, input, env, cwd, timeout) {
  const r = spawnSync(process.execPath, [hookPath(script), ...(args || [])], {
    input,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: os.tmpdir(), ...(env || {}) },
    cwd,
    timeout,
  });
  let out = {};
  try { out = JSON.parse(r.stdout); } catch (_) {}
  return { status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr, out };
}
function runReadEventRaw(input) {
  return spawnSync(process.execPath, [
    '-e',
    'const { readEvent } = require(process.argv[1]); process.stdout.write(JSON.stringify(readEvent()));',
    path.join(HOOKS, 'lib.js'),
  ], { input, encoding: 'utf8' });
}
function additionalContext(r, message) {
  assert.ok(r.out.hookSpecificOutput,
    `${message}: expected hook output; stdout=${JSON.stringify(r.stdout)} stderr=${JSON.stringify(r.stderr)}`);
  return r.out.hookSpecificOutput.additionalContext;
}
const decision = (r) => r.out.hookSpecificOutput && r.out.hookSpecificOutput.permissionDecision;
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

// The hook time budgets count the hook's own CPU time, not wall clock.
// Wall clock also counted scheduler queueing, so every run of 3 concurrent
// `make verify` broke the 500 ms budget while the guard itself used < 40 ms.
// Contention delays CPU work but does not multiply it, so a
// superlinear scan still blows the budget. A killed hook fails the
// exit-status assertion.
const CPU_PRELOAD = path.join(__dirname, 'fixtures', 'cpu-usage-preload.js');
const GUARD_CPU_BUDGET_MS = 500;
// The runaway kill is CPU time too: `ulimit -t` sends SIGXCPU after
// HOOK_CPU_KILL_S CPU seconds. A 4.5 s wall-clock kill fired on a starved but
// healthy hook under machine load. The long wall timeout only catches a hook
// that blocks without using CPU.
const HOOK_CPU_KILL_S = 5;
const HOOK_WALL_KILL_MS = 120000;
function runHookCpu(hookFile, args, event) {
  const r = spawnSyncFileStdin('/bin/sh', ['-c', `ulimit -t ${HOOK_CPU_KILL_S}; exec "$@"`, 'sh',
    process.execPath, '--require', CPU_PRELOAD, hookFile, ...args], {
    input: JSON.stringify(event),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: os.tmpdir() },
    timeout: HOOK_WALL_KILL_MS,
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  });
  let out = {};
  try { out = JSON.parse(r.stdout); } catch (_) {}
  const reported = (r.output && r.output[3]) || '';
  const cpuMs = /^\d+(\.\d+)?$/.test(reported) ? Number(reported) : NaN;
  return { status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr, out, cpuMs };
}
function runGuardCpu(command, cwd) {
  return runHookCpu(path.join(HOOKS, 'guard-bash.js'), [], { ...bash(command), ...(cwd ? { cwd } : {}) });
}
function assertCpuBudget(r, label) {
  assert.ok(Number.isFinite(r.cpuMs), `${label}: the CPU preload must report a usage figure`);
  assert.ok(r.cpuMs < GUARD_CPU_BUDGET_MS,
    `${label} must use < ${GUARD_CPU_BUDGET_MS}ms of hook CPU; used ${r.cpuMs.toFixed(1)}ms`);
}
// A genuine control repo is marked by rstaff.json.
const mkctrl = (tag) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rstaff-${tag}-`));
  fs.writeFileSync(path.join(dir, 'rstaff.json'), '{"rstaff":"control-repo"}');
  return dir;
};

// See fixtures/spawn-file-stdin.js: large input through a spawnSync pipe can hang.
test('the CPU-budget runner hands the hook its whole event as a file, not a pipe', () => {
  const probe = path.join(guardDirs.plain, 'stdin-probe.js');
  fs.writeFileSync(probe, `const fs = require('node:fs');
    const isFile = fs.fstatSync(0).isFile();
    process.stdout.write(JSON.stringify({ isFile, event: JSON.parse(fs.readFileSync(0, 'utf8')) }));`);
  const event = bash('é'.repeat(70 * 1024));
  const r = runHookCpu(probe, [], event);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.isFile, true, 'stdin must be a regular file');
  assert.deepEqual(r.out.event, event);
  assert.ok(Number.isFinite(r.cpuMs), 'fd 3 must still carry the CPU figure');
});

test('guard payload corpus is populated and rot-pinned', () => {
  const corpora = [
    ['bashDeny', payloads.bashDeny],
    ['bashAsk', payloads.bashAsk],
    ['bashPass', payloads.bashPass],
    ['secretDeny', payloads.secretDeny],
    ['secretClean', payloads.secretClean],
  ];
  assert.equal(payloads.bashDeny.length, 25);
  assert.equal(payloads.bashAsk.length, 130);
  assert.equal(payloads.bashPass.length, 60);
  assert.equal(payloads.secretDeny.length, 10);
  assert.equal(payloads.secretClean.length, 6);
  const ids = [];
  for (const [name, rows] of corpora) {
    assert.ok(rows.length > 0, `${name} must be non-empty`);
    ids.push(...rows.map((row) => row.id));
  }
  assert.equal(new Set(ids).size, ids.length, 'guard payload row ids must be unique');
});

test('deny-tier hook set is explicit, non-empty, and uses the strict event reader', () => {
  const expected = new Set(['guard-bash.js', 'secret-scan.js']);
  const sources = new Map(fs.readdirSync(HOOKS).filter(file => file.endsWith('.js'))
    .map(file => [file, fs.readFileSync(path.join(HOOKS, file), 'utf8')]));
  const actual = new Set([...sources]
    .filter(([file, source]) => file !== 'lib.js' && /\b(?:denyTool|askTool|blockPrompt)\b/.test(source))
    .map(([file]) => file));

  assert.ok(actual.size > 0, 'deny-tier hook discovery must not be empty');
  for (const file of actual) {
    assert.ok(expected.has(file), `unexpected deny-tier hook: ${file}`);
  }
  for (const file of expected) {
    assert.ok(actual.has(file), `expected deny-tier hook is missing: ${file}`);
    assert.match(sources.get(file), /\breadEventStrict\s*\(/,
      `${file} must call readEventStrict`);
  }
});

test('malformed events ask in every deny-tier PreToolUse hook', () => {
  const cases = [
    ['A32 guard-bash', 'guard-bash.js', []],
    ['A33 secret-scan file', 'secret-scan.js', ['file']],
  ];
  for (const [label, script, args] of cases) {
    const r = runHookRaw(script, args, '{"tool_input":');
    assert.equal(r.status, 0, `${label} must exit zero`);
    assert.equal(decision(r), 'ask', `${label} must ask on malformed stdin`);
    assert.match(r.out.hookSpecificOutput.permissionDecisionReason, /malformed event/i,
      `${label} reason must name the malformed event`);
  }
});

test('non-object JSON asks in every deny-tier PreToolUse hook', () => {
  const cases = [
    ['guard-bash null', 'guard-bash.js', [], 'null'],
    ['guard-bash array', 'guard-bash.js', [], '[]'],
    ['guard-bash number', 'guard-bash.js', [], '123'],
    ['guard-bash string', 'guard-bash.js', [], '"x"'],
    ['secret-scan file null', 'secret-scan.js', ['file'], 'null'],
    ['secret-scan file array', 'secret-scan.js', ['file'], '[]'],
    ['secret-scan file number', 'secret-scan.js', ['file'], '123'],
    ['secret-scan file string', 'secret-scan.js', ['file'], '"x"'],
  ];
  for (const [label, script, args, input] of cases) {
    const r = runHookRaw(script, args, input);
    assert.equal(r.status, 0, `${label} must exit zero`);
    assert.equal(decision(r), 'ask', `${label} must ask`);
  }
});

test('valid non-object JSON does not crash context hooks', () => {
  const lonely = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-non-object-event-cwd-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-non-object-event-home-'));
  const hooks = [['guard-context.js', []]];
  try {
    for (const input of ['null', '[]', '123', '"x"']) {
      for (const [script, args] of hooks) {
        const r = runHookRaw(script, args, input, { HOME: fakeHome }, lonely);
        assert.equal(r.status, 0,
          `${script} must exit zero on raw input ${JSON.stringify(input)}; stderr=${JSON.stringify(r.stderr)}`);
      }
    }
  } finally {
    fs.rmSync(lonely, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('guard-context ceiling tiers name only shipped commands and include a handoff note', () => {
  const ctrl = mkctrl('guard-context-handoff');
  const transcript = path.join(ctrl, 'transcript.jsonl');
  const contextAt = (tokens, sessionId) => {
    fs.writeFileSync(transcript, JSON.stringify({
      type: 'assistant',
      message: { usage: { cache_read_input_tokens: tokens } },
    }) + '\n');
    return additionalContext(runHook('guard-context.js', [], {
      cwd: ctrl,
      transcript_path: transcript,
      session_id: sessionId,
    }, { RSTAFF_HOME: ctrl, RSTAFF_CONTEXT_WARN: '200000', RSTAFF_CONTEXT_INSIST: '400000' }), `guard-context tier at ${tokens} tokens`);
  };

  const warning = contextAt(250000, 'handoff-warning');
  const exceeded = contextAt(450000, 'handoff-exceeded');
  assert.match(warning, /⚠/);
  assert.match(exceeded, /⛔/);
  for (const context of [warning, exceeded]) {
    assert.match(context, /handoff note/i);
    for (const [, name] of context.matchAll(/`\/([A-Za-z0-9_-]+)`/g)) {
      assert.ok(
        fs.readdirSync(path.join(__dirname, '..', 'plugins')).some(owner =>
          fs.existsSync(path.join(__dirname, '..', 'plugins', owner, 'commands', `${name}.md`))),
        `/${name} must have a shipped plugin command`
      );
    }
  }
});

test('readEvent normalizes non-object JSON and preserves event objects', () => {
  for (const input of ['null', '[]', '123', '"x"', 'true']) {
    const r = runReadEventRaw(input);
    assert.equal(r.status, 0, `readEvent must not throw on ${input}`);
    assert.deepEqual(JSON.parse(r.stdout), {}, `${input} must normalize to an empty event`);
  }

  const object = { cwd: '/tmp/example', nested: { ok: true } };
  const objectRun = runReadEventRaw(JSON.stringify(object));
  assert.equal(objectRun.status, 0);
  assert.deepEqual(JSON.parse(objectRun.stdout), object);

  const emptyRun = runReadEventRaw('');
  assert.equal(emptyRun.status, 0);
  assert.deepEqual(JSON.parse(emptyRun.stdout), {});
});

test('P43 empty or whitespace stdin passes silently in strict and lenient reader hooks', () => {
  const lonely = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-empty-event-cwd-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-empty-event-home-'));
  const hooks = [
    ['guard-bash.js', []],
    ['secret-scan.js', ['file']],
    ['guard-context.js', []],
  ];
  try {
    for (const input of ['', ' \n\t']) {
      for (const [script, args] of hooks) {
        const r = runHookRaw(script, args, input,
          { HOME: fakeHome }, lonely);
        assert.equal(r.status, 0, `${script} must exit zero on ${JSON.stringify(input)}`);
        assert.equal(r.stdout, '', `${script} must pass silently on ${JSON.stringify(input)}`);
      }
    }
  } finally {
    fs.rmSync(lonely, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('secret-scan prompt mode warns and passes on malformed stdin', () => {
  const r = runHookRaw('secret-scan.js', ['prompt'], 'not json at all');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '', 'malformed prompt event must not emit a block decision');
  assert.notEqual(r.stderr, '', 'malformed prompt event must warn on stderr');
});

// --- guard-bash ---------------------------------------------------------
test('guard-bash denies verify-gate bypasses', () => {
  for (const row of payloads.bashDeny) {
    const r = runHook('guard-bash.js', [], rowEvent(row, guardDirs));
    assert.equal(decision(r), 'deny', `expected deny: ${row.id} ${row.command}`);
  }
});
test('guard-bash asks before destructive commands', () => {
  for (const row of payloads.bashAsk) {
    const r = runHook('guard-bash.js', [], rowEvent(row, guardDirs));
    assert.equal(decision(r), 'ask', `expected ask: ${row.id} ${row.command}`);
  }
});
test('guard-bash passes normal commands silently', () => {
  for (const row of payloads.bashPass) {
    const r = runHook('guard-bash.js', [], rowEvent(row, guardDirs));
    assert.equal(r.stdout, '', `expected silent pass: ${row.id} ${row.command}`);
    assert.equal(r.status, 0);
  }
});
test('guard-bash asks before git stash --all from a control-repo subfolder, not before its relative rm -rf var', () => {
  const sub = path.join(guardDirs.control, 'plugins');
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(decision(runHook('guard-bash.js', [], { ...bash('git stash -a'), cwd: sub })), 'ask');
  const rm = runHook('guard-bash.js', [], { ...bash('rm -rf var'), cwd: sub });
  assert.equal(rm.stdout, '', 'rm -rf var in a subfolder names that subfolder\'s var/, not the store');
  assert.equal(rm.status, 0);
});
test('guard-bash asks for the control repo named through a symlink or through its real path', () => {
  const link = path.join(path.dirname(guardDirs.control), 'control-link');
  fs.symlinkSync(guardDirs.control, link);
  for (const dir of [link, fs.realpathSync(guardDirs.control)]) {
    for (const template of ['git -C {control} stash -a', 'cd {control} && git stash -a', 'rm -rf {control}/var']) {
      const command = fillDirs(template, { control: dir });
      assert.equal(decision(runHook('guard-bash.js', [], { ...bash(command), cwd: guardDirs.plain })), 'ask', command);
    }
  }
});
test('guard-bash asks for a recursive rm of the control repo var/ through a path with a space, in any quoting', () => {
  const spaced = path.join(path.dirname(guardDirs.control), 'sp ace');
  const control = path.join(spaced, 'control');
  const plain = path.join(spaced, 'plain');
  fs.mkdirSync(control, { recursive: true });
  fs.mkdirSync(plain, { recursive: true });
  fs.writeFileSync(path.join(control, 'rstaff.json'), '');
  const single = (text) => `'${text.replace(/'/g, `'\\''`)}'`;
  const double = (text) => `"${text.replace(/["$`\\]/g, '\\$&')}"`;
  const run = (command) => runHook('guard-bash.js', [], { ...bash(command), cwd: guardDirs.plain });
  for (const command of [
    `rm -rf ${single(`${control}/var`)}`,
    `rm -rf ${double(`${control}/var/store/`)}`,
    `rm -rf ${single(control)}/var`,
    `rm -rf ${control.replace(/[^\w@%+=:,./-]/g, '\\$&')}/var`,
    `rm -rf ${single(`${plain}/var`)}`,
  ]) {
    assert.equal(decision(run(command)), 'ask', command);
  }
  const r = run(`rm -rf ${single(`${control}/var/sessions`)}`);
  assert.equal(r.stdout, '', 'a var/ subfolder other than the store passes');
  assert.equal(r.status, 0);
});
test('guard-bash asks for a cd or git -C into the control repo through a path with a space, in any quoting', () => {
  const spaced = path.join(path.dirname(guardDirs.control), 'sp ace 2');
  const control = path.join(spaced, 'control');
  const plain = path.join(spaced, 'plain');
  fs.mkdirSync(control, { recursive: true });
  fs.mkdirSync(plain, { recursive: true });
  fs.writeFileSync(path.join(control, 'rstaff.json'), '');
  const single = (text) => `'${text.replace(/'/g, `'\\''`)}'`;
  const double = (text) => `"${text.replace(/["$`\\]/g, '\\$&')}"`;
  const escaped = (text) => text.replace(/[^\w@%+=:,./-]/g, '\\$&');
  const run = (command) => runHook('guard-bash.js', [], { ...bash(command), cwd: guardDirs.plain });
  for (const command of [
    `cd ${single(spaced)}/control && git stash -a`,
    `cd ${single(spaced)}/control && rm -rf var`,
    `cd ${double(spaced)}/control && git stash -a`,
    `cd ${escaped(control)} && git stash -a`,
    `git -C ${escaped(control)} stash -a`,
    `git -C ${single(spaced)}/control stash -a`,
    `cd ${single(spaced)}/plain && git stash -a`,
    `git -C ${escaped(plain)} stash -a`,
  ]) {
    assert.equal(decision(run(command)), 'ask', command);
  }
});

test('guard-bash extracts -c shell bodies after a bare assignment and from clustered flags', () => {
  for (const command of [
    'x=1 bash -c "git commit --no-verify -m x"',
    'bash -ec "git commit --no-verify -m x"',
  ]) {
    assert.equal(decision(runHook('guard-bash.js', [], bash(command))), 'deny',
      `expected deny: ${command}`);
  }
});

test('guard-bash shell executors do not consume arguments from later lines', () => {
  for (const command of [
    'eval "$(ssh-agent -s)"\ngit commit -m "docs: note that --no-verify is forbidden"',
    'bash -x\n-c "git commit --no-verify -m x"',
  ]) {
    const r = runHook('guard-bash.js', [], bash(command));
    assert.equal(r.status, 0, `expected zero exit: ${command}`);
    assert.equal(r.stdout, '', `expected silent pass: ${command}`);
  }

  assert.equal(decision(runHook('guard-bash.js', [], bash(
    'eval git commit --no-verify -m x',
  ))), 'deny', 'same-line multi-argument eval must still expose the bypass');
});

test('guard-bash shell-body recursion stops at depth 4', () => {
  const bypass = 'git commit --no-' + 'verify -m x';
  const nest = (body, depth) => {
    for (let i = 0; i < depth; i += 1) body = `bash -c ${JSON.stringify(body)}`;
    return body;
  };

  assert.equal(decision(runHook('guard-bash.js', [], bash(nest(bypass, 4)))), 'deny',
    'a body at depth 4 must still be scanned');
  const beyondDepth = runHook('guard-bash.js', [], bash(nest(bypass, 5)));
  assert.equal(beyondDepth.status, 0);
  assert.equal(beyondDepth.stdout, '', 'a body deeper than 4 is the documented residual');
});

test('guard-bash scans every extracted body whole within the extraction budget', () => {
  const bypass = 'git commit --no-' + 'verify -m x';
  const large = 'x'.repeat(70 * 1024);
  let deep = `${'x'.repeat(200 * 1024)}; ${bypass}`;
  for (let i = 0; i < 4; i += 1) deep = `bash -c ${JSON.stringify(deep)}`;
  const cases = [
    ['70 KiB body ending in bypass', `bash -c "${large}; ${bypass}"`],
    ['four-deep 200 KiB body ending in bypass', deep],
    ['large body before bypass body', `bash -c "${large}"; bash -c "${bypass}"`],
    ['bypass body before large body', `bash -c "${bypass}"; bash -c "${large}"`],
  ];
  for (const [label, command] of cases) {
    const r = runGuardCpu(command);
    assert.equal(r.status, 0,
      `${label} must exit zero rather than be killed; signal=${r.signal} stderr=${JSON.stringify(r.stderr)}`);
    assert.equal(decision(r), 'deny', `${label} must deny`);
    assertCpuBudget(r, label);
  }
});

test('guard-bash passes a 1 MiB benign command within the hook time budget', () => {
  const r = runGuardCpu(`echo ${'x'.repeat(1024 * 1024)}`);
  assert.equal(r.status, 0,
    `1 MiB benign echo must exit zero rather than be killed; signal=${r.signal} stderr=${JSON.stringify(r.stderr)}`);
  assert.equal(r.stdout, '', '1 MiB benign echo must pass silently');
  assertCpuBudget(r, '1 MiB benign echo');
});

test('guard-bash push-tier rules stay within the hook time budget', () => {
  const cases = [
    ['late +refspec', 'git push origin ' + 'a '.repeat(80000) + '+main', 'ask'],
    ['many +refspecs', 'git push origin ' + '+a '.repeat(80000), 'ask'],
    ['force followed by empty quotes', 'git push origin main -f' + '""'.repeat(80000) + '$X', 'ask'],
    ['many force-with-lease tokens', 'git push origin main ' + '--force-with-lease '.repeat(40000) + 'x', 'pass'],
  ];
  for (const [label, command, expected] of cases) {
    const r = runGuardCpu(command);
    assert.equal(r.status, 0,
      `${label} must exit zero rather than be killed; signal=${r.signal} stderr=${JSON.stringify(r.stderr)}`);
    const actual = decision(r) || (r.stdout === '' ? 'pass' : 'invalid');
    assert.equal(actual, expected, `${label} must ${expected}`);
    assertCpuBudget(r, label);
  }
});

// A single-sample wall-clock comparison against HEAD with a 500 ms margin flexed
// with machine load under parallel `node --test` runs,
// so the gate is the hooks.json timeout (expected to fail open; not measured) — a bound that cannot drift
// from the production contract. The scan is single-pass, so the
// 200 KB line (the original adversarial input, ~2-4 s before) runs in well under
// 100 ms and sits >50x inside the budget. The push-tier fixtures above own the
// per-case budget.
test('guard-bash scan stays inside the hooks.json timeout on 200 KB push lines', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(HOOKS, 'hooks.json'), 'utf8'));
  const entry = hooks.hooks.PreToolUse.flatMap((candidate) => candidate.hooks)
    .find((hook) => hook.command.includes('guard-bash.js'));
  assert.ok(entry && entry.timeout > 0, 'guard-bash must carry a hooks.json timeout');
  const budgetMs = entry.timeout * 1000;
  // Two shapes: one where the push matcher succeeds at the first `git`, and
  // one where every `git` token is a failing-match start (an unbounded option
  // loop was quadratic here while the first shape stayed fast, so the early-match
  // pin alone proved nothing).
  const cases = [
    ['early-match push line', '(git push '.repeat(20000) + 'origin main'],
    ['failing-match git -c chain', 'git -c '.repeat(28000) + 'nopush'],
  ];
  for (const [label, command] of cases) {
    const started = performance.now();
    const r = spawnSyncFileStdin(process.execPath, [path.join(HOOKS, 'guard-bash.js')], {
      input: JSON.stringify(bash(command)), encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: os.tmpdir() }, timeout: budgetMs,
    });
    const elapsed = performance.now() - started;
    assert.equal(r.status, 0,
      `${label}: working copy must exit zero inside the ${budgetMs} ms hooks.json timeout; signal=${r.signal} elapsed=${elapsed.toFixed(0)}ms stderr=${JSON.stringify(r.stderr)}`);
    assert.equal(r.stdout, '', `${label}: fixture must pass`);
    assert.ok(elapsed < budgetMs,
      `${label}: working copy must finish inside the ${budgetMs} ms hooks.json timeout; took ${elapsed.toFixed(0)}ms`);
  }
});

// spawnSyncFileStdin hands over a whole event in one read. Claude Code does not: a large
// event arrives in chunks, so both readers must keep reading until end-of-input. `cat`
// closes the pipe when it exits, so the hang spawnSyncFileStdin avoids cannot occur here.
test('hooks read a large event that arrives in chunks through a pipe', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-piped-event-'));
  try {
    const file = path.join(dir, 'event.json');
    const event = bash(`git push --no-verify #${'x'.repeat(200000)}`);
    fs.writeFileSync(file, JSON.stringify(event));
    const piped = (...args) => spawnSync('/bin/sh', ['-c', 'file=$1; shift; cat "$file" | "$@"', 'sh', file, process.execPath, ...args],
      { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: os.tmpdir() }, timeout: 5000 });
    const guard = piped(path.join(HOOKS, 'guard-bash.js'));
    assert.equal(guard.status, 0, guard.stderr);
    assert.equal(JSON.parse(guard.stdout).hookSpecificOutput.permissionDecision, 'deny');
    const context = piped('-e', 'process.stdout.write(String(require(process.argv[1]).readEvent().tool_input?.command.length))',
      path.join(HOOKS, 'lib.js'));
    assert.equal(context.stdout, String(event.tool_input.command.length), context.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('guard-bash T5 destructive rules stay within the hook time budget', () => {
  const cases = [
    ['late recursive rm', 'rm '.repeat(40000) + '-rf /', 'ask'],
    ['many quoted rm targets', 'rm -rf ' + '"/" '.repeat(40000), 'ask'],
    ['quoted rm prose', 'echo ' + '"rm -rf /" '.repeat(40000), 'pass'],
    ['many segments before quoted rm target', 'true; '.repeat(40000) + 'rm -rf "/"', 'ask'],
    ['late quoted rm target', 'x'.repeat(1024 * 1024) + ' rm -rf "/"', 'ask'],
    ['late IFS-obfuscated rm', 'x'.repeat(1024 * 1024) + ' ; rm${IFS}-rf${IFS}/', 'ask'],
    ['many checkout refs before whole-tree syntax', 'git checkout ' + 'a '.repeat(80000) + '-- .', 'pass'],
    ['many non-bare checkout paths', 'git checkout HEAD -- ' + './ '.repeat(80000) + '.', 'pass'],
    ['many restore options', 'git restore ' + '--x '.repeat(40000) + '.', 'ask'],
    ['many restore options before a file', 'git restore ' + '--x '.repeat(40000) + 'src/a.ts', 'pass'],
    ['many branch options before forced deletion', 'git branch ' + '--x '.repeat(40000) + '-D x', 'ask'],
    ['many branch options without forced deletion', 'git branch ' + '--x '.repeat(40000) + 'x', 'pass'],
    ['many branch options before safe deletion', 'git branch ' + '--x '.repeat(40000) + '-d x', 'pass'],
    ['short restore miss still reaches later destructive rule', 'git restore ' + '--staged '.repeat(26) + 'src/a.ts; dd if=/dev/zero of=/dev/sda', 'ask'],
    ['many quoted strings', 'echo ' + '"a" '.repeat(80000), 'pass'],
  ];
  for (const [label, command, expected] of cases) {
    const r = runGuardCpu(command);
    assert.equal(r.status, 0,
      `${label} must exit zero rather than be killed; signal=${r.signal} stderr=${JSON.stringify(r.stderr)}`);
    const actual = decision(r) || (r.stdout === '' ? 'pass' : 'invalid');
    assert.equal(actual, expected, `${label} must ${expected}`);
    assertCpuBudget(r, label);
  }
});

test('guard-bash var-store rules stay within the hook time budget', () => {
  let nested = `${'cd "a b" '.repeat(20000)}; git stash -a`;
  for (let i = 0; i < 4; i += 1) nested = `bash -c ${JSON.stringify(nested)}`;
  const cases = [
    ['many cd words before git stash --all', 'cd a && '.repeat(40000) + 'git stash -a', 'ask'],
    ['many quoted cd targets inside nested bodies', nested, 'ask'],
    ['many var targets with a cd', 'cd .. && rm -rf ' + 'x/var '.repeat(40000), 'ask'],
    ['one long target with many var parts', 'rm -rf ' + 'x/var/y'.repeat(30000), 'pass'],
  ];
  for (const [label, command, expected] of cases) {
    const r = runGuardCpu(command, guardDirs.plain);
    assert.equal(r.status, 0,
      `${label} must exit zero rather than be killed; signal=${r.signal} stderr=${JSON.stringify(r.stderr)}`);
    const actual = decision(r) || (r.stdout === '' ? 'pass' : 'invalid');
    assert.equal(actual, expected, `${label} must ${expected}`);
    assertCpuBudget(r, label);
  }
});

test('guard-bash shell-body extraction stays linear on pathological input', () => {
  // The fixture cannot instantiate Claude Code's hooks.json supervisor; the
  // 4.5s child timeout models its configured 5s kill with assertion headroom.
  const cases = [
    ['repeated parens', '(a '.repeat(80000) + '; rm -rf /', 'ask'],
    ['repeated newlines', 'a\n'.repeat(80000) + 'rm -rf /', 'ask'],
    ['repeated sh', 'sh '.repeat(80000), 'pass'],
    ['repeated bash', 'bash '.repeat(80000) + '; git commit --no-verify -m x', 'deny'],
    ['quoted prose', Array.from({ length: 4000 }, (_, i) => `echo "line ${i} isn't shell prose"`).join('\n'), 'pass'],
    ['escaped double quotes', '\\"'.repeat(80000) + '; rm -rf /', 'ask'],
    ['unterminated shell body', 'bash -c "' + '\\"'.repeat(40000), 'pass'],
    ['unbalanced single quote', "'" + 'a '.repeat(80000) + '; rm -rf /', 'ask'],
  ];
  for (const [label, command, expected] of cases) {
    const r = runGuardCpu(command);
    assert.equal(r.status, 0,
      `${label} must exit zero rather than be killed; signal=${r.signal} stderr=${JSON.stringify(r.stderr)}`);
    const actual = decision(r) || (r.stdout === '' ? 'pass' : 'invalid');
    assert.equal(actual, expected, `${label} must ${expected}`);
    assertCpuBudget(r, label);
  }
});

// A shelled Codex writer is the one dispatch path a PreToolUse hook can see, so
// it is where "route.js is not optional" gets teeth. The label carries the ledger
// coordinates; the hook resolves the ledger from $RSTAFF_HOME and reads the row.
const dispatch = (label) => `node "$P/scripts/delegate.js" codex execute --cwd /w`
  + ` --prompt-file /tmp/b.md --model gpt-5.6-sol --label "${label}"`;
// --- secret-scan ---------------------------------------------------------
test('secret-scan file mode is wired for Bash in hooks.json', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(HOOKS, 'hooks.json'), 'utf8'));
  const entry = hooks.hooks.PreToolUse.find((candidate) =>
    candidate.hooks.some((hook) => hook.command.includes('secret-scan.js" file')));
  assert.ok(entry, 'secret-scan file hook must be present in PreToolUse');
  for (const tool of ['Bash', 'Write', 'Edit', 'MultiEdit']) {
    assert.ok(new RegExp('^(?:' + entry.matcher + ')$').test(tool),
      `secret-scan matcher must include ${tool}`);
  }
});

test('secret-scan file mode ignores a Bash event with no command', () => {
  const r = runHook('secret-scan.js', ['file'], { tool_name: 'Bash', tool_input: {} });
  assert.equal(r.stdout, '');
  assert.equal(r.status, 0);
});

test('secret-scan (file mode) denies known secret formats', () => {
  for (const row of payloads.secretDeny) {
    const r = row.command
      ? runHook('secret-scan.js', ['file'], { tool_name: 'Bash', tool_input: { command: row.command } })
      : runHook('secret-scan.js', ['file'], { tool_input: { content: row.text } });
    assert.equal(decision(r), 'deny', `expected deny for ${row.id} ${row.label}`);
  }
});
test('secret-scan (file mode) scans new_string and edits[] too', () => {
  let r = runHook('secret-scan.js', ['file'], { tool_input: { new_string: 'ghp_' + 'D'.repeat(36) } });
  assert.equal(decision(r), 'deny');
  r = runHook('secret-scan.js', ['file'], { tool_input: { edits: [{ new_string: 'AKIA' + 'ABCDEFGHIJKLMNOP' }] } });
  assert.equal(decision(r), 'deny');
});
test('secret-scan (prompt mode) blocks the prompt', () => {
  const r = runHook('secret-scan.js', ['prompt'], { prompt: 'here is sk-' + 'ant-' + 'e5f6'.repeat(6) });
  assert.equal(r.out.decision, 'block');
});
test('secret-scan passes clean text', () => {
  for (const row of payloads.secretClean) {
    const f = row.command
      ? runHook('secret-scan.js', ['file'], { tool_name: 'Bash', tool_input: { command: row.command } })
      : runHook('secret-scan.js', ['file'], { tool_input: { content: row.text } });
    assert.equal(f.stdout, '', `expected pass (file): ${row.id} ${row.text}`);
    if (row.text) {
      const p = runHook('secret-scan.js', ['prompt'], { prompt: row.text });
      assert.equal(p.stdout, '', `expected pass (prompt): ${row.id} ${row.text}`);
    }
  }
});
test('secret-scan file mode stays fast on a 1 MiB Bash command', () => {
  const r = runHookCpu(path.join(HOOKS, 'secret-scan.js'), ['file'], {
    tool_name: 'Bash',
    tool_input: { command: 'echo ' + 'x'.repeat(1024 * 1024) },
  });
  assert.equal(r.stdout, '');
  assert.equal(r.status, 0, `1 MiB Bash command must exit zero rather than be killed; signal=${r.signal}`);
  assertCpuBudget(r, '1 MiB Bash command');
});
test('secret-scan: Cursor key pattern is active but not over-broad', () => {
  // Cursor's prefix is confirmed `crsr_` + 64 chars (2026-07-21), so PATTERNS now
  // has a regex for it (a real key is covered by the payloads.secretDeny loop above).
  // Guard the lower bound: the bare prefix / a placeholder must NOT trip it, so
  // the pattern can't silently widen into false-positive noise.
  for (const clean of ['CURSOR_API_KEY=<from-env>', 'crsr_short', 'the crsr_ prefix alone']) {
    const r = runHook('secret-scan.js', ['file'], { tool_input: { content: clean } });
    assert.equal(r.stdout, '', `expected pass (file): ${clean}`);
    assert.notEqual(decision(r), 'deny');
  }
});

// --- lib.resolveHome precedence ------------------------------------------
test('resolveHome: env → walk-up → ~/.rstaff', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-rh-'));
  const ctrl = path.join(tmp, 'ctrl');
  fs.mkdirSync(ctrl, { recursive: true });
  fs.writeFileSync(path.join(ctrl, 'rstaff.json'), '{}');
  const prev = process.env.RSTAFF_HOME;
  try {
    process.env.RSTAFF_HOME = ctrl;
    assert.equal(lib.resolveHome('/'), ctrl, 'valid env wins');
    process.env.RSTAFF_HOME = path.join(tmp, 'nope');
    const inner = path.join(ctrl, 'a', 'b');
    fs.mkdirSync(inner, { recursive: true });
    assert.equal(lib.resolveHome(inner), ctrl, 'invalid env → walk-up finds control repo');
    delete process.env.RSTAFF_HOME;
    assert.equal(lib.resolveHome(tmp), path.join(os.homedir(), '.rstaff'), 'no env, no walk-up hit → ~/.rstaff');
  } finally {
    if (prev === undefined) delete process.env.RSTAFF_HOME; else process.env.RSTAFF_HOME = prev;
  }
});

// --- lib.isControlRepo ----------------------------------------------------
test('isControlRepo: rstaff.json, marketplace manifest, or RSTAFF_HOME match', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-icr-'));
  const marker = path.join(tmp, 'marked');   // genuine: carries rstaff.json
  fs.mkdirSync(marker, { recursive: true });
  fs.writeFileSync(path.join(marker, 'rstaff.json'), '{}');
  const mkt = path.join(tmp, 'mkt');          // genuine: carries the marketplace manifest
  fs.mkdirSync(path.join(mkt, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(mkt, '.claude-plugin', 'marketplace.json'), '{}');
  const foreign = path.join(tmp, 'other');    // foreign: neither marker
  fs.mkdirSync(foreign, { recursive: true });
  const prev = process.env.RSTAFF_HOME;
  try {
    delete process.env.RSTAFF_HOME;
    assert.equal(lib.isControlRepo(marker), true, 'rstaff.json → control repo');
    assert.equal(lib.isControlRepo(mkt), true, 'marketplace manifest → control repo');
    assert.equal(lib.isControlRepo(foreign), false, 'unmarked repo → NOT a control repo');
    process.env.RSTAFF_HOME = foreign;
    assert.equal(lib.isControlRepo(foreign), true, 'explicit RSTAFF_HOME → trusted');
  } finally {
    if (prev === undefined) delete process.env.RSTAFF_HOME; else process.env.RSTAFF_HOME = prev;
  }
});

// --- failure-mode coverage -----------------------------------------------
// Each older hook's failure mode is the one SECURITY.md states. A throwing
// dependency is injected with a --require preload.
// NODE_OPTIONS splits on spaces; Node accepts a double-quoted value with backslash escapes.
function requireFlag(file) {
  return `--require="${file.replace(/[\\"]/g, '\\$&')}"`;
}

function throwingPreload(dir, request, message) {
  const file = path.join(dir, `throw-${request.replace(/[^\w]/g, '_')}.js`);
  fs.writeFileSync(file,
    "const Module = require('node:module');\n"
    + 'const original = Module._load;\n'
    + 'Module._load = function (request, parent, isMain) {\n'
    + `  if (request === ${JSON.stringify(request)} || request.endsWith('/' + ${JSON.stringify(request)})) throw new Error(${JSON.stringify(message)});\n`
    + '  return original.call(this, request, parent, isMain);\n'
    + '};\n');
  return requireFlag(file);
}

test('a crashing guard-bash asks, naming the error', () => {
  const dir = mkctrl('crash-bash');
  const env = { NODE_OPTIONS: throwingPreload(dir, './lib', 'synthetic lib failure') };
  const r = runHook('guard-bash.js', [], bash('ls'), env);
  assert.equal(r.status, 0, 'a crash must not exit non-zero (Claude Code would run the tool)');
  assert.equal(decision(r), 'ask');
  assert.match(r.out.hookSpecificOutput.permissionDecisionReason, /internal error.*synthetic lib failure/);
  const control = runHook('guard-bash.js', [], bash('ls'));
  assert.equal(control.stdout, '', 'without the crash the same command passes silently');
});

test('a crashing secret-scan asks in file mode and warns and passes in prompt mode', () => {
  const dir = mkctrl('crash-secret');
  const env = { NODE_OPTIONS: throwingPreload(dir, './lib', 'synthetic lib failure') };
  const file = runHook('secret-scan.js', ['file'], { tool_name: 'Write', tool_input: { content: 'hello' } }, env);
  assert.equal(file.status, 0);
  assert.equal(decision(file), 'ask');
  assert.match(file.out.hookSpecificOutput.permissionDecisionReason, /internal error.*synthetic lib failure/);
  const prompt = runHook('secret-scan.js', ['prompt'], { prompt: 'hello' }, env);
  assert.equal(prompt.status, 0, 'prompt mode cannot ask; a crash must not block the operator');
  assert.equal(prompt.stdout, '');
  assert.match(prompt.stderr, /secret-scan.*synthetic lib failure/);
  const control = runHook('secret-scan.js', ['file'], { tool_name: 'Write', tool_input: { content: 'hello' } });
  assert.equal(control.stdout, '', 'without the crash the same write passes silently');
});

test('secret-scan does not call a Bash call a "file tool" request when it asks', () => {
  const dir = mkctrl('crash-secret-bash');
  const env = { NODE_OPTIONS: throwingPreload(dir, './lib', 'synthetic lib failure') };
  const crash = runHook('secret-scan.js', ['file'], bash('ls'), env);
  assert.equal(decision(crash), 'ask');
  const malformed = runHookRaw('secret-scan.js', ['file'], '{"tool_name":"Bash","tool_input":');
  assert.equal(decision(malformed), 'ask');
  for (const r of [crash, malformed]) {
    const reason = r.out.hookSpecificOutput.permissionDecisionReason;
    assert.match(reason, /confirm the tool request before continuing/);
    assert.doesNotMatch(reason, /file tool/);
  }
});

test('guard-context is silent on non-JSON stdin and still warns when tier state cannot be written', () => {
  const quiet = runHookRaw('guard-context.js', [], 'not json at all');
  assert.equal(quiet.status, 0);
  assert.equal(quiet.stdout, '');
  const ctrl = mkctrl('ctx-unwritable');
  fs.mkdirSync(path.join(ctrl, 'var'));
  fs.writeFileSync(path.join(ctrl, 'var', 'sessions'), 'a file where the state dir should be');
  const transcript = path.join(ctrl, 't.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({
    type: 'assistant', message: { usage: { input_tokens: 10, cache_read_input_tokens: 250000 } },
  }) + '\n');
  const r = runHook('guard-context.js', [], { cwd: ctrl, transcript_path: transcript, session_id: `p115${process.pid}` },
    { RSTAFF_HOME: ctrl, RSTAFF_CONTEXT_WARN: '200000', RSTAFF_CONTEXT_INSIST: '400000' });
  assert.equal(r.status, 0);
  assert.match(additionalContext(r, 'warning survives an unwritable state file'), /context ceiling/);
  assert.match(r.stderr, /cannot write/);
});

