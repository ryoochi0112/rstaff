'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// An empty config dir makes locate() resolve core as the sibling checkout, never
// an installed plugin copy that may predate closeTicket.
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-prune-config-'));
const SCRIPTS = path.join(__dirname, '..', '..', 'plugins', 'rstaff-backlog', 'scripts');
const CLI = path.join(SCRIPTS, 'lib-prune.js');
const P = require(CLI);
const BACKLOG_CLI = path.join(__dirname, '..', '..', 'plugins', 'rstaff', 'scripts', 'lib-backlog.js');
const TODAY = '2026-11-25';

const ticket = (id, status, { pri = 'P2', links = '-', context = `fixture ${id}` } = {}) => `## ${id}: ticket ${id}\n- status: ${status}\n- pri: ${pri}\n- route: build\n- deps: -\n- source: hand\n- filed: 2026-07-01\n- falsifier: -\n- cheapest-test: -\n- links: ${links}\n- context: ${context}\n`;
const BACKLOG = ['# Backlog — demo\n', ticket('DEMO-1', 'open', { pri: 'P0' }), ticket('DEMO-2', 'open', { pri: 'P1' }),
  ticket('DEMO-3', 'open'), ticket('DEMO-4', 'open'), ticket('DEMO-5', 'in-progress'), ticket('DEMO-6', 'blocked'),
  ticket('DEMO-7', 'done')].join('\n');
const ROADMAP = `# Roadmap — demo

- goal: A user drops a rough idea and gets back draft PRs.
- goal-source: grill, 2026-11-25
- pri-rule: current P0; next P1; rest P2
- since: 2026-07-01
- stale-after: 30 days

## Step 1: Tickets get filed
- DEMO-1 (feature, impact 5, effort 2, unblocks 0): the write path every later step needs.
`;

const edit = (dir, from, to) => {
  const file = path.join(dir, 'var', 'store', 'backlog', 'demo.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(from, to));
};

// Every ticket filed 2026-07-01; a person touched DEMO-3 on 2026-11-20 (its
// touched field); the steward set DEMO-4's pri the same day (no touched field).
function home({ roadmap = ROADMAP } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-prune-'));
  fs.writeFileSync(path.join(dir, 'rstaff.json'), '{}');
  fs.mkdirSync(path.join(dir, 'var', 'store', 'backlog'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'var', 'store', 'backlog', 'demo.md'), BACKLOG);
  if (roadmap) {
    fs.mkdirSync(path.join(dir, 'var', 'store', 'roadmaps'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md'), roadmap);
  }
  edit(dir, /(## DEMO-3[^]*?- filed: 2026-07-01\n)/, '$1- touched: 2026-11-20\n');
  edit(dir, /(## DEMO-4[^]*?- pri: )P2/, '$1P1');
  return dir;
}

function run(dir, script, args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8', cwd: dir, env: { ...process.env, RSTAFF_HOME: dir, ...env },
  });
}
const prune = (dir, ...args) => run(dir, CLI, args);
const read = (dir, rel = 'var/store/backlog/demo.md') => fs.readFileSync(path.join(dir, rel), 'utf8');
const field = (text, id, name) => (text.split(/^## /m).find((s) => s.startsWith(`${id}:`)).match(new RegExp(`^- ${name}: (.*)$`, 'm')) || [])[1];

test('each of the four receipts names its kind and the status it closes with; anything else is no receipt', () => {
  const cases = {
    'https://github.com/acme/app/pull/42': ['merged-pr', 'done'],
    'repo retired 2026-11-17': ['retired', 'wontfix'],
    'duplicate of DEMO-1': ['duplicate', 'wontfix'],
    'no roadmap step since 2026-07-01': ['stale', 'wontfix'],
  };
  for (const [resolution, [kind, status]] of Object.entries(cases)) {
    const receipt = P.parseReceipt(resolution);
    assert.deepEqual([receipt.kind, receipt.status], [kind, status], resolution);
  }
  for (const text of ['Fixed.', 'https://github.com/acme/app/issues/42', 'duplicate', 'repo retired soon',
    'see https://github.com/acme/app/pull/42', '']) {
    assert.equal(P.parseReceipt(text), null, text);
  }
});

test('stale = open or blocked, off the roadmap, untouched by a person past stale-after; steward edits do not count', () => {
  const dir = home();
  // The steward's own pri apply must not make tickets look touched.
  const apply = run(dir, path.join(SCRIPTS, 'lib-roadmap.js'), ['apply', '--repo', 'demo']);
  assert.equal(apply.status, 0, apply.stdout + apply.stderr);
  assert.match(apply.stdout, /DEMO-4 P1 → P2/);
  const check = prune(dir, 'check', '--repo', 'demo', '--today', TODAY);
  assert.equal(check.status, 0, check.stderr);
  assert.equal(check.stdout, 'closes due: 3\n'
    + '- DEMO-2: no roadmap step since 2026-07-01\n'
    + '- DEMO-4: no roadmap step since 2026-07-01\n'
    + '- DEMO-6: no roadmap step since 2026-07-01\n');
  // With a 200-day threshold nothing is stale yet.
  fs.writeFileSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md'), ROADMAP.replace('30 days', '200 days'));
  assert.equal(prune(dir, 'check', '--repo', 'demo', '--today', TODAY).stdout, 'closes due: 0\n');
});

test('a ticket a live ticket depends on is not stale; a done dependent does not protect it', () => {
  const dir = home();
  edit(dir, /(## DEMO-3[^]*?- deps: )-/, '$1DEMO-6');
  edit(dir, /(## DEMO-7[^]*?- deps: )-/, '$1DEMO-4');
  const check = prune(dir, 'check', '--repo', 'demo', '--today', TODAY);
  assert.equal(check.stdout, 'closes due: 2\n'
    + '- DEMO-2: no roadmap step since 2026-07-01\n'
    + '- DEMO-4: no roadmap step since 2026-07-01\n');
  const refused = prune(dir, 'close', 'DEMO-6', '--repo', 'demo', '--resolution', 'no roadmap step since 2026-07-01', '--today', TODAY);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /DEMO-6 is not stale/);
});

test('a close that fails mid-apply hands back the closes already written', () => {
  const dir = home();
  let calls = 0;
  const failSecond = (...args) => {
    if (++calls === 2) throw new Error('disk full');
    return P.closeWithReceipt(...args);
  };
  const error = (() => { try { P.applyPrune(dir, 'demo', TODAY, failSecond); } catch (e) { return e; } return null; })();
  assert.match(error.message, /disk full/);
  assert.deepEqual(error.closed.map((c) => c.id), ['DEMO-2']);
  assert.equal(field(read(dir), 'DEMO-2', 'status'), 'wontfix');
  assert.equal(field(read(dir), 'DEMO-4', 'status'), 'open');
});

test('apply closes every stale ticket wontfix through lib-backlog with its receipt, and nothing else', () => {
  const dir = home();
  const apply = prune(dir, 'apply', '--repo', 'demo', '--today', TODAY, '--json');
  assert.equal(apply.status, 0, apply.stderr);
  assert.deepEqual(JSON.parse(apply.stdout).closed.map((c) => c.id), ['DEMO-2', 'DEMO-4', 'DEMO-6']);
  const after = read(dir);
  for (const id of ['DEMO-2', 'DEMO-4', 'DEMO-6']) {
    assert.equal(field(after, id, 'status'), 'wontfix', id);
    assert.equal(field(after, id, 'resolution'), 'no roadmap step since 2026-07-01', id);
  }
  for (const [id, status] of [['DEMO-1', 'open'], ['DEMO-3', 'open'], ['DEMO-5', 'in-progress'], ['DEMO-7', 'done']]) {
    assert.equal(field(after, id, 'status'), status, id);
  }
  assert.equal(run(dir, BACKLOG_CLI, ['validate', '--repo', 'demo']).status, 0);
  assert.equal(prune(dir, 'check', '--repo', 'demo', '--today', TODAY).stdout, 'closes due: 0\n');
});

// A fake gh: `pr view` answers FAKE_PR_STATE, merged into FAKE_PR_BASE (main),
// and `repo view` names the default branch FAKE_TRUNK (main), as gh's JSON does.
function fakeGh() {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-prune-gh-'));
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh
if [ "$1" = repo ]; then printf '{"defaultBranchRef":{"name":"%s"}}\\n' "\${FAKE_TRUNK-main}"; exit 0; fi
printf '{"baseRefName":"%s","state":"%s"}\\n' "\${FAKE_PR_BASE-main}" "$FAKE_PR_STATE"
`, { mode: 0o755 });
  return bin;
}

test('close refuses a resolution without a valid receipt and leaves the backlog as it was', () => {
  const dir = home();
  const bin = fakeGh();
  const before = read(dir);
  const cases = [
    [['DEMO-2', 'Fixed.'], /carries no receipt/],
    [['DEMO-2', 'no roadmap step since 2026-08-01'], /untouched since 2026-07-01, not 2026-08-01/],
    [['DEMO-1', 'no roadmap step since 2026-07-01'], /DEMO-1 is not stale/],
    [['DEMO-3', 'no roadmap step since 2026-07-01'], /DEMO-3 is not stale/],
    [['DEMO-2', 'repo retired 2026-11-17'], /not marked retired/],
    [['DEMO-2', 'duplicate of DEMO-2'], /cannot be a duplicate of itself/],
    [['DEMO-2', 'duplicate of DEMO-99'], /DEMO-99 is not in this backlog/],
    [['DEMO-2', 'duplicate of DEMO-7'], /DEMO-7 is done; keep a live ticket/],
    [['DEMO-7', 'duplicate of DEMO-1'], /DEMO-7 is already done/],
    [['DEMO-2', 'https://github.com/acme/app/pull/42'], /is not a PR merged into the default branch \(gh: OPEN\)/],
  ];
  for (const [[id, resolution], expected] of cases) {
    const out = run(dir, CLI, ['close', id, '--repo', 'demo', '--resolution', resolution, '--today', TODAY],
      { PATH: `${bin}:${process.env.PATH}`, FAKE_PR_STATE: 'OPEN' });
    assert.equal(out.status, 1, `${id} ${resolution}: ${out.stdout}`);
    assert.match(out.stderr, expected);
  }
  assert.equal(read(dir), before);
  const merged = run(dir, CLI, ['close', 'DEMO-5', '--repo', 'demo', '--resolution', 'https://github.com/acme/app/pull/42'],
    { PATH: `${bin}:${process.env.PATH}`, FAKE_PR_STATE: 'MERGED' });
  assert.equal(merged.status, 0, merged.stderr);
  assert.equal(field(read(dir), 'DEMO-5', 'status'), 'done');
  assert.equal(field(read(dir), 'DEMO-5', 'resolution'), 'https://github.com/acme/app/pull/42');
});

test('close refuses a PR merged into another branch: a stacked PR puts no code on the default branch', () => {
  const dir = home();
  const env = { PATH: `${fakeGh()}:${process.env.PATH}`, FAKE_PR_STATE: 'MERGED' };
  const close = (id, extra) => run(dir, CLI, ['close', id, '--repo', 'demo', '--resolution', 'https://github.com/acme/app/pull/42'], { ...env, ...extra });
  const before = read(dir);
  const stacked = close('DEMO-2', { FAKE_PR_BASE: 'feat/parent' });
  assert.equal(stacked.status, 1, stacked.stdout);
  assert.match(stacked.stderr, /refusing to close DEMO-2: .*merged into feat\/parent, not main/);
  assert.equal(read(dir), before);
  const develop = close('DEMO-2', { FAKE_PR_BASE: 'develop', FAKE_TRUNK: 'develop' });
  assert.equal(develop.status, 0, develop.stderr);
  assert.equal(field(read(dir), 'DEMO-2', 'status'), 'done', 'the default branch is the one gh names, not main');
});

test('a duplicate closes wontfix and the kept ticket gains a link to it', () => {
  const dir = home();
  const out = prune(dir, 'close', 'DEMO-6', '--repo', 'demo', '--resolution', 'duplicate of DEMO-1');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^Closed DEMO-6 wontfix \(duplicate\): duplicate of DEMO-1\nLinked DEMO-1 to DEMO-6\.\nundo: node ".*" undo \d{6}-\d{6}-[0-9a-f]{4}\n$/);
  const after = read(dir);
  assert.equal(field(after, 'DEMO-6', 'status'), 'wontfix');
  assert.equal(field(after, 'DEMO-6', 'resolution'), 'duplicate of DEMO-1');
  assert.equal(field(after, 'DEMO-1', 'links'), 'DEMO-6');
  assert.equal(prune(dir, 'close', 'DEMO-4', '--repo', 'demo', '--resolution', 'duplicate of DEMO-1').status, 0);
  assert.equal(field(read(dir), 'DEMO-1', 'links'), 'DEMO-6; DEMO-4');
});

test('a retired repo is stored once in its roadmap header and every live ticket closes with that date', () => {
  const dir = home({ roadmap: null });
  assert.match(prune(dir, 'status').stdout, /^demo {2}unset {2}live 6 {2}last touched 2026-11-20\n$/);
  assert.equal(prune(dir, 'mark', '--repo', 'demo', '--as', 'parked', '--date', '2026-11-25').status, 0);
  assert.equal(prune(dir, 'check', '--repo', 'demo').stdout, 'closes due: 0\nstale pass skipped: repo parked\n');
  assert.equal(prune(dir, 'mark', '--repo', 'demo', '--as', 'retired', '--date', '2026-11-17').status, 0);
  assert.equal(read(dir, 'var/store/roadmaps/demo.md'), '# Roadmap — demo\n\n- repo-status: retired, 2026-11-17\n');
  assert.match(prune(dir, 'status').stdout, /^demo {2}retired, 2026-11-17 {2}live 6 /);
  const roadmapCheck = run(dir, path.join(SCRIPTS, 'lib-roadmap.js'), ['check', '--repo', 'demo']);
  assert.equal(roadmapCheck.status, 0, roadmapCheck.stdout);
  assert.equal(prune(dir, 'close', 'DEMO-2', '--repo', 'demo', '--resolution', 'repo retired 2026-11-18').status, 1);
  const apply = prune(dir, 'apply', '--repo', 'demo', '--json');
  assert.equal(apply.status, 0, apply.stderr);
  assert.deepEqual(JSON.parse(apply.stdout).closed.map((c) => c.id), ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6']);
  const list = JSON.parse(run(dir, BACKLOG_CLI, ['list', '--repo', 'demo', '--json']).stdout).tickets;
  assert.deepEqual(list.filter((t) => !['done', 'wontfix'].includes(t.status)), []);
  assert.equal(field(read(dir), 'DEMO-5', 'resolution'), 'repo retired 2026-11-17');
  assert.match(prune(dir, 'status').stdout, /live 0/);
});

test('mark keeps the rest of an existing roadmap and replaces an earlier answer in place', () => {
  const dir = home();
  assert.equal(prune(dir, 'mark', '--repo', 'demo', '--as', 'active', '--date', '2026-11-25').status, 0);
  assert.equal(prune(dir, 'mark', '--repo', 'demo', '--as', 'active', '--date', '2026-11-26').status, 0);
  assert.equal(read(dir, 'var/store/roadmaps/demo.md'), ROADMAP.replace('- stale-after: 30 days\n', '- stale-after: 30 days\n- repo-status: active, 2026-11-26\n'));
  assert.equal(prune(dir, 'mark', '--repo', 'demo', '--as', 'dead').status, 1);
});

test('a --date or --today that is not a real day is refused before anything is read or written', () => {
  const dir = home();
  const before = read(dir, 'var/store/roadmaps/demo.md');
  for (const args of [['mark', '--repo', 'demo', '--as', 'retired', '--date', '2026-02-30'], ['check', '--repo', 'demo', '--today', '2026-13-45']]) {
    const out = prune(dir, ...args);
    assert.equal(out.status, 1, args.join(' '));
    assert.match(out.stderr, new RegExp(`^lib-prune: ${args[args.length - 2]} must be YYYY-MM-DD`), out.stderr);
  }
  assert.throws(() => P.markRepo(dir, 'demo', 'retired', '2026-02-30'), /--date must be YYYY-MM-DD/);
  assert.equal(read(dir, 'var/store/roadmaps/demo.md'), before);
});

test('the stale pass is skipped, not guessed, without a sound roadmap', () => {
  const skipped = (dir) => prune(dir, 'check', '--repo', 'demo', '--today', TODAY).stdout;
  assert.equal(skipped(home({ roadmap: null })), 'closes due: 0\nstale pass skipped: no roadmap\n');
  assert.match(skipped(home({ roadmap: ROADMAP.replace(/^- goal: .*$/m, '') })), /skipped: the roadmap has problems/);
  assert.equal(skipped(home({ roadmap: ROADMAP.replace('- since: 2026-07-01\n', '') })),
    'closes due: 0\nstale pass skipped: the roadmap records no since date (lib-roadmap write stamps it)\n');
});

test('the stale clock starts at the roadmap\'s first write, so a new roadmap makes no old ticket stale at once', () => {
  // Tickets filed 2026-07-01, 147 days before the roadmap is first written.
  const dir = home({ roadmap: null });
  const draft = path.join(dir, 'draft.md');
  fs.writeFileSync(draft, ROADMAP.replace('- since: 2026-07-01\n', ''));
  const write = run(dir, path.join(SCRIPTS, 'lib-roadmap.js'), ['write', '--repo', 'demo', '--from', draft, '--today', TODAY]);
  assert.equal(write.status, 0, write.stdout + write.stderr);
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  for (const today of [TODAY, '2026-12-24', '2026-12-25']) assert.equal(check(today), 'closes due: 0\n', today);
  assert.equal(check('2026-12-26'), 'closes due: 4\n'
    + '- DEMO-2: no roadmap step since 2026-11-25\n'
    + '- DEMO-3: no roadmap step since 2026-11-25\n'
    + '- DEMO-4: no roadmap step since 2026-11-25\n'
    + '- DEMO-6: no roadmap step since 2026-11-25\n');
  const close = (since) => prune(dir, 'close', 'DEMO-2', '--repo', 'demo', '--resolution', `no roadmap step since ${since}`, '--today', '2026-12-26');
  assert.match(close('2026-07-01').stderr, /untouched since 2026-11-25, not 2026-07-01/);
  assert.equal(close('2026-11-25').status, 0);
});

test('a ticket a rewrite drops from a step starts its stale clock that day, and again each time it leaves', () => {
  // Today 2026-09-29: the roadmap is 60 days old and DEMO-1 was filed 90 days ago.
  const placed = ROADMAP.replace('- since: 2026-07-01', '- since: 2026-07-31')
    + '- DEMO-2 (feature, impact 4, effort 2, unblocks 0): the order every later step reads.\n';
  const dir = home({ roadmap: placed });
  const stored = () => read(dir, 'var/store/roadmaps/demo.md');
  const write = (text, today) => {
    const draft = path.join(dir, 'draft.md');
    fs.writeFileSync(draft, text);
    const out = run(dir, path.join(SCRIPTS, 'lib-roadmap.js'), ['write', '--repo', 'demo', '--from', draft, '--today', today]);
    assert.equal(out.status, 0, out.stdout + out.stderr);
  };
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  const dropped = placed.replace(/^- DEMO-1 .*\n/m, '');
  write(dropped, '2026-09-29');
  for (const today of ['2026-09-29', '2026-10-28']) assert.doesNotMatch(check(today), /DEMO-1/, today);
  assert.match(check('2026-10-30'), /^- DEMO-1: no roadmap step since 2026-09-29$/m);
  write(placed, '2026-10-09');
  assert.doesNotMatch(stored(), /^- off-roadmap:/m, 'a ticket back in a step keeps no off-roadmap date');
  write(dropped, '2026-10-19');
  assert.doesNotMatch(check('2026-10-30'), /DEMO-1/, 'it left again on 2026-10-19');
  assert.match(check('2026-11-19'), /^- DEMO-1: no roadmap step since 2026-10-19$/m);
  const close = prune(dir, 'close', 'DEMO-1', '--repo', 'demo', '--resolution', 'no roadmap step since 2026-10-19', '--today', '2026-11-19');
  assert.equal(close.status, 0, close.stderr);
  assert.match(stored(), /DEMO-1 2026-10-19/);
  write(dropped, '2026-11-19');
  assert.doesNotMatch(stored(), /DEMO-1/, 'a closed ticket keeps no off-roadmap date');
});

test('a later rewrite that still leaves a ticket out keeps the day it first left', () => {
  // Today 2026-09-29: the roadmap is 60 days old and DEMO-1 was filed 90 days ago.
  const placed = ROADMAP.replace('- since: 2026-07-01', '- since: 2026-07-31')
    + '- DEMO-2 (feature, impact 4, effort 2, unblocks 0): the order every later step reads.\n';
  const dir = home({ roadmap: placed });
  const dropped = placed.replace(/^- DEMO-1 .*\n/m, '');
  const draft = path.join(dir, 'draft.md');
  fs.writeFileSync(draft, dropped);
  for (const today of ['2026-09-29', '2026-10-09']) {
    const out = run(dir, path.join(SCRIPTS, 'lib-roadmap.js'), ['write', '--repo', 'demo', '--from', draft, '--today', today]);
    assert.equal(out.status, 0, out.stdout + out.stderr);
  }
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  assert.doesNotMatch(check('2026-10-28'), /DEMO-1/);
  assert.match(check('2026-10-30'), /^- DEMO-1: no roadmap step since 2026-09-29$/m);
});

test('a malformed off-roadmap item costs only itself its date: the write drops it with a warning and keeps the rest', () => {
  const dir = home({ roadmap: ROADMAP.replace('\n## Step 1', '- off-roadmap: DEMO-2 2026-11-20, DEMO-6 last week\n\n## Step 1') });
  const draft = path.join(dir, 'draft.md');
  fs.writeFileSync(draft, ROADMAP);
  const out = run(dir, path.join(SCRIPTS, 'lib-roadmap.js'), ['write', '--repo', 'demo', '--from', draft, '--today', TODAY]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /^warnings: [1-9][\s\S]*^- .*"DEMO-6 last week"/m);
  assert.match(read(dir, 'var/store/roadmaps/demo.md'), /^- off-roadmap: DEMO-2 2026-11-20$/m);
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  assert.doesNotMatch(check('2026-12-19'), /DEMO-2/);
  assert.match(check('2026-12-21'), /^- DEMO-2: no roadmap step since 2026-11-20$/m);
});

const withOff = (roadmap, items) => roadmap.replace('\n## Step 1', `- off-roadmap: ${items}\n\n## Step 1`);
const offLine = (dir) => (read(dir, 'var/store/roadmaps/demo.md').match(/^- off-roadmap: .*$/m) || [null])[0];
function writeDraft(dir, text, today = TODAY) {
  const draft = path.join(dir, 'draft.md');
  fs.writeFileSync(draft, text);
  const out = run(dir, path.join(SCRIPTS, 'lib-roadmap.js'), ['write', '--repo', 'demo', '--from', draft, '--today', today]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  return out.stdout;
}

test('a write drops a done ticket from off-roadmap', () => {
  const dir = home({ roadmap: withOff(ROADMAP, 'DEMO-3 2026-11-20, DEMO-7 2026-11-20') });
  writeDraft(dir, ROADMAP);
  assert.equal(offLine(dir), '- off-roadmap: DEMO-3 2026-11-20');
});

test('a write drops a ticket the backlog no longer has from off-roadmap', () => {
  const dir = home({ roadmap: withOff(ROADMAP, 'DEMO-3 2026-11-20, DEMO-99 2026-11-20') });
  writeDraft(dir, ROADMAP);
  assert.equal(offLine(dir), '- off-roadmap: DEMO-3 2026-11-20');
});

test('a rewrite keeps the stored off-roadmap dates and ignores the draft\'s line', () => {
  const dir = home({ roadmap: withOff(ROADMAP, 'DEMO-3 2026-11-20') });
  writeDraft(dir, withOff(ROADMAP, 'DEMO-3 2031-01-01, DEMO-4 2031-01-01'));
  assert.equal(offLine(dir), '- off-roadmap: DEMO-3 2026-11-20');
});

test('a first write ignores an off-roadmap line in the draft', () => {
  const dir = home({ roadmap: null });
  writeDraft(dir, withOff(ROADMAP, 'DEMO-3 2031-01-01'));
  assert.equal(offLine(dir), null);
});

test('a ticket dropped from a later step also gets the day of the write', () => {
  const twoSteps = `${ROADMAP}\n## Step 2: Tickets get ordered\n- DEMO-2 (feature, impact 4, effort 2, unblocks 0): the order every later step reads.\n`;
  const dir = home({ roadmap: twoSteps });
  writeDraft(dir, ROADMAP);
  assert.equal(offLine(dir), `- off-roadmap: DEMO-2 ${TODAY}`);
});

test('a person\'s touch after the ticket left the roadmap restarts its stale clock', () => {
  // DEMO-3 was touched 2026-11-20, after it left the roadmap on 2026-10-01.
  const dir = home({ roadmap: withOff(ROADMAP, 'DEMO-3 2026-10-01') });
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  assert.doesNotMatch(check('2026-12-19'), /DEMO-3/);
  assert.match(check('2026-12-21'), /^- DEMO-3: no roadmap step since 2026-11-20$/m);
});

test('a blocked ticket\'s stale clock also starts the day it left the roadmap', () => {
  const dir = home({ roadmap: withOff(ROADMAP, 'DEMO-6 2026-11-20') });
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  assert.doesNotMatch(check('2026-12-19'), /DEMO-6/);
  assert.match(check('2026-12-21'), /^- DEMO-6: no roadmap step since 2026-11-20$/m);
});

test('the warning for a dropped malformed item says which date its ticket ends with', () => {
  // The write drops DEMO-1 from step 1, so DEMO-1 gets a fresh date; DEMO-6 gets none.
  const dir = home({ roadmap: withOff(ROADMAP, 'DEMO-1 last week, DEMO-6 last week') });
  const out = writeDraft(dir, ROADMAP.replace(/^- DEMO-1 .*$/m, '- DEMO-2 (feature, impact 4, effort 2, unblocks 0): the order every later step reads.'));
  assert.equal(offLine(dir), `- off-roadmap: DEMO-1 ${TODAY}`);
  assert.match(out, new RegExp(`^- dropped the malformed off-roadmap item "DEMO-1 last week"; its ticket's off-roadmap date is now ${TODAY}$`, 'm'));
  assert.match(out, /^- dropped the malformed off-roadmap item "DEMO-6 last week"; its ticket keeps no off-roadmap date$/m);
});

test('a write keeps the later date of a ticket the stored off-roadmap lists twice, and says which item it dropped', () => {
  for (const items of ['DEMO-3 2026-11-24, DEMO-3 2026-10-01', 'DEMO-3 2026-10-01, DEMO-3 2026-11-24']) {
    const dir = home({ roadmap: withOff(ROADMAP, items) });
    const out = writeDraft(dir, ROADMAP);
    assert.equal(offLine(dir), '- off-roadmap: DEMO-3 2026-11-24', items);
    assert.match(out, /^- dropped the malformed off-roadmap item "DEMO-3 2026-10-01"; its ticket's off-roadmap date is now 2026-11-24$/m, items);
  }
});

test('a write keeps the off-roadmap dates of tickets the backlog cannot show closed or gone', () => {
  const write = (dir) => run(dir, path.join(SCRIPTS, 'lib-roadmap.js'), ['write', '--repo', 'demo', '--from', path.join(dir, 'draft.md'), '--today', TODAY]);
  const missing = home({ roadmap: withOff(ROADMAP, 'DEMO-3 2026-11-20') });
  fs.rmSync(path.join(missing, 'var', 'store', 'backlog', 'demo.md'));
  fs.writeFileSync(path.join(missing, 'draft.md'), ROADMAP);
  write(missing);
  assert.equal(offLine(missing), '- off-roadmap: DEMO-3 2026-11-20', 'the backlog file is missing');
  const unreadable = home({ roadmap: withOff(ROADMAP, 'DEMO-3 2026-11-20, DEMO-4 2026-11-20, DEMO-7 2026-11-20') });
  edit(unreadable, /(## DEMO-3[^]*?)- status: open\n/, '$1');
  fs.writeFileSync(path.join(unreadable, 'draft.md'), ROADMAP);
  write(unreadable);
  assert.equal(offLine(unreadable), '- off-roadmap: DEMO-3 2026-11-20, DEMO-4 2026-11-20', 'one section is unreadable; a done ticket still drops out');
});

test('the warning finds the ticket in a malformed item with a colon or the date first', () => {
  // The write drops DEMO-1 from step 1, so DEMO-1 gets a fresh date.
  const dir = home({ roadmap: withOff(ROADMAP, 'DEMO-1: 2026-11-01, 2026-11-02 DEMO-1') });
  const out = writeDraft(dir, ROADMAP.replace(/^- DEMO-1 .*$/m, '- DEMO-2 (feature, impact 4, effort 2, unblocks 0): the order every later step reads.'));
  assert.equal(offLine(dir), `- off-roadmap: DEMO-1 ${TODAY}`);
  for (const item of ['DEMO-1: 2026-11-01', '2026-11-02 DEMO-1']) {
    assert.match(out, new RegExp(`^- dropped the malformed off-roadmap item "${item}"; its ticket's off-roadmap date is now ${TODAY}$`, 'm'), item);
  }
});

test('a since date the write repairs outranks an older off-roadmap date', () => {
  // The stored since is malformed, so the write stamps today; DEMO-2 left the roadmap earlier.
  const dir = home({ roadmap: withOff(ROADMAP.replace('- since: 2026-07-01', '- since: last week'), 'DEMO-2 2026-10-01') });
  writeDraft(dir, ROADMAP);
  assert.match(read(dir, 'var/store/roadmaps/demo.md'), new RegExp(`^- since: ${TODAY}$`, 'm'));
  assert.equal(offLine(dir), '- off-roadmap: DEMO-2 2026-10-01');
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  assert.doesNotMatch(check('2026-12-24'), /DEMO-2/);
  assert.match(check('2026-12-26'), new RegExp(`^- DEMO-2: no roadmap step since ${TODAY}$`, 'm'));
});

test('undo of a write that records an off-roadmap date puts back the earlier roadmap byte for byte', () => {
  const both = `${ROADMAP}- DEMO-2 (feature, impact 4, effort 2, unblocks 0): the order every later step reads.\n`;
  const dir = home({ roadmap: both });
  const before = read(dir, 'var/store/roadmaps/demo.md');
  const out = writeDraft(dir, both.replace(/^- DEMO-1 .*\n/m, ''));
  assert.equal(offLine(dir), `- off-roadmap: DEMO-1 ${TODAY}`);
  const id = (out.match(/^undo: node ".*" undo (\S+)$/m) || [])[1];
  const undo = run(dir, path.join(SCRIPTS, 'lib-journal.js'), ['undo', id]);
  assert.equal(undo.status, 0, undo.stdout + undo.stderr);
  assert.equal(read(dir, 'var/store/roadmaps/demo.md'), before);
});

test('undo of a write that placed tickets records the day they leave their step', () => {
  // DEMO-2 had left the roadmap on 2026-09-29; DEMO-4 was never placed. Both were filed 2026-07-01.
  const dir = home({ roadmap: withOff(ROADMAP, 'DEMO-2 2026-09-29') });
  const out = writeDraft(dir, `${ROADMAP}- DEMO-2 (feature, impact 4, effort 2, unblocks 0): the order every later step reads.\n`
    + '- DEMO-4 (engineering, impact 3, effort 1, unblocks 0): the second kind.\n');
  assert.equal(offLine(dir), null);
  const id = (out.match(/^undo: node ".*" undo (\S+)$/m) || [])[1];
  assert.deepEqual(require(path.join(SCRIPTS, 'lib-journal.js')).undo(dir, id, { today: '2026-12-13' }).restored, ['var/store/roadmaps/demo.md']);
  assert.equal(offLine(dir), '- off-roadmap: DEMO-2 2026-12-13, DEMO-4 2026-12-13');
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  assert.doesNotMatch(check('2027-01-12'), /DEMO-[24]/);
  for (const id of ['DEMO-2', 'DEMO-4']) assert.match(check('2027-01-13'), new RegExp(`^- ${id}: no roadmap step since 2026-12-13$`, 'm'));
});

test('a blocked ticket a write drops from its step gets the day of the write', () => {
  const blocked = `${ROADMAP}- DEMO-6 (feature, impact 3, effort 1, unblocks 0): waits on a vendor.\n`;
  const dir = home({ roadmap: blocked });
  writeDraft(dir, ROADMAP);
  const check = (today) => prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  assert.doesNotMatch(check('2026-12-24'), /DEMO-6/);
  assert.match(check('2026-12-26'), new RegExp(`^- DEMO-6: no roadmap step since ${TODAY}$`, 'm'));
});

test('a draft\'s off-roadmap lines never reach the stored roadmap, however many there are', () => {
  const offLines = (dir) => read(dir, 'var/store/roadmaps/demo.md').split(/\r?\n/).filter((line) => line.startsWith('- off-roadmap:'));
  const twice = home();
  const draft = ROADMAP.replace(/^- DEMO-1 .*$/m, '- DEMO-2 (feature, impact 4, effort 2, unblocks 0): the order every later step reads.');
  const draftLines = '- off-roadmap: DEMO-3 2031-01-01\n'.repeat(3);
  writeDraft(twice, `${draft.replace('\n## Step 1', `${draftLines}\n## Step 1`)}\n## Notes\n- off-roadmap: notes are free text.\n`);
  assert.deepEqual(offLines(twice), [`- off-roadmap: DEMO-1 ${TODAY}`, '- off-roadmap: notes are free text.']);
  // In a CRLF draft, a bare "##\r" line is still header to the parser.
  const crlf = home({ roadmap: withOff(ROADMAP, 'DEMO-3 2026-11-20') });
  writeDraft(crlf, ROADMAP.replace('\n## Step 1', '##\n- off-roadmap: DEMO-3 2031-01-01, DEMO-4 2031-01-01\n\n## Step 1').replace(/\n/g, '\r\n'));
  assert.deepEqual(offLines(crlf), ['- off-roadmap: DEMO-3 2026-11-20']);
});

test('a person\'s lib-backlog set or close stamps touched, so the ticket is no longer stale; the API never stamps', () => {
  const dir = home();
  const set = run(dir, BACKLOG_CLI, ['set', 'DEMO-6', '--repo', 'demo', '--pri', 'P1']);
  assert.equal(set.status, 0, set.stderr);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(field(read(dir), 'DEMO-6', 'touched'), today);
  assert.doesNotMatch(prune(dir, 'check', '--repo', 'demo', '--today', today).stdout, /DEMO-6/);
  const B = require(BACKLOG_CLI);
  B.setTicket(dir, { repo: 'demo', id: 'DEMO-2', pri: 'P2' });
  assert.equal(field(read(dir), 'DEMO-2', 'touched'), undefined);
});

test('prune apply journals every close and names the undo; undo reopens them as touched today', () => {
  const dir = home();
  const before = read(dir);
  const due = [...prune(dir, 'check', '--repo', 'demo', '--today', TODAY).stdout.matchAll(/^- (\S+):/gm)].map((m) => m[1]);
  assert.ok(due.length, 'the fixture has stale closes due');
  const apply = prune(dir, 'apply', '--repo', 'demo', '--today', TODAY);
  assert.equal(apply.status, 0, apply.stderr);
  const id = (apply.stdout.match(/^undo: node ".*lib-journal\.js" undo (\S+)$/m) || [])[1];
  assert.ok(id, apply.stdout);
  const undone = run(dir, path.join(SCRIPTS, 'lib-journal.js'), ['undo', id]);
  assert.equal(undone.status, 0, undone.stderr);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(read(dir).replace(new RegExp(`- touched: ${today}\n`, 'g'), ''), before);
  // Only the closes undo reopened: on the real calendar, a ticket apply left
  // open (touched a few days before TODAY) goes stale by itself.
  const again = prune(dir, 'check', '--repo', 'demo', '--today', today).stdout;
  for (const id of due) assert.doesNotMatch(again, new RegExp(`^- ${id}:`, 'm'), `an undone stale close is not due again: ${id}`);
});
