'use strict';
// The always-on steward pass (SessionStart and "merged") against fixture control
// repos and a fake gh. Each test drives the real hook as Claude Code would.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'plugins', 'rstaff-backlog', 'hooks', 'steward.js');
const HOOKS_JSON = path.join(ROOT, 'plugins', 'rstaff-backlog', 'hooks', 'hooks.json');
const GIT_ENV = { GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };

const ticket = (id, { status = 'open', pri = 'P2', route = 'build', deps = '-', title = `ticket ${id}` } = {}) =>
  `## ${id}: ${title}\n- status: ${status}\n- pri: ${pri}\n- route: ${route}\n- deps: ${deps}\n- source: hand\n`
  + `- filed: 2026-11-01\n- falsifier: -\n- cheapest-test: -\n- links: -\n- context: fixture ${id}\n`;
// Step 1 holds every ready ticket and both kinds, so the roadmap starts with no
// problems and no warnings.
const DEMO = ['# Backlog — demo\n',
  ticket('DEMO-1', { pri: 'P0', title: 'Deliver the write path' }),
  ticket('DEMO-2', { pri: 'P0', route: 'spec', title: 'Settle the acceptance' }),
  ticket('DEMO-3', { pri: 'P1', route: 'plan', deps: 'DEMO-2', title: 'Pick a storage layout' }),
  ticket('DEMO-4', { pri: 'P1', deps: 'DEMO-2', title: 'Second step work' }),
  ticket('DEMO-5', { status: 'blocked', title: 'Off the roadmap' })].join('\n');
const ROADMAP = `# Roadmap — demo

- goal: A rough idea becomes a draft PR.
- goal-source: grill, 2026-11-25
- pri-rule: current P0; next P1; rest P2
- stale-after: 30 days

## Step 1: The write path
- DEMO-1 (feature, impact 5, effort 2, unblocks 0): the write path itself.
- DEMO-2 (engineering, impact 4, effort 1, unblocks 2): acceptance before code.

## Step 2: The read path
- DEMO-3 (engineering, impact 3, effort 2, unblocks 0): layout once acceptance is settled.
- DEMO-4 (feature, impact 3, effort 3, unblocks 0): reads what step 1 writes.
`;
const OTHER = ['# Backlog — other\n', ticket('OTHER-1', { title: 'Other repo work' })].join('\n');

// A fake gh: answers `pr list -R <owner/name>` from <dir>/<owner>_<name>.json,
// logs each call, and can stall (FAKE_GH_SLEEP) or answer late (FAKE_GH_DELAY).
// A merged answer holds only the --json fields, as gh's does; a fixture PR with
// no baseRefName merged into main.
// FAKE_GH_FILTER applies the search the way GitHub does: merged:>=<date>,
// merged:<date>..<datetime> and created:<=<datetime> (bounds inclusive), newest
// createdAt first (mergedAt when a PR has none), at most --limit PRs.
// FAKE_GH_FAIL_PAGE2 fails every query after the first page (a created:<= bound).
// `--state open` answers from <owner>_<name>.open.json instead, unfiltered;
// FAKE_GH_FAIL_OPEN fails it, and so does a draft filter: go-line runs open drafts.
// `repo view` names the default branch FAKE_GH_DEFAULT (main); FAKE_GH_FAIL_REPO fails it.
const FAKE_GH = `#!/bin/sh
[ -n "$FAKE_GH_SLEEP" ] && exec sleep "$FAKE_GH_SLEEP"
[ -n "$FAKE_GH_DELAY" ] && sleep "$FAKE_GH_DELAY"
echo "$*" >> "$FAKE_GH_DIR/calls.log"
if [ "$1" = repo ]; then [ -n "$FAKE_GH_FAIL_REPO" ] && exit 1; printf '{"defaultBranchRef":{"name":"%s"}}' "\${FAKE_GH_DEFAULT-main}"; exit 0; fi
while [ $# -gt 0 ]; do [ "$1" = "-R" ] && slug="$2"; [ "$1" = "--state" ] && state="$2"; [ "$1" = "--search" ] && search="$2"; [ "$1" = "--limit" ] && limit="$2"; [ "$1" = "--json" ] && fields="$2"; case "$1" in *draft*) draft=1;; esac; shift; done
case "$search" in *created:*) [ -n "$FAKE_GH_FAIL_PAGE2" ] && exit 1;; esac
f="$FAKE_GH_DIR/$(echo "$slug" | tr / _).json"
[ "$state" = open ] && [ -n "$FAKE_GH_FAIL_OPEN$draft" ] && exit 1
[ "$state" = open ] && f="$FAKE_GH_DIR/$(echo "$slug" | tr / _).open.json"
[ -f "$f" ] || { echo '[]'; exit 0; }
[ "$state" = open ] && { cat "$f"; exit 0; }
exec "${process.execPath}" -e '
const [file, search, limit, fields] = process.argv.slice(1);
const term = (key) => (search.split(" ").find((t) => t.startsWith(key)) || "").slice(key.length);
const [from, to = "9999"] = term("merged:").replace(/^>=/, "").split("..");
const createdTo = term("created:<=") || "9999";
const created = (pr) => pr.createdAt || pr.mergedAt;
let prs = JSON.parse(require("fs").readFileSync(file, "utf8")).map((pr) => ({ baseRefName: "main", ...pr }));
if (process.env.FAKE_GH_FILTER) {
  prs = prs.filter((pr) => pr.mergedAt >= from + "T00:00:00Z" && pr.mergedAt <= to && created(pr) <= createdTo)
    .sort((a, b) => (created(a) < created(b) ? 1 : -1)).slice(0, Number(limit) || 30);
}
const keep = fields.split(",");
process.stdout.write(JSON.stringify(prs.map((pr) => Object.fromEntries(keep.filter((k) => k in pr).map((k) => [k, pr[k]])))));' "$f" "$search" "$limit" "$fields"
`;

function sh(dir, cmd, args) {
  const out = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.equal(out.status, 0, `${cmd} ${args.join(' ')}: ${out.stderr}`);
  return out.stdout.trim();
}
const git = (dir, ...args) => sh(dir, 'git', args);

function fixture(t, { roadmap = ROADMAP, backlog = DEMO, seeded = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-steward-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'control');
  const products = {};
  for (const name of ['demo', 'other']) {
    products[name] = path.join(root, name);
    fs.mkdirSync(products[name]);
    git(products[name], 'init', '-q');
    git(products[name], 'remote', 'add', 'origin', `https://github.com/acme/${name}.git`);
  }
  fs.mkdirSync(path.join(home, 'profiles'), { recursive: true });
  fs.mkdirSync(path.join(home, 'var', 'store', 'backlog'), { recursive: true });
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}');
  fs.writeFileSync(path.join(home, '.gitignore'), 'var/\n/var/store/\n');
  for (const name of ['demo', 'other']) {
    fs.writeFileSync(path.join(home, 'profiles', `${name}.md`), `# ${name}\n**Repo:** \`${products[name]}\`\n`);
  }
  fs.writeFileSync(path.join(home, 'var', 'store', 'backlog', 'demo.md'), backlog);
  fs.writeFileSync(path.join(home, 'var', 'store', 'backlog', 'other.md'), OTHER);
  if (roadmap) {
    fs.mkdirSync(path.join(home, 'var', 'store', 'roadmaps'), { recursive: true });
    fs.writeFileSync(path.join(home, 'var', 'store', 'roadmaps', 'demo.md'), roadmap);
  }
  git(home, 'init', '-q', '-b', 'main');
  git(home, 'config', 'user.name', 't');
  git(home, 'config', 'user.email', 't@example.invalid');
  git(home, 'add', '-A');
  git(home, 'commit', '-q', '-m', 'fixture');
  const bin = path.join(root, 'bin');
  const ghDir = path.join(root, 'gh');
  fs.mkdirSync(bin);
  fs.mkdirSync(ghDir);
  fs.writeFileSync(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
  const config = path.join(root, 'config');
  fs.mkdirSync(config);
  const env = {
    ...process.env, ...GIT_ENV, PATH: `${bin}${path.delimiter}${process.env.PATH}`, RSTAFF_HOME: home,
    CLAUDE_CONFIG_DIR: config, HOME: root, FAKE_GH_DIR: ghDir, NODE_OPTIONS: '',
  };
  // Every repo has had a first pass two days ago, unless the test wants the first one.
  if (seeded) {
    const start = new Date(Date.now() - 2 * 86400000).toISOString();
    fs.mkdirSync(path.join(home, 'var', 'steward'), { recursive: true });
    for (const name of ['demo', 'other']) {
      fs.writeFileSync(path.join(home, 'var', 'steward', `${name}.json`), JSON.stringify({ start, lastPass: start, seen: {} }));
    }
  }
  const merged = (name, prs, mergedAt = new Date(Date.now() - 3600000).toISOString()) => fs.writeFileSync(path.join(ghDir, `acme_${name}.json`), JSON.stringify(prs.map(([number, title, body = '', at = mergedAt, base]) => ({
    number, title, body, url: `https://github.com/acme/${name}/pull/${number}`, mergedAt: at, baseRefName: base,
  }))));
  const opened = (name, prs) => fs.writeFileSync(path.join(ghDir, `acme_${name}.open.json`), JSON.stringify(prs.map(([number, title, body = '']) => ({
    number, title, body, url: `https://github.com/acme/${name}/pull/${number}`,
  }))));
  return { root, home, products, bin, ghDir, env, merged, opened };
}

const event = (f, cwd, extra = {}) => JSON.stringify({ cwd: cwd || f.products.demo, ...extra });
function hook(f, { mode = 'session-start', cwd, prompt, env = {} } = {}) {
  const started = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [HOOK, mode], {
    input: event(f, cwd, prompt === undefined ? {} : { prompt }), encoding: 'utf8', env: { ...f.env, ...env },
  });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(r.status, 0, r.stderr);
  return { ms, stderr: r.stderr, out: r.stdout ? JSON.parse(r.stdout) : null };
}
const lines = (r) => r.out.systemMessage.split('\n');
const read = (f, rel) => fs.readFileSync(path.join(f.home, rel), 'utf8');
const field = (text, id, name) => (text.split(/^## /m).find((s) => s.startsWith(`${id}:`)).match(new RegExp(`^- ${name}: (.*)$`, 'm')) || [])[1];
const commits = (f) => git(f.home, 'log', '--format=%H').split('\n');
const journal = (f) => {
  try { return read(f, 'var/steward/journal.jsonl').trim().split('\n').map((line) => JSON.parse(line)); } catch (_) { return []; }
};
const ghCalls = (f, state) => fs.readFileSync(path.join(f.ghDir, 'calls.log'), 'utf8').split('\n').filter((line) => line.includes(`--state ${state} `));
// A PATH that holds git but no gh.
function pathWithoutGh(f) {
  const bin = path.join(f.root, 'nogh');
  fs.mkdirSync(bin);
  fs.symlinkSync(spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), path.join(bin, 'git'));
  return bin;
}
const JOURNAL_CLI = path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-journal.js');
const CORE_CLI = path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'lib-backlog.js');
const undo = (f, ...args) => spawnSync(process.execPath, [JOURNAL_CLI, 'undo', ...args], { cwd: f.home, encoding: 'utf8', env: f.env });

test('a merged PR whose body says "Closes <ID>" closes it with the PR URL, journaled, and the pass never commits', (t) => {
  const f = fixture(t);
  const before = commits(f);
  fs.writeFileSync(path.join(f.home, 'notes.md'), 'staged by someone else\n');
  git(f.home, 'add', 'notes.md');
  f.merged('demo', [[7, 'feat: deliver the write path', 'What changed\nCloses DEMO-1\n'], [8, 'backlog: file DEMO-2 follow-up']]);
  const r = hook(f);
  const text = read(f, 'var/store/backlog/demo.md');
  assert.equal(field(text, 'DEMO-1', 'status'), 'done');
  assert.equal(field(text, 'DEMO-1', 'resolution'), 'https://github.com/acme/demo/pull/7');
  assert.equal(field(text, 'DEMO-1', 'touched'), undefined, 'a steward edit is not a person touching the ticket');
  assert.equal(field(text, 'DEMO-2', 'status'), 'open', 'a PR without a Closes line resolves nothing');
  assert.deepEqual(commits(f), before, 'no commit');
  assert.equal(git(f.home, 'diff', '--cached', '--name-only'), 'notes.md', 'the index is untouched');
  const [entry] = journal(f);
  assert.deepEqual([entry.by, entry.file, entry.ticket], ['steward-pass', 'var/store/backlog/demo.md', 'DEMO-1']);
  assert.match(entry.before, /- status: open/);
  assert.match(entry.after, /- status: done\n- resolution: https:\/\/github\.com\/acme\/demo\/pull\/7/);
  assert.match(lines(r)[0], new RegExp(`^rstaff steward \\(demo, step 1: The write path\\): closed DEMO-1 \\(#7\\) · undo ${entry.id}$`));
  assert.ok(r.out.hookSpecificOutput.additionalContext.endsWith(`lib-journal.js" undo ${entry.id}`), 'the model gets the undo command');
  assert.deepEqual(lines(r).slice(1), ['DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2']);
});

test('a merged PR\'s Closes line matches the ticket ID in any case and closes the ticket under its own ID', (t) => {
  const f = fixture(t, { backlog: DEMO.replace('## DEMO-5:', '## demo-5:') });
  f.merged('demo', [[7, 'feat: deliver the write path', 'closes demo-1\nCloses DEMO-5']]);
  const r = hook(f);
  const text = read(f, 'var/store/backlog/demo.md');
  assert.equal(field(text, 'DEMO-1', 'status'), 'done');
  assert.equal(field(text, 'DEMO-1', 'resolution'), 'https://github.com/acme/demo/pull/7');
  assert.equal(field(text, 'demo-5', 'status'), 'done');
  assert.match(lines(r)[0], /: closed DEMO-1 \(#7\), demo-5 \(#7\) · undo /);
});

test('undo <journal id> restores what the pass changed, marks the ticket touched, and is journaled itself', (t) => {
  const f = fixture(t);
  f.merged('demo', [[9, 'feat: the whole write path', 'Closes DEMO-1, DEMO-2']]);
  const original = read(f, 'var/store/backlog/demo.md');
  hook(f);
  const id = journal(f)[0].id;
  assert.equal(new Set(journal(f).map((e) => e.id)).size, 1, 'one id for the whole pass');
  const out = undo(f, id);
  assert.equal(out.status, 0, out.stderr);
  const today = new Date().toISOString().slice(0, 10);
  // Every pri and status is back; the only new bytes are the touched stamps.
  assert.equal(read(f, 'var/store/backlog/demo.md').replace(new RegExp(`- touched: ${today}\n`, 'g'), ''), original);
  for (const ticketId of ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4']) assert.equal(field(read(f, 'var/store/backlog/demo.md'), ticketId, 'touched'), today, ticketId);
  const undone = journal(f).filter((e) => e.by === `undo ${id}`);
  assert.equal(undone.length, 4);
  assert.match(out.stdout, /^restored: var\/store\/backlog\/demo\.md DEMO-4, var\/store\/backlog\/demo\.md DEMO-3, /);
  assert.equal(undo(f, id).status, 1, 'a second undo finds every region changed since and restores nothing');
});

test('undo leaves alone a ticket someone changed after the steward, and names it', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']]);
  hook(f);
  const edited = read(f, 'var/store/backlog/demo.md').replace('- context: fixture DEMO-1', '- context: fixture DEMO-1, follow-up noted');
  fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), edited);
  const out = undo(f, journal(f)[0].id);
  assert.equal(out.status, 1);
  assert.match(out.stdout, /left alone: var\/store\/backlog\/demo\.md DEMO-1 \(changed since\)/);
  assert.equal(read(f, 'var/store/backlog/demo.md'), edited);
});

test('a write from another session during the pass skips that file and names it; nothing is lost', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']]);
  // Run the pass in-process, with another session writing the file between the
  // pass's read and its first write.
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, f.env);
  const scripts = path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts');
  const P = require(path.join(scripts, 'lib-prune.js'));
  const close = P.closeWithReceipt;
  const foreign = DEMO.replace('- context: fixture DEMO-5', '- context: fixture DEMO-5, written mid-pass');
  P.closeWithReceipt = (...args) => { fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), foreign); return close(...args); };
  t.after(() => { P.closeWithReceipt = close; });
  const { runPass } = require(path.join(scripts, 'lib-steward-pass.js'));
  return runPass({ cwd: f.products.demo, home: f.home }).then((result) => {
    assert.equal(read(f, 'var/store/backlog/demo.md'), foreign, 'the other session\'s write stands');
    assert.match(result.lines[0], /skipped var\/store\/backlog\/demo\.md \(edited during the pass\)/);
    assert.deepEqual(journal(f), []);
  });
});

test('the summary is at most 3 lines, goes to the user as systemMessage, and plans the ready tickets with their staffed skill', (t) => {
  // Three tickets of the current step are ready; the summary still fits in 3 lines.
  const f = fixture(t, {
    backlog: DEMO.replace(/## DEMO-5[^]*$/, ticket('DEMO-5', { pri: 'P0', route: 'plan', title: 'Measure the write path' })),
    roadmap: ROADMAP.replace('\n\n## Step 2', '\n- DEMO-5 (engineering, impact 2, effort 1, unblocks 0): small.\n\n## Step 2'),
  });
  const r = hook(f);
  const eng = path.join(ROOT, 'plugins', 'rstaff-engineer');
  assert.deepEqual(lines(r), [
    'rstaff steward (demo, step 1: The write path): no changes',
    `/pstack:poteto-mode Build DEMO-1 from ${f.home}/var/store/backlog/demo.md: Deliver the write path. `
      + `Follow ${eng}/rules/pstack-precedence.md. Stop at a draft PR.`,
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
  assert.equal(r.out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(r.out.hookSpecificOutput.additionalContext.endsWith(r.out.systemMessage),
    'the model gets the same summary the user sees');
});

test('when tickets close out a step, pri follows the roadmap and a build ticket gets its exact paste line', (t) => {
  const f = fixture(t);
  f.merged('demo', [[9, 'feat: the whole write path (DEMO-1, DEMO-2)', 'Closes DEMO-1, DEMO-2']]);
  const r = hook(f);
  const text = read(f, 'var/store/backlog/demo.md');
  assert.deepEqual([field(text, 'DEMO-3', 'pri'), field(text, 'DEMO-4', 'pri')], ['P0', 'P0']);
  const eng = path.join(ROOT, 'plugins', 'rstaff-engineer');
  assert.deepEqual(lines(r), [
    lines(r)[0],
    'DEMO-3 → /rstaff-engineer:research DEMO-3: Pick a storage layout',
    `/pstack:poteto-mode Build DEMO-4 from ${f.home}/var/store/backlog/demo.md: Second step work. `
      + `Follow ${eng}/rules/pstack-precedence.md. Stop at a draft PR.`,
  ]);
  assert.match(lines(r)[0], /^rstaff steward \(demo, step 2: The read path\): closed DEMO-1 \(#9\), DEMO-2 \(#9\) · pri set 2 · undo \d{6}-\d{6}-[0-9a-f]{4}$/);
});

// Step 1 with a second ready build ticket right after the first: a second
// build line would take the spec line's place under the 3-line cap.
const TWO_BUILDS = {
  backlog: DEMO.replace(/## DEMO-5[^]*$/, ticket('DEMO-6', { pri: 'P0', title: 'Deliver the read cache' })),
  roadmap: ROADMAP.replace(/(- DEMO-1 .*\n)/, '$1- DEMO-6 (feature, impact 3, effort 2, unblocks 0): cache.\n'),
};

// The staffing skill's paste line, filled in: the steward must hand out the same text.
function staffingLine(f, tickets) {
  const skill = fs.readFileSync(path.join(ROOT, 'plugins', 'rstaff-pm', 'skills', 'staffing', 'SKILL.md'), 'utf8');
  const template = skill.match(tickets.length === 1 ? /^\/pstack:poteto-mode Build <ID> from .*$/m : /^\/pstack:poteto-mode Build <ID>, <ID> .*$/m)[0];
  return template.replace('<ID>, <ID>', tickets.map(([id]) => id).join(', '))
    .replace('<ID>: <title>; <ID>: <title>', tickets.map(([id, title]) => `${id}: ${title}`).join('; '))
    .replace('<ID>', tickets[0][0]).replace('<title>', tickets[0][1])
    .replace('<CTRL>', f.home).replace('<repo>', 'demo').replace('<ENG>', path.join(ROOT, 'plugins', 'rstaff-engineer'));
}

test('two ready build tickets get one combined paste line', (t) => {
  const f = fixture(t, TWO_BUILDS);
  const r = hook(f);
  const eng = path.join(ROOT, 'plugins', 'rstaff-engineer');
  const combined = `/pstack:poteto-mode Build DEMO-1, DEMO-6 from ${f.home}/var/store/backlog/demo.md in this order, one draft PR per ticket, `
    + 'each with its own Closes line: DEMO-1: Deliver the write path; DEMO-6: Deliver the read cache. '
    + 'Base a ticket\'s PR on another ticket\'s branch only when it depends on that ticket. '
    + `Follow ${eng}/rules/pstack-precedence.md. Stop at the draft PRs, and name the blocker of any ticket you cannot finish.`;
  assert.equal(combined, staffingLine(f, [['DEMO-1', 'Deliver the write path'], ['DEMO-6', 'Deliver the read cache']]));
  assert.deepEqual(lines(r), [
    'rstaff steward (demo, step 1: The write path): no changes',
    combined,
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
});

test('a build ticket behind two ready spec tickets still gets its paste line, in the last line the cap keeps', (t) => {
  const f = fixture(t, {
    backlog: DEMO.replace(/## DEMO-5[^]*$/, ticket('DEMO-5', { pri: 'P0', route: 'spec', title: 'Settle the error shape' })),
    roadmap: ROADMAP.replace(/(- DEMO-1 .*\n)(- DEMO-2 .*\n)/, '$2- DEMO-5 (engineering, impact 2, effort 1, unblocks 0): errors.\n$1'),
  });
  assert.deepEqual(lines(hook(f)), [
    'rstaff steward (demo, step 1: The write path): no changes',
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
    staffingLine(f, [['DEMO-1', 'Deliver the write path']]),
  ]);
});

test('the combined paste line stands where the step\'s first ready build ticket does', (t) => {
  // Step 1 ordered build, spec, plan, build: placed at the last build ticket,
  // the line would fall past the 3-line cap.
  const f = fixture(t, {
    backlog: DEMO.replace(/## DEMO-5[^]*$/, [
      ticket('DEMO-5', { pri: 'P0', route: 'plan', title: 'Measure the write path' }),
      ticket('DEMO-6', { pri: 'P0', title: 'Deliver the read cache' })].join('\n')),
    roadmap: ROADMAP.replace('\n\n## Step 2', '\n- DEMO-5 (engineering, impact 2, effort 1, unblocks 0): small.\n'
      + '- DEMO-6 (feature, impact 3, effort 2, unblocks 0): cache.\n\n## Step 2'),
  });
  assert.deepEqual(lines(hook(f)), [
    'rstaff steward (demo, step 1: The write path): no changes',
    staffingLine(f, [['DEMO-1', 'Deliver the write path'], ['DEMO-6', 'Deliver the read cache']]),
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
});

test('a build ticket an open PR already closes gets no paste line', (t) => {
  const f = fixture(t, TWO_BUILDS);
  f.opened('demo', [[13, 'docs: mention DEMO-6 later', 'Follow-up to DEMO-6, which it does not close.'], [12, 'feat: the write path', 'What changed\nCloses DEMO-1\n']]);
  const r = hook(f);
  assert.deepEqual(lines(r), [
    'rstaff steward (demo, step 1: The write path): no changes',
    staffingLine(f, [['DEMO-6', 'Deliver the read cache']]),
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
});

test('an open PR\'s Closes line matches the ticket ID in any case', (t) => {
  const f = fixture(t, { backlog: TWO_BUILDS.backlog.replace('## DEMO-6:', '## demo-6:'), roadmap: TWO_BUILDS.roadmap.replace('- DEMO-6 ', '- demo-6 ') });
  f.opened('demo', [[12, 'feat: the write path and the read cache', 'closes demo-1\nCloses DEMO-6']]);
  assert.deepEqual(lines(hook(f)), [
    'rstaff steward (demo, step 1: The write path): no changes',
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
});

test('a Closes line that names two build tickets leaves out both', (t) => {
  const f = fixture(t, TWO_BUILDS);
  f.opened('demo', [[12, 'feat: the write path and the read cache', 'Closes DEMO-6, DEMO-1']]);
  assert.deepEqual(lines(hook(f)), [
    'rstaff steward (demo, step 1: The write path): no changes',
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
});

test('when open PRs close every ready ticket of the step, the summary counts them and offers no skill', (t) => {
  const f = fixture(t, TWO_BUILDS);
  f.opened('demo', [[12, 'feat: the write path', 'Closes DEMO-1, DEMO-6'], [13, 'spec: acceptance', 'Closes DEMO-2']]);
  assert.deepEqual(lines(hook(f)), ['rstaff steward (demo, step 1: The write path): 3 ready in open PRs']);
});

test('a step with no ready ticket and no open PR still offers the skill', (t) => {
  const f = fixture(t, { ...TWO_BUILDS, backlog: TWO_BUILDS.backlog.replace(/(## DEMO-[126]:[^\n]*\n- status: )open/g, '$1blocked') });
  const out = lines(hook(f));
  assert.equal(out.length, 1);
  assert.match(out[0], /^rstaff steward \(demo, step 1: The write path\): nothing in step 1: The write path is ready: \/rstaff-backlog:/);
});

test('an open-PR answer gh gives but nobody can read is named like a failed query', (t) => {
  const f = fixture(t, TWO_BUILDS);
  fs.writeFileSync(path.join(f.ghDir, 'acme_demo.open.json'), 'not json');
  assert.equal(lines(hook(f))[0], 'rstaff steward (demo, step 1: The write path): open PRs not checked (gh failed)');
});

test('a session that waits on another session\'s lock still leaves out a ticket an open PR closes', (t) => {
  const f = fixture(t, TWO_BUILDS);
  f.opened('demo', [[12, 'feat: the write path', 'Closes DEMO-1']]);
  fs.mkdirSync(path.join(f.home, 'var', 'steward', 'lock'), { recursive: true });
  assert.deepEqual(lines(hook(f)), [
    'rstaff steward (demo, step 1: The write path): another session is updating the backlog',
    staffingLine(f, [['DEMO-6', 'Deliver the read cache']]),
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
});

test('when the open-PR query fails, the summary says the build line may hold tickets already being built', (t) => {
  const f = fixture(t, TWO_BUILDS);
  f.opened('demo', [[12, 'feat: the write path', 'Closes DEMO-1']]);
  const r = hook(f, { env: { FAKE_GH_FAIL_OPEN: '1' } });
  assert.equal(lines(r)[0], 'rstaff steward (demo, step 1: The write path): open PRs not checked (gh failed)');
  assert.equal(lines(r)[1], staffingLine(f, [['DEMO-1', 'Deliver the write path'], ['DEMO-6', 'Deliver the read cache']]));
});

// Step 1 with DEMO-2, a spec ticket, as its only ready ticket: the plan has no build line.
const SPEC_ONLY = { backlog: DEMO.replace(/(## DEMO-1:[^\n]*\n- status: )open/, '$1blocked') };

test('when the open-PR query fails and the plan has no build line, the summary does not name the query', (t) => {
  const f = fixture(t, SPEC_ONLY);
  assert.deepEqual(lines(hook(f, { env: { FAKE_GH_FAIL_OPEN: '1' } })), [
    'rstaff steward (demo, step 1: The write path): no changes',
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
});

test('when every gh query fails and the plan has no build line, the summary names only the merged PRs', (t) => {
  const f = fixture(t, SPEC_ONLY);
  assert.deepEqual(lines(hook(f, { env: { PATH: pathWithoutGh(f) } })), [
    'rstaff steward (demo, step 1: The write path): merged PRs not checked (gh not found)',
    'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2',
  ]);
});

test('a spec ticket an open PR closes is counted as in an open PR when the step has no build ticket', (t) => {
  const f = fixture(t, SPEC_ONLY);
  f.opened('demo', [[13, 'spec: acceptance', 'Closes DEMO-2']]);
  assert.deepEqual(lines(hook(f)), ['rstaff steward (demo, step 1: The write path): 1 ready in open PRs']);
});

test('when a close in the pass makes a build ticket ready, the summary still says the open-PR query failed', (t) => {
  const f = fixture(t, { backlog: DEMO.replace(/(## DEMO-1:[^\n]*\n- status: )open/, '$1done\n- resolution: https://github.com/acme/demo/pull/7') });
  f.merged('demo', [[9, 'spec: acceptance', 'Closes DEMO-2']]);
  const out = lines(hook(f, { env: { FAKE_GH_FAIL_OPEN: '1' } }));
  assert.match(out[0], /^rstaff steward \(demo, step 2: The read path\): open PRs not checked \(gh failed\) · closed DEMO-2 \(#9\)/);
  assert.equal(out[2], staffingLine(f, [['DEMO-4', 'Second step work']]));
});

test('a long step title drops to its number so every note in the summary shows whole', (t) => {
  const title = 'Fewer typed lines: the grill asks at most one question and one go starts every build';
  const f = fixture(t, { ...TWO_BUILDS, roadmap: TWO_BUILDS.roadmap.replace('Step 1: The write path', `Step 1: ${title}`) });
  f.opened('demo', [[12, 'feat: the write path', 'Closes DEMO-1']]);
  fs.mkdirSync(path.join(f.home, 'var', 'steward', 'lock'), { recursive: true });
  const head = lines(hook(f, { env: { FAKE_GH_FAIL_OPEN: '1' } }))[0];
  assert.equal(head, 'rstaff steward (demo, step 1): another session is updating the backlog · open PRs not checked (gh failed)');
});

test('when a close follows the notes, the title drops to its number and the line stays within the width', (t) => {
  const title = 'Fewer typed lines — the grill asks at most one question and one go starts every build';
  const f = fixture(t, { ...TWO_BUILDS, roadmap: TWO_BUILDS.roadmap.replace('Step 1: The write path', `Step 1: ${title}`) });
  f.merged('demo', [[9, 'spec', 'Closes DEMO-2']]);
  const head = lines(hook(f, { env: { FAKE_GH_FAIL_OPEN: '1' } }))[0];
  assert.ok(head.length <= 120, `${head.length} chars: ${head}`);
  assert.match(head, /^rstaff steward \(demo, step 1\): open PRs not checked \(gh failed\) · closed DEMO-2 \(#9\)/);
});

test('a second pass changes nothing and asks gh only for PRs merged since the last pass', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver the write path (DEMO-1)', 'Closes DEMO-1']]);
  hook(f);
  // A person reopens the ticket: the PR the steward already handled must not close it again.
  const reopened = read(f, 'var/store/backlog/demo.md').replace(/(## DEMO-1[^]*?- status: )done\n- resolution: .*\n/, '$1open\n');
  fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), reopened);
  const r = hook(f);
  assert.equal(journal(f).length, 1);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  assert.match(lines(r)[0], /: no changes$/);
  const last = fs.readFileSync(path.join(f.ghDir, 'calls.log'), 'utf8').trim().split('\n').filter((l) => l.includes('--state merged')).pop();
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  assert.match(last, new RegExp(`--state merged --search merged:>=(${yesterday}|${new Date().toISOString().slice(0, 10)})`));
});

test('a person\'s saved edit stays, and the close lands beside it; any branch of the control repo works', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver the write path (DEMO-1)', 'Closes DEMO-1']]);
  git(f.home, 'checkout', '-q', '-b', 'feat/x');
  const mine = DEMO.replace('- context: fixture DEMO-5', '- context: fixture DEMO-5, edited elsewhere');
  fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), mine);
  const r = hook(f);
  const text = read(f, 'var/store/backlog/demo.md');
  assert.equal(field(text, 'DEMO-1', 'status'), 'done');
  assert.equal(field(text, 'DEMO-5', 'context'), 'fixture DEMO-5, edited elsewhere');
  assert.match(lines(r)[0], /closed DEMO-1 \(#7\)/);
});

test('the plan lists only open tickets whose deps are done', (t) => {
  // DEMO-2 waits on DEMO-5, which is blocked and off the roadmap: not ready, and no warning.
  const f = fixture(t, { backlog: DEMO.replace(/(## DEMO-2[^]*?- deps: )-/, '$1DEMO-5') });
  const r = hook(f);
  assert.deepEqual(lines(r).slice(1).map((line) => line.match(/[A-Z]+-\d+/)[0]), ['DEMO-1']);
  assert.doesNotMatch(lines(r)[0], /warning/);
});

test('a roadmap with warnings still plans, and the summary line offers the steward skill', (t) => {
  const f = fixture(t, { roadmap: ROADMAP.replace(/\(engineering,/g, '(feature,') });
  const r = hook(f);
  assert.equal(lines(r)[0], 'rstaff steward (demo, step 1: The write path): '
    + 'the roadmap has 1 warning(s): /rstaff-backlog:backlog-steward');
  assert.equal(lines(r).length, 3);
});

test('a parked repo gets no plan and no offer: with nothing changed the pass is silent', (t) => {
  const f = fixture(t, { roadmap: ROADMAP.replace('- stale-after: 30 days', '- stale-after: 30 days\n- repo-status: parked, 2026-11-20') });
  assert.equal(hook(f).out, null);
});

test('a parked repo never asks gh for open PRs, so a failing query leaves the pass silent', (t) => {
  const f = fixture(t, { roadmap: ROADMAP.replace('- stale-after: 30 days', '- stale-after: 30 days\n- repo-status: parked, 2026-11-20') });
  assert.equal(hook(f, { env: { FAKE_GH_FAIL_OPEN: '1' } }).out, null);
  assert.notEqual(ghCalls(f, 'merged').length, 0, 'the merged PRs are still asked for');
  assert.deepEqual(ghCalls(f, 'open'), []);
});

test('two sessions starting at once close the ticket once; a stale lock is taken over', async (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver the write path (DEMO-1)', 'Closes DEMO-1']]);
  const start = () => new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK, 'session-start'], { env: { ...f.env, FAKE_GH_DELAY: '1' } });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('close', () => resolve(JSON.parse(out).systemMessage));
    child.stdin.end(event(f));
  });
  const both = await Promise.all([start(), start()]);
  assert.equal(journal(f).length, 1);
  assert.equal(both.filter((m) => /another session is updating the backlog/.test(m)).length, 1);

  const g = fixture(t);
  g.merged('demo', [[7, 'feat: deliver the write path (DEMO-1)', 'Closes DEMO-1']]);
  const lock = path.join(g.home, 'var', 'steward', 'lock');
  fs.mkdirSync(lock, { recursive: true });
  assert.match(lines(hook(g))[0], /another session is updating the backlog/);
  assert.equal(field(read(g, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  const old = new Date(Date.now() - 5 * 60000);
  fs.utimesSync(lock, old, old);
  hook(g);
  assert.equal(field(read(g, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
  assert.equal(fs.existsSync(lock), false, 'the pass releases its lock');
  assert.deepEqual(fs.readdirSync(path.dirname(lock)).filter((name) => name.startsWith('lock')), [], 'the stale lock is gone');
});

test('a gh that never answers delays session start by less than 10 s and is named in one clause', (t) => {
  const f = fixture(t);
  const r = hook(f, { env: { FAKE_GH_SLEEP: '30' } });
  t.diagnostic(`session start with a stalled gh: ${Math.round(r.ms)} ms`);
  assert.ok(r.ms < 10000, `took ${r.ms} ms`);
  assert.match(lines(r)[0], /merged and open PRs not checked \(timeout\)/);
  assert.equal(lines(r).length, 3, 'the plan still shows');
});

test('without gh the pass says so in one clause and still applies the roadmap', (t) => {
  const f = fixture(t);
  const bin = pathWithoutGh(f);
  const text = read(f, 'var/store/backlog/demo.md').replace(/(## DEMO-5[^]*?- pri: )P2/, '$1P0');
  fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), text);
  const r = hook(f, { env: { PATH: bin } });
  assert.match(lines(r)[0], /merged and open PRs not checked \(gh not found\) · pri set 1$/, 'an undo id that does not fit is left out whole');
  assert.match(r.out.hookSpecificOutput.additionalContext, /lib-journal\.js" undo \d{6}-\d{6}-[0-9a-f]{4}$/);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-5', 'pri'), 'P2');
});

test('a roadmap file older than stale-after is offered for a refresh', (t) => {
  const f = fixture(t);
  const old = new Date(Date.now() - 40 * 86400000);
  fs.utimesSync(path.join(f.home, 'var', 'store', 'roadmaps', 'demo.md'), old, old);
  assert.match(lines(hook(f))[0], /the roadmap is 40 days old: \/rstaff-backlog:backlog-steward/);
});

test('no roadmap: the summary offers the backlog-steward skill in one line', (t) => {
  const f = fixture(t, { roadmap: null });
  const r = hook(f);
  assert.deepEqual(lines(r), ['rstaff steward (demo): no roadmap yet: /rstaff-backlog:backlog-steward']);
});

test('no roadmap: the pass never asks gh for open PRs and does not name them', (t) => {
  const f = fixture(t, { roadmap: null });
  assert.deepEqual(lines(hook(f, { env: { FAKE_GH_FAIL_OPEN: '1' } })), ['rstaff steward (demo): no roadmap yet: /rstaff-backlog:backlog-steward']);
  assert.notEqual(ghCalls(f, 'merged').length, 0, 'the merged PRs are still asked for');
  assert.deepEqual(ghCalls(f, 'open'), []);
});

for (const [was, before] of [['has no roadmap', null], ['is parked', ROADMAP.replace('- stale-after: 30 days', '- stale-after: 30 days\n- repo-status: parked, 2026-11-20')]]) {
  test(`a repo that ${was} when the pass starts and gets an active roadmap while gh answers still has its plan checked against open PRs`, (t) => {
    const start = (building, backlog = DEMO) => {
      const f = fixture(t, { roadmap: before, backlog });
      if (building) f.opened('demo', [[12, 'feat: in progress', `Closes ${building}`]]);
      // gh's merged answer comes only after another session has written the roadmap.
      const next = path.join(f.root, 'roadmap.md');
      const live = path.join(f.home, 'var', 'store', 'roadmaps', 'demo.md');
      fs.writeFileSync(next, ROADMAP);
      fs.mkdirSync(path.dirname(live), { recursive: true });
      fs.renameSync(path.join(f.bin, 'gh'), path.join(f.bin, 'gh-answer'));
      fs.writeFileSync(path.join(f.bin, 'gh'), `#!/bin/sh\ncase "$*" in *"--state merged"*) cp "${next}" "${live}";; esac\nexec "${path.join(f.bin, 'gh-answer')}" "$@"\n`, { mode: 0o755 });
      return f;
    };
    const spec = 'DEMO-2 Settle the acceptance → /rstaff-pm:spec DEMO-2';
    assert.deepEqual(lines(hook(start('DEMO-1'))), ['rstaff steward (demo, step 1: The write path): no changes', spec]);
    assert.deepEqual(lines(hook(start('DEMO-2', SPEC_ONLY.backlog))), ['rstaff steward (demo, step 1: The write path): 1 ready in open PRs']);
    const failing = start();
    assert.deepEqual(lines(hook(failing, { env: { FAKE_GH_FAIL_OPEN: '1' } })), [
      'rstaff steward (demo, step 1: The write path): open PRs not checked (gh failed)',
      staffingLine(failing, [['DEMO-1', 'Deliver the write path']]), spec]);
  });
}

test('silent outside a managed repo, and on a prompt that does not say "merged"', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver the write path (DEMO-1)', 'Closes DEMO-1']]);
  const outside = hook(f, { cwd: f.root });
  assert.equal(outside.out, null);
  assert.equal(outside.stderr, '');
  assert.equal(hook(f, { mode: 'prompt', prompt: 'please review the unmerged branch' }).out, null);
  assert.equal(hook(f, { mode: 'prompt', prompt: `${'log line\n'.repeat(10)}Merged PR #7 into main` }).out, null,
    'a long pasted log that contains "merged" runs no pass');
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  const r = hook(f, { mode: 'prompt', prompt: 'Merged! what next?' });
  assert.equal(r.out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
});

test('titles, passing mentions and progress PRs never close a ticket; only a Closes line does', (t) => {
  const f = fixture(t);
  f.merged('demo', [
    [20, 'feat: interview phases; AC9 parked → DEMO-1', 'Notes\n> Closes DEMO-1'],
    [21, 'wip: progress on DEMO-2', 'Progress on DEMO-2, more to come.\nCloses DEMO-1 once the demo lands'],
    [22, 'docs: refs (DEMO-2)', 'Related: DEMO-2\n  Closes DEMO-2 (quoted, indented)'],
    [23, 'feat: settle it', 'fixes: DEMO-2'],
  ]);
  hook(f);
  const text = read(f, 'var/store/backlog/demo.md');
  assert.equal(field(text, 'DEMO-1', 'status'), 'open');
  assert.equal(field(text, 'DEMO-2', 'status'), 'done');
  assert.equal(field(text, 'DEMO-2', 'resolution'), 'https://github.com/acme/demo/pull/23');
});

test('a stacked PR merged into its parent branch leaves its ticket open; the PR merged into the default branch closes its own', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1', undefined, 'main'], [8, 'feat: settle', 'Closes DEMO-2', undefined, 'feat/demo-1']]);
  const r = hook(f);
  const text = read(f, 'var/store/backlog/demo.md');
  assert.equal(field(text, 'DEMO-1', 'status'), 'done');
  assert.equal(field(text, 'DEMO-1', 'resolution'), 'https://github.com/acme/demo/pull/7');
  assert.equal(field(text, 'DEMO-2', 'status'), 'open', 'no code of #8 is on the default branch');
  assert.match(lines(r)[0], /closed DEMO-1 \(#7\)/);
});

test('the default branch is the one gh names for the repo, not main', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1', undefined, 'develop'], [8, 'feat: settle', 'Closes DEMO-2', undefined, 'main']]);
  hook(f, { env: { FAKE_GH_DEFAULT: 'develop' } });
  const text = read(f, 'var/store/backlog/demo.md');
  assert.equal(field(text, 'DEMO-1', 'status'), 'done');
  assert.equal(field(text, 'DEMO-2', 'status'), 'open');
});

test('an empty repo has no default branch yet: nothing closes, and the pass does not report gh as failing', (t) => {
  const f = fixture(t);
  const r = hook(f, { env: { FAKE_GH_DEFAULT: '' } });
  assert.doesNotMatch(r.out ? r.out.systemMessage : '', /not checked/);
  const state = JSON.parse(read(f, 'var/steward/demo.json'));
  assert.ok(state.lastPass > state.start, 'the pass checked the repo and moves on');
});

test('when gh cannot name the default branch, the pass closes nothing, says so, and a later pass still reaches the PR', (t) => {
  // A first pass, and a PR older than any next pass's own query reaches.
  const f = fixture(t, { seeded: false });
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']], new Date(Date.now() - 3 * 86400000).toISOString());
  const r = hook(f, { env: { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_REPO: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  assert.match(lines(r)[0], /merged PRs not checked \(gh failed\)/);
  hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done', 'the next pass looks back to the PR');
});

const daysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString();

test('the first pass of a repo closes a ticket whose PR merged in the week before it', (t) => {
  const f = fixture(t, { seeded: false });
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']], daysAgo(3));
  hook(f);
  const text = read(f, 'var/store/backlog/demo.md');
  assert.equal(field(text, 'DEMO-1', 'status'), 'done');
  assert.equal(field(text, 'DEMO-1', 'resolution'), 'https://github.com/acme/demo/pull/7');
  assert.deepEqual(journal(f).map((e) => [e.by, e.ticket]), [['steward-pass', 'DEMO-1']]);
});

test('the first pass leaves open a ticket whose PR merged more than a week before it, and so does the next', (t) => {
  const f = fixture(t, { seeded: false });
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']], daysAgo(10));
  hook(f);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  hook(f);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
});

test('a first pass gh cannot answer records its week, so a later pass still looks back to it', (t) => {
  const f = fixture(t, { seeded: false });
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']], daysAgo(3));
  const bin = pathWithoutGh(f);
  hook(f, { env: { PATH: bin } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  hook(f, { env: { PATH: bin } });
  // However many passes gh misses, the window still starts a week before the first.
  const state = JSON.parse(read(f, 'var/steward/demo.json'));
  assert.ok(Math.abs(Date.parse(state.start) - Date.parse(daysAgo(7))) < 60000, state.start);
  hook(f);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
});

// 101 PRs opened an hour apart; the first one opened, the one that closes
// DEMO-1, merged last, after every PR opened later (or `firstMerged` hours ago).
// The three newest close DEMO-2..4, so a summary has closes to list.
function overflow(f, firstMerged = 0.5) {
  const at = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
  fs.writeFileSync(path.join(f.ghDir, 'acme_demo.json'), JSON.stringify(Array.from({ length: 101 }, (_, i) => ({
    number: i + 1, title: `pr ${i + 1}`, body: i === 0 ? 'Closes DEMO-1' : i >= 98 ? `Closes DEMO-${i - 96}` : '', url: `https://github.com/acme/demo/pull/${i + 1}`,
    createdAt: at(102 - i), mergedAt: i === 0 ? at(firstMerged) : at(101.5 - i),
  }))));
}

test('more merged PRs than one gh answer holds: the pass pages back and closes the oldest PR\'s ticket', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f);
  const r = hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'resolution'), 'https://github.com/acme/demo/pull/1');
  assert.doesNotMatch(r.out.systemMessage, /unchecked/);
});

test('when gh stops answering mid-walk, the summary leads with the date up to which merged PRs opened went unchecked', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f);
  const r = hook(f, { env: { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-4', 'status'), 'done');
  // The note leads the head line whole, ahead of the closes, so clipping never drops it.
  const oldest = new Date(Date.now() - 101 * 3600000).toISOString().slice(0, 10);
  assert.match(lines(r)[0], new RegExp(`\\): PRs opened ≤${oldest} unchecked: /rstaff-backlog:backlog-steward · `));
});

test('a stacked PR only the resumed walk finds leaves its ticket open too', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f, 60);
  const file = path.join(f.ghDir, 'acme_demo.json');
  fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).map((pr) => (pr.number === 1 ? { ...pr, baseRefName: 'feat/parent' } : pr))));
  hook(f, { env: { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' } });
  const r = hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.doesNotMatch(r.out.systemMessage, /unchecked/, 'the resumed walk reached PR #1');
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
});

// PR #1 merged 60 hours ago: after a cut walk, the next pass's own query
// (merged since the day before the last pass) no longer reaches it.
test('the next pass resumes a walk gh cut short and closes the ticket an unchecked PR resolved', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f, 60);
  hook(f, { env: { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  const log = path.join(f.ghDir, 'calls.log');
  const since = fs.readFileSync(log, 'utf8').match(/merged:>=(\S+)/)[1];
  fs.rmSync(log);
  hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'resolution'), 'https://github.com/acme/demo/pull/1');
  // The resumed walk starts where pass 1 stopped: it never asks again for the page pass 1 checked.
  const resumed = fs.readFileSync(log, 'utf8').split('\n').filter((call) => call.includes(`merged:>=${since}`));
  assert.ok(resumed.length && resumed.every((call) => call.includes('created:<=')), resumed.join('\n'));
});

test('while gh keeps cutting the walk short, every pass still names the unchecked PRs', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f, 60);
  const env = { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' };
  hook(f, { env });
  const r = hook(f, { env });
  const oldest = new Date(Date.now() - 101 * 3600000).toISOString().slice(0, 10);
  assert.match(lines(r)[0], new RegExp(`PRs opened ≤${oldest} unchecked: /rstaff-backlog:backlog-steward`));
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
});

test('once the resumed walk finishes, the cut is gone and later passes name nothing unchecked', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f, 60);
  hook(f, { env: { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' } });
  hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.equal(JSON.parse(read(f, 'var/steward/demo.json')).cut, undefined);
  const r = hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.doesNotMatch(r.out ? r.out.systemMessage : '', /unchecked/);
});

// The next query asks for PRs merged since the day before lastPass, so the
// state keeps none merged earlier, however many passes handled them.
test('once the cut is gone, the state forgets PRs merged before the next pass\'s query reaches', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f, 60);
  hook(f, { env: { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' } });
  hook(f, { env: { FAKE_GH_FILTER: '1' } });
  const state = JSON.parse(read(f, 'var/steward/demo.json'));
  const bound = Date.parse(new Date(Date.parse(state.lastPass) - 86400000).toISOString().slice(0, 10));
  assert.ok(state.seen['https://github.com/acme/demo/pull/101'], 'a PR the next query returns stays seen');
  assert.deepEqual(Object.entries(state.seen).filter(([, at]) => Date.parse(at) < bound), []);
});

const reopen = (f, id) => fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'),
  read(f, 'var/store/backlog/demo.md').replace(new RegExp(`(## ${id}[^]*?- status: )done\\n- resolution: .*\\n`), '$1open\n'));

// Runs the pass in-process twice. In the first pass, run at firstNow, another
// session appends to the backlog just before close number cutAt (from 0), so
// that close and the rest are skipped; a person then reopens a ticket; the
// second pass runs now, with nobody else writing.
async function cutPassThenReopen(t, f, { reopened, cutAt = 1, firstNow = Date.now(), edit = '\n' } = {}) {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, f.env);
  const scripts = path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts');
  const P = require(path.join(scripts, 'lib-prune.js'));
  const close = P.closeWithReceipt;
  let calls = 0;
  P.closeWithReceipt = (...args) => {
    if (calls++ === cutAt) fs.appendFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), edit);
    return close(...args);
  };
  t.after(() => { P.closeWithReceipt = close; });
  const { runPass } = require(path.join(scripts, 'lib-steward-pass.js'));
  const first = await runPass({ cwd: f.products.demo, home: f.home, now: firstNow });
  assert.deepEqual([first.results[0].closed.length, Boolean(first.results[0].skipped)], [cutAt, true]);
  P.closeWithReceipt = close;
  for (const id of [].concat(typeof reopened === 'function' ? reopened(first) : reopened || [])) reopen(f, id);
  return runPass({ cwd: f.products.demo, home: f.home });
}

// Every cut point over PRs that close one ticket, close it again (nothing left to
// close), close two, and close one more: the retry never closes again a ticket a
// person reopened, and every ticket the cut pass never reached still closes.
for (const seeded of [true, false]) {
  for (const cutAt of [0, 1, 2, 3]) {
    test(`a pass cut at close ${cutAt} never re-closes a reopened ticket and still closes the rest${seeded ? '' : ' (first pass)'}`, async (t) => {
      const f = fixture(t, { seeded });
      f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1'], [8, 'fix: follow-up', 'Closes DEMO-1'],
        [9, 'feat: acceptance', 'Closes DEMO-2, DEMO-3'], [10, 'feat: reads', 'Closes DEMO-4']]);
      let reopened = [];
      await cutPassThenReopen(t, f, { cutAt, reopened: (first) => (reopened = first.results[0].closed.map((c) => c.id)) });
      const text = read(f, 'var/store/backlog/demo.md');
      for (const id of ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4']) {
        assert.equal(field(text, id, 'status'), reopened.includes(id) ? 'open' : 'done', id);
      }
    });
  }

  // The cut proves the text the pass read is stale, so a PR whose ticket that
  // text lacked is not done: the retry closes the ticket the other session added.
  test(`a pass cut after a lowercase Closes of a closed ticket never re-closes it once reopened${seeded ? '' : ' (first pass)'}`, async (t) => {
    const f = fixture(t, { seeded, backlog: DEMO.replace('## DEMO-5:', '## demo-5:') });
    f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-5'], [8, 'fix: follow-up', 'closes demo-5'], [9, 'feat: acceptance', 'Closes DEMO-2']]);
    await cutPassThenReopen(t, f, { reopened: 'demo-5' });
    const text = read(f, 'var/store/backlog/demo.md');
    assert.equal(field(text, 'demo-5', 'status'), 'open');
    assert.equal(field(text, 'DEMO-2', 'status'), 'done');
  });

  test(`a pass cut by a session that adds a ticket a merged PR names closes it on the retry${seeded ? '' : ' (first pass)'}`, async (t) => {
    const f = fixture(t, { seeded });
    f.merged('demo', [[7, 'feat: new work', 'Closes DEMO-9'], [8, 'feat: deliver', 'Closes DEMO-1']]);
    await cutPassThenReopen(t, f, { cutAt: 0, edit: `\n${ticket('DEMO-9')}` });
    const text = read(f, 'var/store/backlog/demo.md');
    assert.equal(field(text, 'DEMO-9', 'status'), 'done');
    assert.equal(field(text, 'DEMO-1', 'status'), 'done');
  });
}

for (const seeded of [true, false]) {
  test(`a pass cut short after a close never leads the next pass to close again the ticket a person reopened${seeded ? '' : ' (first pass)'}`, async (t) => {
    const f = fixture(t, { seeded });
    f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1'], [8, 'feat: acceptance', 'Closes DEMO-2']]);
    await cutPassThenReopen(t, f, { reopened: 'DEMO-1' });
    const text = read(f, 'var/store/backlog/demo.md');
    assert.equal(field(text, 'DEMO-1', 'status'), 'open');
    assert.equal(field(text, 'DEMO-2', 'status'), 'done', 'the PR the cut pass never reached is asked for again');
  });
}

test('a PR whose closes a cut pass only half wrote is asked for again, so its other ticket still closes', async (t) => {
  const f = fixture(t);
  f.merged('demo', [[9, 'feat: the whole write path', 'Closes DEMO-1, DEMO-2']]);
  await cutPassThenReopen(t, f);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-2', 'status'), 'done');
});

test('a first pass cut short before any close records its week, so a later pass still looks back to it', async (t) => {
  const f = fixture(t, { seeded: false });
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1', daysAgo(8)]]);
  await cutPassThenReopen(t, f, { cutAt: 0, firstNow: Date.now() - 2 * 86400000 });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
});

// PR #2 is the oldest PR the cut walk checked, so the resumed walk's created:<= bound returns it again.
test('a resumed walk never closes again a ticket a PR the cut walk checked closed and a person reopened', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f, 60);
  const file = path.join(f.ghDir, 'acme_demo.json');
  fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))
    .map((pr) => ({ ...pr, body: pr.number === 2 ? 'Closes DEMO-2' : pr.number === 99 ? '' : pr.body }))));
  const cut = { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' };
  hook(f, { env: cut });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-2', 'status'), 'done');
  reopen(f, 'DEMO-2');
  hook(f, { env: cut });
  hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-2', 'status'), 'open');
});

// A demo PR opened and merged the given hours ago.
const madePr = (number, created, merged, body = '') => {
  const at = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
  return { number, title: `pr ${number}`, body, url: `https://github.com/acme/demo/pull/${number}`, createdAt: at(created), mergedAt: at(merged) };
};

// 101 PRs merged over a week ago, then 100 opened and merged after the first pass:
// the second pass's own walk cuts in new ground, so the cut it keeps spans what the first pass checked.
test('when both walks are cut, the next pass never closes again a ticket the first pass closed and a person reopened', (t) => {
  const f = fixture(t, { seeded: false });
  const old = Array.from({ length: 101 }, (_, i) => madePr(i + 1, 160 - i, 159.5 - i, i === 49 ? 'Closes DEMO-2' : ''));
  const file = path.join(f.ghDir, 'acme_demo.json');
  fs.writeFileSync(file, JSON.stringify(old));
  const cut = { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' };
  hook(f, { env: cut });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-2', 'status'), 'done');
  reopen(f, 'DEMO-2');
  fs.writeFileSync(file, JSON.stringify([...old, ...Array.from({ length: 100 }, (_, i) => madePr(200 + i, 20 - i * 0.1, 1))]));
  hook(f, { env: cut });
  hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-2', 'status'), 'open');
});

test('when both walks are cut, the cut kept starts at the older since, so a later pass still reaches the first pass\'s unchecked PRs', (t) => {
  const f = fixture(t, { seeded: false });
  const old = Array.from({ length: 101 }, (_, i) => madePr(i + 1, 160 - i, 159.5 - i, i === 0 ? 'Closes DEMO-1' : ''));
  const file = path.join(f.ghDir, 'acme_demo.json');
  fs.writeFileSync(file, JSON.stringify(old));
  const cut = { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' };
  hook(f, { env: cut });
  fs.writeFileSync(file, JSON.stringify([...old, ...Array.from({ length: 100 }, (_, i) => madePr(200 + i, 20 - i * 0.1, 1))]));
  hook(f, { env: cut });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
});

// The second and third passes run three days on, so the third pass's own walk
// starts after the new PRs: only the resumed walk can reach PR #200.
test('when both walks are cut, the cut kept ends at the newer opened, so a later pass still reaches the second pass\'s unchecked PRs', async (t) => {
  const f = fixture(t, { seeded: false });
  const old = Array.from({ length: 101 }, (_, i) => madePr(i + 1, 160 - i, 159.5 - i));
  const file = path.join(f.ghDir, 'acme_demo.json');
  fs.writeFileSync(file, JSON.stringify(old));
  const cut = { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' };
  hook(f, { env: cut });
  fs.writeFileSync(file, JSON.stringify([...old, ...Array.from({ length: 101 }, (_, i) => madePr(200 + i, 20 - i * 0.1, 1, i === 0 ? 'Closes DEMO-3' : ''))]));
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, f.env, cut);
  const { runPass } = require(path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-steward-pass.js'));
  const later = Date.now() + 3 * 86400000;
  await runPass({ cwd: f.products.demo, home: f.home, now: later });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-3', 'status'), 'open');
  delete process.env.FAKE_GH_FAIL_PAGE2;
  await runPass({ cwd: f.products.demo, home: f.home, now: later + 3600000 });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-3', 'status'), 'done');
});

// The second pass's resumed walk finishes, but the close it found (PR #1, merged
// 60 hours ago) is refused, so lastPass is held back and the third pass asks gh
// again for the PRs the first pass checked.
test('a refused close on a PR only the resumed walk found never leads a later pass to close again a reopened ticket', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f, 60);
  const file = path.join(f.ghDir, 'acme_demo.json');
  fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))
    .map((pr) => ({ ...pr, body: pr.number === 50 ? 'Closes DEMO-2' : pr.number === 99 ? '' : pr.body }))));
  const backlog = path.join(f.home, 'var', 'store', 'backlog', 'demo.md');
  hook(f, { env: { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-2', 'status'), 'done');
  reopen(f, 'DEMO-2');
  fs.appendFileSync(backlog, `\n${ticket('DEMO-9', { status: 'blocked' }).replace('source: hand', 'source: review')}`);
  assert.match(lines(hook(f, { env: { FAKE_GH_FILTER: '1' } }))[0], /could not close DEMO-1/);
  fs.writeFileSync(backlog, read(f, 'var/store/backlog/demo.md').replace('source: review', 'source: hand'));
  hook(f, { env: { FAKE_GH_FILTER: '1' } });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-2', 'status'), 'open');
});

test('notes too long for one line still show whole, past the width, ahead of the closes', (t) => {
  const f = fixture(t, { seeded: false });
  overflow(f);
  fs.writeFileSync(path.join(f.ghDir, 'acme_other.json'), 'not json');
  const head = lines(hook(f, { env: { FAKE_GH_FILTER: '1', FAKE_GH_FAIL_PAGE2: '1', FAKE_GH_FAIL_OPEN: '1' } }))[0];
  assert.match(head, /^rstaff steward \(demo, step 1\): PRs opened ≤\S+ unchecked: \/rstaff-backlog:backlog-steward · merged PRs not checked for other \(gh failed\) · open PRs not checked \(gh failed\)…$/);
});

test('a session in a repo matched only by directory name (no **Repo:** line) gets its pass', (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.home, 'profiles', 'pi.md'), '# pi\nNo repo line.\n');
  fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'pi.md'), ['# Backlog — pi\n', ticket('PI-1', { title: 'People work' })].join('\n'));
  const dir = path.join(f.root, 'pi');
  fs.mkdirSync(dir);
  const r = hook(f, { cwd: dir });
  assert.deepEqual(lines(r), ['rstaff steward (pi): no roadmap yet: /rstaff-backlog:backlog-steward']);
});

test('long lists are capped so the head line stays short', (t) => {
  const f = fixture(t);
  f.merged('demo', [[30, 'feat: everything', 'Closes DEMO-1, DEMO-2, DEMO-3, DEMO-4']]);
  const r = hook(f);
  assert.match(lines(r)[0], /closed DEMO-1 \(#30\), DEMO-2 \(#30\), DEMO-3 \(#30\) \+1 · /);
  assert.ok(lines(r)[0].length <= 120, lines(r)[0]);
});

test('a close the backlog refuses is named in the summary, and its PR is retried next pass', (t) => {
  // DEMO-9 carries a source lib-backlog rejects, so every write to this file is refused.
  const f = fixture(t);
  fs.appendFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), `\n${ticket('DEMO-9', { status: 'blocked' }).replace('source: hand', 'source: review')}`);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']]);
  const r = hook(f);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'open');
  assert.match(lines(r)[0], /could not close DEMO-1 \(DEMO-9: invalid source: review\)/);
  assert.ok(lines(r)[0].length <= 120, lines(r)[0]);
  const text = read(f, 'var/store/backlog/demo.md').replace('source: review', 'source: hand');
  fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), text);
  hook(f);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done', 'the PR was not marked seen');
});

test('a long refusal reason is never cut inside an emoji', (t) => {
  const f = fixture(t);
  fs.appendFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), `\n${ticket('DEMO-9', { status: 'blocked' }).replace('source: hand', `source: ${'🚀'.repeat(20)}`)}`);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']]);
  assert.ok(lines(hook(f))[0].endsWith(`could not close DEMO-1 (DEMO-9: invalid source: ${'🚀'.repeat(7)}…)`));
});

test('a refused close of a PR merged days before the pass is still retried: gh searches back to it', (t) => {
  // gh applies merged:>=<date> here, and the PR merged three days before the pass.
  const f = fixture(t);
  const day = 86400000;
  const iso = (ms) => new Date(ms).toISOString();
  fs.writeFileSync(path.join(f.home, 'var', 'steward', 'demo.json'),
    JSON.stringify({ start: iso(Date.now() - 10 * day), lastPass: iso(Date.now() - 4 * day), seen: {} }));
  fs.appendFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), `\n${ticket('DEMO-9', { status: 'blocked' }).replace('source: hand', 'source: review')}`);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']], iso(Date.now() - 3 * day));
  const env = { FAKE_GH_FILTER: '1' };
  assert.match(lines(hook(f, { env }))[0], /could not close DEMO-1/);
  fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), read(f, 'var/store/backlog/demo.md').replace('source: review', 'source: hand'));
  hook(f, { env });
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
});

test('a refused close of a PR gh lists late never leads a later pass to close again a reopened ticket', (t) => {
  // The first pass forgets PR 1, merged two days ago: its next query starts a day later.
  const f = fixture(t);
  const env = { FAKE_GH_FILTER: '1' };
  const noon = (daysAgo) => `${new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10)}T12:00:00.000Z`;
  const start = noon(5);
  fs.writeFileSync(path.join(f.home, 'var', 'steward', 'demo.json'), JSON.stringify({ start, lastPass: start, seen: {} }));
  const backlog = path.join(f.home, 'var', 'store', 'backlog', 'demo.md');
  const status = (id) => field(read(f, 'var/store/backlog/demo.md'), id, 'status');
  const settled = [1, 'feat: acceptance', 'Closes DEMO-2', noon(2)];
  f.merged('demo', [settled]);
  hook(f, { env });
  assert.equal(status('DEMO-2'), 'done');
  reopen(f, 'DEMO-2');
  // PR 2 merged yesterday, but gh lists it only now, and DEMO-9 makes every close refused.
  f.merged('demo', [settled, [2, 'feat: deliver', 'Closes DEMO-1', noon(1)]]);
  fs.appendFileSync(backlog, `\n${ticket('DEMO-9', { status: 'blocked' }).replace('source: hand', 'source: review')}`);
  assert.match(lines(hook(f, { env }))[0], /could not close DEMO-1/);
  fs.writeFileSync(backlog, read(f, 'var/store/backlog/demo.md').replace('source: review', 'source: hand'));
  hook(f, { env });
  assert.equal(status('DEMO-1'), 'done', 'the refused close is retried');
  assert.equal(status('DEMO-2'), 'open', 'the ticket a person reopened stays open');
});

test('the summary keeps the skill offer ahead of a refused close, so clipping never drops the offer', (t) => {
  const f = fixture(t, { roadmap: ROADMAP.replace(/\(engineering,/g, '(feature,') });
  fs.appendFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), `\n${ticket('DEMO-9', { status: 'blocked' }).replace('source: hand', 'source: review')}`);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']]);
  assert.match(lines(hook(f))[0], /: the roadmap has 1 warning\(s\): \/rstaff-backlog:backlog-steward · could no/);
});

test('hooks.json wires SessionStart and UserPromptSubmit to the steward inside a timeout the pass budget fits', () => {
  const { PASS_BUDGET_MS } = require(path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-steward-pass.js'));
  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, 'utf8')).hooks;
  for (const [name, mode] of [['SessionStart', 'session-start'], ['UserPromptSubmit', 'prompt']]) {
    const entry = hooks[name].flatMap((e) => e.hooks).find((h) => h.command.includes('/hooks/steward.js'));
    assert.ok(entry, `${name} runs the steward`);
    assert.ok(entry.command.endsWith(` ${mode}`), entry.command);
    assert.ok(entry.timeout <= 10 && PASS_BUDGET_MS < entry.timeout * 1000, `${name} timeout ${entry.timeout}`);
  }
});

test('until the store is migrated the steward is silent everywhere and edits nothing; after migrate-store it closes', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver the write path', 'Closes DEMO-1']]);
  // The control repo as it was before the store moved: tickets only in backlog/.
  fs.renameSync(path.join(f.home, 'var', 'store', 'backlog'), path.join(f.home, 'backlog'));
  fs.renameSync(path.join(f.home, 'var', 'store', 'roadmaps'), path.join(f.home, 'roadmaps'));
  fs.rmdirSync(path.join(f.home, 'var', 'store'));
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-unmanaged-'));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  for (const cwd of [f.products.demo, elsewhere]) {
    for (const mode of ['session-start', 'prompt']) {
      const r = hook(f, { mode, cwd, prompt: 'merged' });
      assert.equal(r.out, null, `${mode} in ${cwd === elsewhere ? 'an unmanaged repo' : 'a managed repo'} says nothing`);
    }
  }
  assert.equal(read(f, 'backlog/demo.md'), DEMO);
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'store')), false);
  // A store copied by hand, without the migration marker, is not edited either.
  fs.mkdirSync(path.join(f.home, 'var', 'store', 'backlog'), { recursive: true });
  fs.copyFileSync(path.join(f.home, 'backlog', 'demo.md'), path.join(f.home, 'var', 'store', 'backlog', 'demo.md'));
  assert.equal(hook(f).out, null);
  assert.equal(read(f, 'var/store/backlog/demo.md'), DEMO);
  fs.rmSync(path.join(f.home, 'var', 'store'), { recursive: true });
  const migrated = spawnSync(process.execPath, [CORE_CLI, 'migrate-store'], { cwd: f.home, encoding: 'utf8', env: f.env });
  assert.equal(migrated.status, 0, migrated.stderr);
  hook(f);
  assert.equal(field(read(f, 'var/store/backlog/demo.md'), 'DEMO-1', 'status'), 'done');
  assert.equal(read(f, 'backlog/demo.md'), DEMO, 'the legacy copy stays frozen');
});

test('a pri set refused mid-apply reports the pri sets that landed and their journal id', (t) => {
  const f = fixture(t);
  f.merged('demo', [[9, 'feat: the whole write path', 'Closes DEMO-1, DEMO-2']]);
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, f.env);
  const scripts = path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts');
  const B = require(path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'lib-backlog.js'));
  const set = B.setTicket;
  let calls = 0;
  // Another session writes the file right after the first pri set.
  B.setTicket = (...args) => {
    if (calls++ === 1) fs.appendFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), '\n');
    return set(...args);
  };
  t.after(() => { B.setTicket = set; });
  const { runPass } = require(path.join(scripts, 'lib-steward-pass.js'));
  return runPass({ cwd: f.products.demo, home: f.home }).then((result) => {
    assert.match(result.lines[0], /skipped var\/store\/backlog\/demo\.md/);
    const [repo] = result.results;
    assert.deepEqual([repo.priSet, repo.journal], [1, result.undo]);
    assert.match(result.undo, /^\d{6}-\d{6}-[0-9a-f]{4}$/);
    assert.equal(journal(f).length, 3, 'two closes and one pri set');
  });
});

test('journaling happens before the write: a journal that cannot record leaves the backlog untouched', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']]);
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, f.env);
  const J = require(path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-journal.js'));
  const P = require(path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-prune.js'));
  const record = J.record;
  J.record = () => { throw new Error('disk full'); };
  t.after(() => { J.record = record; });
  const ctx = P.context(f.home, 'demo', '2026-11-25', 'test');
  ctx.prState = () => 'MERGED';
  assert.throws(() => P.closeWithReceipt(f.home, 'demo', 'DEMO-1', 'https://github.com/acme/demo/pull/7', ctx), /disk full/);
  assert.equal(read(f, 'var/store/backlog/demo.md'), DEMO);
});

test('undo refuses to leave an invalid backlog: a broken sibling ticket keeps the steward edit in place', (t) => {
  const f = fixture(t);
  f.merged('demo', [[7, 'feat: deliver', 'Closes DEMO-1']]);
  hook(f);
  fs.appendFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), `\n${ticket('DEMO-9', { status: 'blocked' }).replace('source: hand', 'source: review')}`);
  const before = read(f, 'var/store/backlog/demo.md');
  const out = undo(f, journal(f)[0].id);
  assert.equal(out.status, 1);
  assert.match(out.stdout, /left alone: var\/store\/backlog\/demo\.md DEMO-1 \(would leave an invalid backlog\)/);
  assert.equal(read(f, 'var/store/backlog/demo.md'), before);
});

// The head line's width rules, over every token, step-title and note length the
// boundaries sit between: each note shows whole, and the line passes the width
// only when the notes alone (with the step number) cannot fit.
test('notes that fill the width exactly keep it; the mark that more follows adds one character', () => {
  const { render, LINE_WIDTH: W } = require(path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-steward-pass.js'));
  const prefix = 'rstaff steward (demo, step 1): ';
  const note = 'n'.repeat(W - prefix.length);
  const next = { step: `step 1: ${'T'.repeat(60)}`, items: [] };
  assert.equal(render([], [note], next, 'demo', null)[0], prefix + note);
  assert.equal(render([{ priSet: 2 }], [note], next, 'demo', null)[0], `${prefix}${note}…`);
});

test('with the title dropped to its number, the head line shows the undo id whole when it fits the width, else not at all', () => {
  const { render } = require(path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-steward-pass.js'));
  const head = (token) => render([{ closed: [{ id: 'DEMO-2', number: 9 }] }], ['open PRs not checked (gh failed)'],
    { step: `step 1: ${'T'.repeat(80)}`, items: [] }, token, '261212-101010-abcd')[0];
  assert.equal(head('demo'), 'rstaff steward (demo, step 1): open PRs not checked (gh failed) · closed DEMO-2 (#9) · undo 261212-101010-abcd');
  const exact = 'rstaff steward (demo-store-api, step 1): open PRs not checked (gh failed) · closed DEMO-2 (#9) · undo 261212-101010-abcd';
  assert.equal(exact.length, 120);
  assert.equal(head('demo-store-api'), exact);
  assert.equal(head('demo-store-apis'), 'rstaff steward (demo-store-apis, step 1): open PRs not checked (gh failed) · closed DEMO-2 (#9)');
});

test('a clipped head line never cuts inside an emoji: it ends on the last one that fits whole', () => {
  const { render } = require(path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-steward-pass.js'));
  const prefix = 'rstaff steward (demo, step 1: ';
  const room = 120 - prefix.length - '…'.length;
  // A surrogate pair, a joined family, a flag, a skin tone and a combining accent.
  for (const emoji of ['🚀', '👩\u200d👩\u200d👧', '🇯🇵', '👍🏽', 'e\u0301']) for (let pad = 0; pad < emoji.length; pad++) {
    const title = 'x'.repeat(pad) + emoji.repeat(100);
    const [head] = render([{ priSet: 1 }], [], { step: `step 1: ${title}`, items: [] }, 'demo', null);
    assert.equal(head, `${prefix}${'x'.repeat(pad)}${emoji.repeat(Math.floor((room - pad) / emoji.length))}…`, `${emoji} after ${pad}`);
  }
});

test('the head line matches main whenever no note would be clipped, and otherwise keeps every note whole', () => {
  const { render, LINE_WIDTH: W } = require(path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-steward-pass.js'));
  // The head line as main renders it, before notes were kept whole.
  const mainHead = (parts, where, undo) => {
    const line = (text) => `rstaff steward (${where}): ${text}`;
    const clip = (l) => (l.length > W ? `${l.slice(0, W - 1)}…` : l);
    const withUndo = line([...parts, `undo ${undo}`].join(' · '));
    const full = line(parts.length ? parts.join(' · ') : 'no changes');
    if (undo && withUndo.length <= W) return { head: withUndo, clipped: false };
    return { head: clip(full), clipped: full.length > W };
  };
  const noteSets = [[], ['open PRs not checked (gh failed)'], ['another session is updating the backlog', 'open PRs not checked (gh failed)'],
    ['merged PRs not checked for other (gh failed)', 'open PRs not checked (timeout)']];
  const tails = [[{}, []], [{ closed: [{ id: 'DEMO-2', number: 9 }] }, ['closed DEMO-2 (#9)']], [{ priSet: 3 }, ['pri set 3']]];
  let cases = 0;
  let roomy = 0;
  for (let t = 1; t <= 40; t++) for (let len = 0; len <= 95; len += (len < 10 ? 1 : 3)) for (const notes of noteSets) for (const [tail, tailParts] of tails) for (const undo of [null, '261212-101010-abcd']) {
    const token = 'x'.repeat(t);
    const step = len ? `step 1: ${'T'.repeat(len)}` : null;
    const [head] = render([tail], notes, { step, items: [] }, token, undo);
    if (!head) continue;
    cases++;
    const label = `token ${t}, title ${len}, notes ${notes.length}, tail ${Object.keys(tail)}, undo ${!!undo}: ${head}`;
    const where = step ? `${token}, ${step}` : token;
    const short = step ? `${token}, step 1` : token;
    const main = mainHead([...notes, ...tailParts], where, undo);
    if (!notes.length || !main.clipped) { assert.equal(head, main.head, `differs from main: ${label}`); continue; }
    for (const note of notes) assert.ok(head.includes(note), `note cut: ${label}`);
    assert.ok(head.startsWith(`rstaff steward (${short}): `), `title not dropped to its number: ${label}`);
    const floor = `rstaff steward (${short}): ${notes.join(' · ')}${tailParts.length ? '…' : ''}`.length;
    assert.ok(head.length <= Math.max(W, floor), `${head.length} chars: ${label}`);
    const withUndo = `rstaff steward (${short}): ${[...notes, ...tailParts, `undo ${undo}`].join(' · ')}`;
    if (undo && withUndo.length <= W) { roomy++; assert.equal(head, withUndo, `undo id left out: ${label}`); }
    else assert.ok(!head.includes('undo'), `undo id cut or past the width: ${label}`);
  }
  assert.ok(cases > 10000, `${cases} cases`);
  assert.ok(roomy > 100, `${roomy} short-form lines with room for the undo id`);
});
