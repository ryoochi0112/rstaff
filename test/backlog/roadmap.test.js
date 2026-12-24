'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// An empty config dir makes locate() resolve core as the sibling checkout, never
// an installed plugin copy that may predate setTicket.
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-roadmap-config-'));
const CLI = path.join(__dirname, '..', '..', 'plugins', 'rstaff-backlog', 'scripts', 'lib-roadmap.js');
const R = require(CLI);

const ROADMAP = `# Roadmap — demo

- goal: A user drops a rough idea and gets back draft PRs.
- goal-source: grill, 2026-11-25
- pri-rule: current P0; next P1; rest P2

## Step 1: Tickets get filed
- DEMO-1 (engineering, impact 5, effort 2, unblocks 1): the write path every later step needs.

## Step 2: Tickets get ordered
- DEMO-2 (feature, impact 4, effort 3, unblocks 0): the roadmap that orders them.
- DEMO-3 (feature, impact 3, effort 1, unblocks 0): the dashboard reads the order.

## Step 3: Fewer typed lines
- DEMO-4 (engineering, impact 4, effort 4, unblocks 0): one go covers a whole idea.

## Notes
- free text here is not a step line.
`;

const ticket = (id, status, pri, deps = '-') => `## ${id}: ticket ${id}\n- status: ${status}\n- pri: ${pri}\n- route: build\n- deps: ${deps}\n- source: hand\n- filed: 2026-07-01\n- falsifier: -\n- cheapest-test: -\n- links: -\n- context: fixture ${id}\n`;
const t = (id, status, pri) => ({ id, status, pri });

function home({ roadmap = ROADMAP, backlog } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-roadmap-'));
  fs.writeFileSync(path.join(dir, 'rstaff.json'), '{}');
  fs.mkdirSync(path.join(dir, 'var', 'store', 'backlog'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'var', 'store', 'backlog', 'demo.md'), backlog || [
    '# Backlog — demo\n', ticket('DEMO-1', 'done', 'P0'), ticket('DEMO-2', 'open', 'P2'),
    ticket('DEMO-3', 'in-progress', 'P1'), ticket('DEMO-4', 'blocked', 'P0'), ticket('DEMO-5', 'blocked', 'P1'),
  ].join('\n'));
  if (roadmap !== null) {
    fs.mkdirSync(path.join(dir, 'var', 'store', 'roadmaps'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md'), roadmap);
  }
  return dir;
}

function cli(dir, ...args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8', cwd: dir, env: { ...process.env, RSTAFF_HOME: dir },
  });
}

test('parses the goal, the pri rule, and ordered steps with one score line per ticket', () => {
  const roadmap = R.parseRoadmap(ROADMAP);
  assert.deepEqual(roadmap.problems, []);
  assert.equal(roadmap.goal, 'A user drops a rough idea and gets back draft PRs.');
  assert.deepEqual(roadmap.rule, { current: 'P0', next: 'P1', rest: 'P2' });
  assert.deepEqual(roadmap.steps.map((step) => step.title), ['Tickets get filed', 'Tickets get ordered', 'Fewer typed lines']);
  assert.deepEqual(roadmap.steps[1].entries[0],
    { id: 'DEMO-2', kind: 'feature', impact: 4, effort: 3, unblocks: 0, reason: 'the roadmap that orders them.' });
});

test('names each malformed roadmap instead of trusting it', () => {
  const cases = [
    [ROADMAP.replace('- DEMO-3 (feature, impact 3, effort 1, unblocks 0): the dashboard reads the order.', '- DEMO-3: the dashboard reads the order.'),
      /line 12: a step line must read/],
    [ROADMAP.replace('- DEMO-4 (engineering', '- DEMO-2 (engineering'), /DEMO-2 is already placed on line 11/],
    [ROADMAP.replace('- DEMO-3 (feature,', '- DEMO-3 (chore,'), /line 12: a step line must read/],
    [ROADMAP.replace('- DEMO-3 (feature,', '* DEMO-3 (feature,'), /line 12: a step line must read/],
    [ROADMAP.replace('- DEMO-3 (feature,', '1. DEMO-3 (feature,'), /line 12: a step line must read/],
    [ROADMAP.replace('## Step 3: Fewer typed lines', '## Step 3 Fewer typed lines'), /line 14: a step heading must read/],
    [ROADMAP.replace('## Step 3: Fewer typed lines', '### Step 3: Fewer typed lines'), /line 14: a step heading must read/],
    [ROADMAP.replace('## Step 3: Fewer typed lines', 'Step 3: Fewer typed lines'), /line 14: a step heading must read/],
    [ROADMAP.replace('## Step 3:', '## Step 4:'), /step 4 is out of order; expected step 3/],
    [ROADMAP.replace(/^- goal: .*$/m, '- goal:'), /^no goal/],
    [ROADMAP.replace(/^- pri-rule: .*$/m, '- pri-rule: current P0; next P3; rest P2'), /^no pri rule/],
    ['- goal: g\n- pri-rule: current P0; next P1; rest P2\n', /^no steps/],
  ];
  for (const [text, expected] of cases) {
    const { problems } = R.parseRoadmap(text);
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0], expected);
  }
});

test('the current step is the first with a live ticket, and pri follows the written rule', () => {
  const plan = R.planRoadmap(R.parseRoadmap(ROADMAP), [
    t('DEMO-1', 'done', 'P0'), t('DEMO-2', 'open', 'P2'), t('DEMO-3', 'in-progress', 'P1'),
    t('DEMO-4', 'blocked', 'P0'), t('DEMO-5', 'open', 'P1'), t('DEMO-6', 'wontfix', 'P1'),
  ]);
  assert.equal(plan.current, 1);
  assert.equal(plan.next, 2);
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.changes, [
    { id: 'DEMO-2', from: 'P2', to: 'P0' },
    { id: 'DEMO-3', from: 'P1', to: 'P0' },
    { id: 'DEMO-4', from: 'P0', to: 'P1' },
    { id: 'DEMO-5', from: 'P1', to: 'P2' },
  ]);
  const custom = R.planRoadmap(R.parseRoadmap(ROADMAP.replace('current P0; next P1', 'current P1; next P2')),
    [t('DEMO-1', 'open', 'P1'), t('DEMO-2', 'open', 'P2'), t('DEMO-4', 'open', 'P2')]);
  assert.equal(custom.current, 0);
  assert.equal(custom.next, 1);
  assert.deepEqual(custom.changes, []);
});

test('a placed ticket missing from the backlog is a problem', () => {
  const plan = R.planRoadmap(R.parseRoadmap(ROADMAP), [t('DEMO-1', 'open', 'P0'), t('DEMO-2', 'done', 'P1'), t('DEMO-3', 'done', 'P1')]);
  assert.deepEqual(plan.problems, ['DEMO-4 is placed in step 3 but is not in the backlog']);
});

test('check reports drift and exits 1; apply sets each pri through lib-backlog and check then passes', () => {
  const dir = home();
  const before = fs.readFileSync(path.join(dir, 'var', 'store', 'backlog', 'demo.md'), 'utf8');
  const check = cli(dir, 'check', '--repo', 'demo');
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stdout, /current step 2 \(Tickets get ordered\) · next step 3 \(Fewer typed lines\)/);
  assert.match(check.stdout, /pri drift: 4\n- DEMO-2 P2 → P0\n/);
  assert.equal(fs.readFileSync(path.join(dir, 'var', 'store', 'backlog', 'demo.md'), 'utf8'), before);

  const apply = cli(dir, 'apply', '--repo', 'demo', '--json');
  assert.equal(apply.status, 0, apply.stderr);
  assert.deepEqual(JSON.parse(apply.stdout).applied.map((c) => `${c.id}:${c.to}`), ['DEMO-2:P0', 'DEMO-3:P0', 'DEMO-4:P1', 'DEMO-5:P2']);
  const after = fs.readFileSync(path.join(dir, 'var', 'store', 'backlog', 'demo.md'), 'utf8');
  const changed = after.split('\n').filter((line, i) => line !== before.split('\n')[i]);
  assert.deepEqual(changed, ['- pri: P0', '- pri: P0', '- pri: P1', '- pri: P2']);
  const recheck = cli(dir, 'check', '--repo', 'demo');
  assert.equal(recheck.status, 0, recheck.stdout);
  assert.match(recheck.stdout, /pri drift: 0\nproblems: none\nwarnings: none\n$/);
});

test('apply writes nothing when the roadmap has a problem or is missing', () => {
  for (const roadmap of [ROADMAP.replace(/^- goal: .*$/m, ''), null]) {
    const dir = home({ roadmap });
    const before = fs.readFileSync(path.join(dir, 'var', 'store', 'backlog', 'demo.md'), 'utf8');
    const apply = cli(dir, 'apply', '--repo', 'demo');
    assert.equal(apply.status, 1, apply.stdout);
    assert.match(apply.stdout, roadmap === null ? /no roadmap: var\/store\/roadmaps\/demo\.md does not exist/ : /no goal/);
    assert.match(apply.stdout, /pri set: 0/);
    assert.equal(fs.readFileSync(path.join(dir, 'var', 'store', 'backlog', 'demo.md'), 'utf8'), before);
  }
});

test('the queue leads with every current step, keeps unmanaged repos in heuristic order, then later steps', () => {
  const plans = R.loadPlans(home(), [
    { ...t('DEMO-1', 'done', 'P0'), repo: 'demo' }, { ...t('DEMO-2', 'open', 'P2'), repo: 'demo' },
    { ...t('DEMO-3', 'open', 'P2'), repo: 'demo' }, { ...t('DEMO-4', 'open', 'P2'), repo: 'demo', deps: 'DEMO-2' },
    { ...t('DEMO-5', 'open', 'P2'), repo: 'demo' },
  ]);
  const ranked = [
    { id: 'OTHER-1', repo: 'other', reason: 'unblocked P0' },
    { id: 'DEMO-5', repo: 'demo', reason: 'oldest unblocked' },
    { id: 'DEMO-4', repo: 'demo', reason: 'oldest unblocked' },
    { id: 'OTHER-2', repo: 'other', reason: 'unblocked P1' },
    { id: 'DEMO-3', repo: 'demo', reason: 'oldest unblocked' },
    { id: 'DEMO-2', repo: 'demo', reason: 'oldest unblocked' },
  ];
  const ordered = R.orderQueue(ranked, plans);
  assert.deepEqual(ordered.map((entry) => `${entry.id} — ${entry.reason}`), [
    'DEMO-2 — roadmap step 2 (current): Tickets get ordered',
    'DEMO-3 — roadmap step 2 (current): Tickets get ordered',
    'OTHER-1 — unblocked P0',
    'OTHER-2 — unblocked P1',
    'DEMO-4 — roadmap step 3: Fewer typed lines',
    'DEMO-5 — not on the demo roadmap',
  ]);
});

const chainRoadmap = (step1) => R.parseRoadmap(`- goal: g\n- pri-rule: current P0; next P1; rest P2\n\n## Step 1: a\n${step1}\n## Step 2: b\n- DEMO-2 (feature, impact 4, effort 1, unblocks 0): second.\n`);
const chainTickets = [t('DEMO-1', 'open', 'P0'), { ...t('DEMO-2', 'open', 'P1'), deps: 'DEMO-1' }, t('DEMO-7', 'open', 'P1')];
const LINE_1 = '- DEMO-1 (feature, impact 5, effort 1, unblocks 1): first.\n';
const LINE_7 = '- DEMO-7 (engineering, impact 2, effort 1, unblocks 0): ready.\n';

test('the current step should hold min(5, ready tickets in the backlog) ready tickets', () => {
  const thin = R.parseRoadmap(`- goal: g\n- pri-rule: current P0; next P1; rest P2\n\n## Step 1: a\n${LINE_1}\n## Step 2: b\n- DEMO-2 (feature, impact 4, effort 1, unblocks 0): second.\n${LINE_7}`);
  assert.deepEqual(R.planRoadmap(thin, chainTickets).problems, []);
  assert.deepEqual(R.planRoadmap(thin, chainTickets).warnings,
    ['step 1 (current) has 1 ready ticket(s); place at least 2 (open, every dep done) in it']);
  assert.deepEqual(R.planRoadmap(chainRoadmap(LINE_1 + LINE_7), chainTickets).warnings, []);
  const five = Array.from({ length: 6 }, (_, i) => t(`DEMO-${i + 10}`, 'open', 'P1'));
  const lines = five.map((x, i) => `- ${x.id} (${i ? 'feature' : 'engineering'}, impact 3, effort 1, unblocks 0): r.\n`);
  const fiveOfSix = R.parseRoadmap(`- goal: g\n- pri-rule: current P0; next P1; rest P2\n\n## Step 1: a\n${lines.slice(0, 5).join('')}\n## Step 2: b\n${lines[5]}`);
  assert.deepEqual(R.planRoadmap(fiveOfSix, five).warnings, []);
  const unplacedReady = [...five, t('DEMO-30', 'open', 'P2')];
  assert.deepEqual(R.planRoadmap(chainRoadmap(LINE_1 + LINE_7), [...chainTickets, ...unplacedReady.slice(0, 4)]).warnings,
    ['step 1 (current) has 2 ready ticket(s); place at least 5 (open, every dep done) in it']);
});

test('a dependent placed in the step of its open dependency is a problem', () => {
  const sameStep = chainRoadmap(LINE_1 + LINE_7 + '- DEMO-2 (feature, impact 4, effort 1, unblocks 0): too early.\n');
  assert.deepEqual(R.planRoadmap(sameStep, chainTickets).warnings,
    ['DEMO-2 waits on DEMO-1, so it belongs in a step after step 1']);
});

test('a roadmap with problems leaves its repo in heuristic order', () => {
  const plans = R.loadPlans(home({ roadmap: ROADMAP.replace(/^- goal: .*$/m, '') }),
    [{ ...t('DEMO-2', 'open', 'P2'), repo: 'demo' }, { ...t('DEMO-3', 'open', 'P2'), repo: 'demo' }]);
  const ranked = [{ id: 'DEMO-3', repo: 'demo', reason: 'oldest unblocked' }, { id: 'DEMO-2', repo: 'demo', reason: 'oldest unblocked' }];
  assert.deepEqual(R.orderQueue(ranked, plans), ranked);
});

test('one placed kind only is a warning', () => {
  const featureOnly = chainRoadmap(LINE_1);
  assert.deepEqual(R.planRoadmap(featureOnly, [t('DEMO-1', 'open', 'P0'), { ...t('DEMO-2', 'open', 'P1'), deps: 'DEMO-1' }]).warnings,
    ['every placed ticket is feature; place at least one open engineering ticket if the backlog has one']);
  const closedEngineering = chainRoadmap(LINE_1 + LINE_7);
  assert.deepEqual(R.planRoadmap(closedEngineering, [t('DEMO-1', 'open', 'P0'), { ...t('DEMO-2', 'open', 'P1'), deps: 'DEMO-1' }, t('DEMO-7', 'done', 'P1')]).warnings,
    ['every placed ticket is feature; place at least one open engineering ticket if the backlog has one']);
});

test('closing a current-step ticket keeps the roadmap order and apply still works', () => {
  const lines = (ids, kind) => ids.map((id) => `- ${id} (${kind}, impact 4, effort 2, unblocks 0): r.`).join('\n');
  const roadmap = `- goal: g\n- pri-rule: current P0; next P1; rest P2\n\n## Step 1: now\n${lines(['DEMO-1', 'DEMO-2', 'DEMO-3'], 'feature')}\n${lines(['DEMO-4', 'DEMO-5'], 'engineering')}\n\n## Step 2: later\n${lines(['DEMO-6'], 'feature')}\n${lines(['DEMO-7'], 'engineering')}\n`;
  const backlog = ['# Backlog — demo\n', ...['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6'].map((id) => ticket(id, 'open', 'P2')),
    ticket('DEMO-7', 'open', 'P2', 'DEMO-1')].join('\n');
  const dir = home({ roadmap, backlog });
  assert.equal(cli(dir, 'apply', '--repo', 'demo').status, 0);
  assert.equal(cli(dir, 'check', '--repo', 'demo').status, 0);
  const file = path.join(dir, 'var', 'store', 'backlog', 'demo.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('## DEMO-2: ticket DEMO-2\n- status: open', '## DEMO-2: ticket DEMO-2\n- status: in-progress'));
  const check = cli(dir, 'check', '--repo', 'demo');
  assert.equal(check.status, 1);
  assert.match(check.stdout, /problems: none\nwarnings: 1\n- step 1 \(current\) has 4 ready ticket\(s\); place at least 5/);
  const tickets = require(path.join(require('../../plugins/rstaff/scripts/locate.js').locate('rstaff'), 'scripts', 'lib-backlog.js'))
    .readBacklog(dir, 'demo').tickets;
  const ranked = [{ id: 'OTHER-1', repo: 'other', reason: 'unblocked P0' }, ...['DEMO-6', 'DEMO-5', 'DEMO-1'].map((id) => ({ id, repo: 'demo', reason: 'h' }))];
  assert.deepEqual(R.orderQueue(ranked, R.loadPlans(dir, tickets)).map((entry) => entry.id), ['DEMO-1', 'DEMO-5', 'OTHER-1', 'DEMO-6']);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('## DEMO-1: ticket DEMO-1\n- status: open', '## DEMO-1: ticket DEMO-1\n- status: done'));
  const apply = cli(dir, 'apply', '--repo', 'demo', '--json');
  assert.equal(apply.status, 0, apply.stdout);
  assert.deepEqual(JSON.parse(apply.stdout).problems, []);
});

test('repo-status and stale-after are header fields; a parked or retired repo needs no goal, rule or steps', () => {
  const plain = R.parseRoadmap(ROADMAP);
  assert.equal(plain.repoStatus, null);
  assert.equal(plain.staleAfterDays, 30);
  const tuned = R.parseRoadmap(ROADMAP.replace('- pri-rule:', '- stale-after: 45 days\n- repo-status: active, 2026-11-25\n- pri-rule:'));
  assert.deepEqual([tuned.problems, tuned.staleAfterDays, tuned.repoStatus], [[], 45, { state: 'active', date: '2026-11-25' }]);
  for (const state of ['parked', 'retired']) {
    const idle = R.parseRoadmap(`# Roadmap — demo\n\n- repo-status: ${state}, 2026-11-17\n`);
    assert.deepEqual([idle.problems, idle.repoStatus], [[], { state, date: '2026-11-17' }]);
    const plan = R.planRoadmap(idle, [t('DEMO-1', 'open', 'P1'), t('DEMO-2', 'open', 'P2')]);
    assert.deepEqual([plan.problems, plan.warnings, plan.changes], [[], [], []], state);
    const withSteps = R.parseRoadmap(ROADMAP.replace('- pri-rule:', `- repo-status: ${state}, 2026-11-17\n- pri-rule:`));
    const stepsPlan = R.planRoadmap(withSteps, [t('DEMO-1', 'done', 'P0'), t('DEMO-2', 'open', 'P2'), t('DEMO-3', 'open', 'P2'), t('DEMO-4', 'open', 'P0')]);
    assert.deepEqual([stepsPlan.problems, stepsPlan.warnings, stepsPlan.changes], [[], [], []], `${state} with steps`);
  }
  assert.deepEqual(R.parseRoadmap('- repo-status: active, 2026-11-25\n').problems.map((p) => p.slice(0, 7)),
    ['no goal', 'no pri ', 'no step']);
  assert.equal(R.parseRoadmap(ROADMAP.replace('- pri-rule:', '- since: 2026-11-25\n- pri-rule:')).since, '2026-11-25');
  assert.equal(plain.since, null);
  assert.deepEqual([...R.parseRoadmap(ROADMAP.replace('- pri-rule:', '- off-roadmap: DEMO-2 2026-11-25, DEMO-3 2026-12-01\n- pri-rule:')).offRoadmap],
    [['DEMO-2', '2026-11-25'], ['DEMO-3', '2026-12-01']]);
  assert.deepEqual([...plain.offRoadmap], []);
  for (const [line, expected] of [['- repo-status: dead, 2026-11-17', /^repo-status must read/], ['- stale-after: 30', /^stale-after must read/],
    ['- since: last week', /^since must read/], ['- off-roadmap: DEMO-2 2026-11-25, DEMO-3', /^off-roadmap must read/]]) {
    const { problems } = R.parseRoadmap(ROADMAP.replace('- pri-rule:', `${line}\n- pri-rule:`));
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0], expected);
  }
});

test('a header date that is not a real day is a problem, not a date', () => {
  for (const [line, expected] of [['- since: 2026-13-45', /^since must read/], ['- off-roadmap: DEMO-2 2026-02-30', /^off-roadmap must read/],
    ['- repo-status: retired, 2026-02-30', /^repo-status must read/]]) {
    const roadmap = R.parseRoadmap(ROADMAP.replace('- pri-rule:', `${line}\n- pri-rule:`));
    assert.equal(roadmap.problems.length, 1, JSON.stringify(roadmap.problems));
    assert.match(roadmap.problems[0], expected);
    assert.deepEqual([roadmap.since, [...roadmap.offRoadmap], roadmap.repoStatus], [null, [], null], line);
  }
  const dir = home({ roadmap: null });
  const draft = path.join(dir, 'draft.md');
  fs.writeFileSync(draft, ROADMAP);
  const write = cli(dir, 'write', '--repo', 'demo', '--from', draft, '--today', '2026-13-45');
  assert.equal(write.status, 1);
  assert.match(write.stderr, /--today must be YYYY-MM-DD/);
  assert.equal(fs.existsSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md')), false);
});

test('an off-roadmap header that lists a ticket twice is a problem, and the later date counts', () => {
  for (const items of ['DEMO-2 2026-11-25, DEMO-2 2026-10-01', 'DEMO-2 2026-10-01, DEMO-2 2026-11-25']) {
    const roadmap = R.parseRoadmap(ROADMAP.replace('- pri-rule:', `- off-roadmap: ${items}\n- pri-rule:`));
    assert.equal(roadmap.problems.length, 1, JSON.stringify(roadmap.problems));
    assert.match(roadmap.problems[0], /^off-roadmap lists DEMO-2 twice/);
    assert.equal(roadmap.offRoadmap.get('DEMO-2'), '2026-11-25', items);
  }
});

test('write is the journaled writer of the roadmap: undo puts back the earlier file, or removes a new one', () => {
  const dir = home({ roadmap: null });
  const journalCli = path.join(path.dirname(CLI), 'lib-journal.js');
  const draft = path.join(dir, 'draft.md');
  const undoId = (out) => (out.match(/^undo: node ".*" undo (\S+)$/m) || [])[1];
  const stamped = ROADMAP.replace('- pri-rule: current P0; next P1; rest P2\n', '$&- since: 2026-11-25\n');
  fs.writeFileSync(draft, ROADMAP);
  const first = cli(dir, 'write', '--repo', 'demo', '--from', draft, '--today', '2026-11-25');
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md'), 'utf8'), stamped);
  fs.writeFileSync(draft, ROADMAP.replace('Tickets get filed', 'Tickets get written'));
  const second = cli(dir, 'write', '--repo', 'demo', '--from', draft);
  const undo = (id) => spawnSync(process.execPath, [journalCli, 'undo', id], { encoding: 'utf8', cwd: dir, env: { ...process.env, RSTAFF_HOME: dir } });
  assert.equal(undo(undoId(second.stdout)).status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md'), 'utf8'), stamped);
  assert.equal(undo(undoId(first.stdout)).status, 0);
  assert.equal(fs.existsSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md')), false);
});

test('write stamps since with the first write\'s date and keeps it on every later write, whatever the draft says', () => {
  const dir = home({ roadmap: null });
  const draft = path.join(dir, 'draft.md');
  const stored = () => fs.readFileSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md'), 'utf8');
  const stamped = ROADMAP.replace('- pri-rule: current P0; next P1; rest P2\n', '$&- since: 2026-11-25\n');
  fs.writeFileSync(draft, ROADMAP);
  assert.equal(cli(dir, 'write', '--repo', 'demo', '--from', draft, '--today', '2026-11-25').status, 0);
  assert.equal(stored(), stamped);
  fs.writeFileSync(draft, ROADMAP.replace('- pri-rule: current P0; next P1; rest P2\n', '$&- since: 2026-01-01\n').replace('Tickets get filed', 'Tickets get written'));
  const rewrite = cli(dir, 'write', '--repo', 'demo', '--from', draft, '--today', '2026-12-20');
  assert.equal(rewrite.status, 0, rewrite.stdout + rewrite.stderr);
  assert.equal(stored(), stamped.replace('Tickets get filed', 'Tickets get written'));
  assert.equal(cli(dir, 'write', '--repo', 'demo', '--from', draft, '--today', '20261220').status, 1);
});

test('a draft\'s since lines never outvote the stored since, however many there are', () => {
  const dir = home({ roadmap: null });
  const draft = path.join(dir, 'draft.md');
  const sinceLines = () => fs.readFileSync(path.join(dir, 'var', 'store', 'roadmaps', 'demo.md'), 'utf8')
    .split(/\r?\n/).filter((line) => line.startsWith('- since:'));
  const write = (text) => {
    fs.writeFileSync(draft, text);
    const out = cli(dir, 'write', '--repo', 'demo', '--from', draft, '--today', '2026-11-25');
    assert.equal(out.status, 0, out.stdout + out.stderr);
  };
  write(ROADMAP);
  write(ROADMAP.replace('- pri-rule:', '- since: 2031-01-01\n- since: 2031-01-01\n- pri-rule:'));
  assert.deepEqual([sinceLines(), R.readRoadmap(dir, 'demo').since], [['- since: 2026-11-25'], '2026-11-25']);
  // In a CRLF draft, a bare "##\r" line is still header to the parser.
  write(ROADMAP.replace('- pri-rule:', '##\n- since: 2031-01-01\n- pri-rule:').replace(/\n/g, '\r\n'));
  assert.deepEqual([sinceLines(), R.readRoadmap(dir, 'demo').since], [['- since: 2026-11-25'], '2026-11-25']);
});

test('apply refuses with code ECHANGED when the backlog is not the text the caller planned on', () => {
  const dir = home();
  const file = path.join(dir, 'var', 'store', 'backlog', 'demo.md');
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => R.applyRoadmap(dir, 'demo', { expect: 'not-the-hash' }), { code: 'ECHANGED' });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});
