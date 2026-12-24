'use strict';
// Every backlog and roadmap reader and writer finds its file under var/store/: a
// control repo whose store is only var/store/ works end to end, and nothing ever
// appears at the legacy backlog/ or roadmaps/ paths.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-store-config-'));
const ROOT = path.join(__dirname, '..', '..');
const SCRIPTS = path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts');
const CORE_CLI = path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'lib-backlog.js');

const ticket = (id, pri) => `## ${id}: ticket ${id}\n- status: open\n- pri: ${pri}\n- route: build\n- deps: -\n- source: hand\n- filed: 2026-07-01\n- falsifier: -\n- cheapest-test: -\n- links: -\n- context: fixture ${id}\n`;
const ROADMAP = `# Roadmap — demo

- goal: A user drops a rough idea and gets back draft PRs.
- goal-source: grill, 2026-11-25
- pri-rule: current P0; next P1; rest P2

## Step 1: Tickets get filed
- DEMO-1 (engineering, impact 5, effort 2, unblocks 1): the write path.

## Step 2: Tickets get ordered
- DEMO-2 (feature, impact 4, effort 3, unblocks 0): the order.
`;

test('a control repo with only var/store/ works end to end: add, set, close, validate, rank, roadmap, prune, undo', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-store-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}');
  fs.mkdirSync(path.join(home, 'var', 'store', 'backlog'), { recursive: true });
  fs.mkdirSync(path.join(home, 'var', 'store', 'roadmaps'), { recursive: true });
  const file = path.join(home, 'var', 'store', 'backlog', 'demo.md');
  fs.writeFileSync(file, ['# Backlog — demo\n', ticket('DEMO-1', 'P2'), ticket('DEMO-2', 'P2')].join('\n'));
  const run = (script, ...args) => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: home, encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: home } });
    assert.equal(r.status, 0, `${path.basename(script)} ${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  const text = () => fs.readFileSync(file, 'utf8');

  assert.equal(run(CORE_CLI, 'add', '--repo', 'demo', '--type', 'DEMO', '--title', 'A third', '--pri', 'P2', '--route', 'build', '--context', 'x'),
    'Filed DEMO-003 in var/store/backlog/demo.md.\n');
  assert.equal(run(CORE_CLI, 'set', 'DEMO-003', '--repo', 'demo', '--pri', 'P1'), 'Updated DEMO-003 in var/store/backlog/demo.md.\n');
  assert.equal(run(CORE_CLI, 'close', 'DEMO-003', '--repo', 'demo', '--status', 'wontfix', '--resolution', 'out of scope'),
    'Closed DEMO-003 in var/store/backlog/demo.md.\n');
  assert.match(text(), /## DEMO-003: A third\n- status: wontfix\n- resolution: out of scope\n- pri: P1\n/);
  run(CORE_CLI, 'validate');
  assert.match(run(CORE_CLI, 'rank'), /demo DEMO-1 P2/);
  assert.match(run(CORE_CLI, 'list'), /demo {2}DEMO-2 {2}P2 {2}open/);

  const draft = path.join(home, 'draft.md');
  fs.writeFileSync(draft, ROADMAP);
  run(path.join(SCRIPTS, 'lib-roadmap.js'), 'write', '--repo', 'demo', '--from', draft, '--today', '2026-11-25');
  assert.equal(fs.readFileSync(path.join(home, 'var', 'store', 'roadmaps', 'demo.md'), 'utf8'),
    ROADMAP.replace('- pri-rule: current P0; next P1; rest P2\n', '$&- since: 2026-11-25\n'));
  run(path.join(SCRIPTS, 'lib-roadmap.js'), 'apply', '--repo', 'demo');
  assert.match(text(), /## DEMO-1:[^#]*- pri: P0/);
  assert.match(text(), /## DEMO-2:[^#]*- pri: P1/);

  run(path.join(SCRIPTS, 'lib-prune.js'), 'mark', '--repo', 'demo', '--as', 'active', '--date', '2026-11-25');
  assert.match(fs.readFileSync(path.join(home, 'var', 'store', 'roadmaps', 'demo.md'), 'utf8'), /^- repo-status: active, 2026-11-25$/m);
  run(path.join(SCRIPTS, 'lib-prune.js'), 'close', 'DEMO-2', '--repo', 'demo', '--resolution', 'duplicate of DEMO-1');
  assert.match(text(), /## DEMO-2:[^#]*- status: wontfix\n- resolution: duplicate of DEMO-1/);

  const [last] = run(path.join(SCRIPTS, 'lib-journal.js'), 'list').split('\n');
  assert.match(last, /lib-prune close +var\/store\/backlog\/demo\.md DEMO-2/);
  run(path.join(SCRIPTS, 'lib-journal.js'), 'undo', last.split(' ')[0]);
  assert.match(text(), /## DEMO-2:[^#]*- status: open/);

  for (const legacy of ['backlog', 'roadmaps']) assert.equal(fs.existsSync(path.join(home, legacy)), false, `${legacy}/ never appears`);
});

test('the control repo ignores var/store/ and nothing a branch tracks, so a pull deletes nothing', () => {
  const ignored = (rel) => spawnSync('git', ['-C', ROOT, 'check-ignore', '-q', '--no-index', rel]).status === 0;
  for (const rel of ['var/store/backlog/x.md', 'var/store/roadmaps/x.md']) assert.equal(ignored(rel), true, rel);
  for (const rel of ['backlog/x.md', 'roadmaps/x.md', 'test/backlog/x.test.js']) assert.equal(ignored(rel), false, rel);
});

test('until the store is migrated, a roadmap write refuses and creates nothing', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-store-legacy-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}');
  fs.mkdirSync(path.join(home, 'backlog'));
  fs.writeFileSync(path.join(home, 'backlog', 'demo.md'), ['# Backlog — demo\n', ticket('DEMO-1', 'P2')].join('\n'));
  const draft = path.join(home, 'draft.md');
  fs.writeFileSync(draft, ROADMAP);
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib-roadmap.js'), 'write', '--repo', 'demo', '--from', draft],
    { cwd: home, encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: home } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /migrate-store/);
  assert.equal(fs.existsSync(path.join(home, 'var', 'store')), false);
});

test('undo and the roadmap writer re-read the file after journaling: a write in between is left alone', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-store-readback-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}');
  fs.mkdirSync(path.join(home, 'var', 'store', 'backlog'), { recursive: true });
  const file = path.join(home, 'var', 'store', 'backlog', 'demo.md');
  fs.writeFileSync(file, ['# Backlog — demo\n', ticket('DEMO-1', 'P2')].join('\n'));
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  process.env.RSTAFF_HOME = home;
  const J = require(path.join(SCRIPTS, 'lib-journal.js'));
  const R = require(path.join(SCRIPTS, 'lib-roadmap.js'));
  const append = fs.appendFileSync;
  t.after(() => { fs.appendFileSync = append; });
  // Another session writes `target` the moment the journal line is appended.
  const writeDuringJournal = (target, text) => {
    fs.appendFileSync = (...args) => { append(...args); fs.appendFileSync = append; fs.writeFileSync(target, text); };
  };

  const roadmap = path.join(home, 'var', 'store', 'roadmaps', 'demo.md');
  fs.mkdirSync(path.dirname(roadmap), { recursive: true });
  writeDuringJournal(roadmap, 'another session\n');
  assert.throws(() => R.writeRoadmap(home, 'demo', ROADMAP), (e) => e.code === 'ECHANGED');
  assert.equal(fs.readFileSync(roadmap, 'utf8'), 'another session\n');

  const journal = { id: J.newId(), by: 'test' };
  const B = require(CORE_CLI);
  B.setTicket(home, { repo: 'demo', id: 'DEMO-1', pri: 'P1',
    beforeWrite: (section) => J.record(home, journal, { file, ticket: 'DEMO-1', ...section }) });
  const foreign = fs.readFileSync(file, 'utf8').replace('fixture DEMO-1', 'fixture DEMO-1, edited meanwhile');
  writeDuringJournal(file, foreign);
  const result = J.undo(home, journal.id);
  assert.deepEqual(result.restored, []);
  assert.deepEqual(result.skipped, ['var/store/backlog/demo.md DEMO-1 (changed since)']);
  assert.equal(fs.readFileSync(file, 'utf8'), foreign);
});
