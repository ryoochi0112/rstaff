'use strict';
// Memory store surfacing at session start: budget, the confirmed set, rank and cut,
// scope, the off switch, and the never-silent failure lines.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const F = require('./memory-fixture.js');

function ac1(t) {
  const fx = F.mkFixture(t);
  const entries = F.ac1Entries();
  F.writeStore(fx.home, entries);
  return { fx, entries, x: fx.repo('repo-x') };
}

test('AC1: the memory section stays within 8,000 code points when in-scope statements exceed it', (t) => {
  const { fx, entries, x } = ac1(t);
  assert.equal(entries.length, 100);
  assert.equal(entries.filter((e) => e.kind === 'preference').length, 30);
  assert.ok(entries.filter((e) => e.scope === 'repo:repo-x').length >= 40);
  const inScope = entries.filter((e) => e.kind === 'preference' || e.scope === 'repo:repo-x');
  assert.ok(inScope.reduce((n, e) => n + F.codePoints(e.statement), 0) > 8000, 'fixture must exceed the budget');
  const r = F.sessionStart(fx, x);
  assert.equal(r.status, 0, r.stderr);
  const section = F.memorySection(r.context);
  assert.ok(section, 'a memory section must be printed');
  assert.ok(F.codePoints(section) <= 8000, `section is ${F.codePoints(section)} code points`);
});

test('AC2: the 20 confirmed statements all show with no not-shown line', (t) => {
  const fx = F.mkFixture(t);
  const { statements } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'memory-confirmed-statements.json'), 'utf8'));
  assert.equal(statements.length, 20);
  F.writeStore(fx.home, statements.map((s, i) => F.entry(`m-${(0xa000 + i).toString(16)}`, 'preference', s)));
  const r = F.sessionStart(fx, fx.repo('any-repo'));
  assert.equal(r.status, 0, r.stderr);
  for (const s of statements) assert.ok(r.context.includes(`- preference: ${s}\n`), `missing: ${s}`);
  assert.doesNotMatch(r.context, /not shown/);
});

// Repo-share fixtures. Every entry has a distinct statement and a distinct confirmed
// date. Preferences are newer than repo entries, so a single date order fails AC5a.
// Repo entries alternate kinds, and in the 40-entry fixture their dates run against
// id order, so an id-first order fails AC5b and a kind-first order fails AC1.
const prefsOver = (n = 60) => Array.from({ length: n }, (_, i) => F.entry(`m-${(0x1000 + i).toString(16)}`, 'preference',
  F.statement(`p${i}`), { confirmed: F.daysAgo(1 + ((i * 7) % n)) }));
const repoX = (n, len) => Array.from({ length: n }, (_, i) => F.entry(`m-${(0x2000 + i).toString(16)}`, i % 2 ? 'principle' : 'recipe',
  F.statement(`x${i}`, len), { confirmed: F.daysAgo(100 + ((i * 11) % n)) }));
const yRecipe = F.entry('m-3000', 'recipe', 'Y-only recipe marker', { source: 'repo-y', confirmed: F.daysAgo(300) });

// Runs session start in repo-x on `entries`; returns the section split into lines.
function sectionIn(t, entries) {
  const fx = F.mkFixture(t);
  F.writeStore(fx.home, entries);
  const r = F.sessionStart(fx, fx.repo('repo-x'));
  assert.equal(r.status, 0, r.stderr);
  const section = F.memorySection(r.context);
  assert.ok(section, 'a memory section must be printed');
  const lines = section.split('\n').filter(Boolean);
  return {
    fx, section, lines,
    repo: lines.filter((l) => /^- (recipe|principle) \(repo-x\): /.test(l)),
    prefs: lines.filter((l) => l.startsWith('- preference: ')),
  };
}
const lineSum = (lines) => lines.reduce((n, l) => n + F.codePoints(l) + 1, 0);

test('repo share AC1: all 10 repo entries show when preferences alone exceed the budget', (t) => {
  const prefs = prefsOver();
  const repo = repoX(10, 150);
  assert.ok(prefs.reduce((n, e) => n + F.codePoints(e.statement), 0) > 8000);
  assert.ok(repo.reduce((n, e) => n + F.codePoints(e.statement), 0) < 4000);
  const { section, repo: shown } = sectionIn(t, [...prefs, ...repo]);
  for (const e of repo) assert.ok(section.includes(`: ${e.statement}\n`), `missing: ${e.statement}`);
  // AC 5b's order where every repo entry shows: newest first, so kinds interleave.
  assert.deepEqual(shown, [...repo].sort((a, b) => b.confirmed.localeCompare(a.confirmed))
    .map((e) => `- ${e.kind} (repo-x): ${e.statement}`));
});

test('repo share AC2: repo entries stop at their 4,000 share when preferences need the room', (t) => {
  const { section, repo, prefs } = sectionIn(t, [...prefsOver(), ...repoX(40, 200)]);
  assert.ok(lineSum(repo) <= 4000, `repo lines total ${lineSum(repo)}`);
  assert.ok(prefs.length >= 1, 'no preference shown');
  assert.ok(F.codePoints(section) > 7000, `section is only ${F.codePoints(section)} code points`);
});

const BASELINE = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
  'plugins', 'cache', 'rstaff', 'rstaff', '0.16.1', 'scripts', 'lib-memory.js');

test('repo share AC3a: with no repo entry the section matches the released 0.16.1 output',
  { skip: !fs.existsSync(BASELINE) && `released 0.16.1 lib-memory.js not installed at ${BASELINE}` }, (t) => {
    const { fx, lines, prefs } = sectionIn(t, [...prefsOver(), yRecipe]);
    const old = require(BASELINE).renderSection(fx.home, fx.repo('repo-x'), { env: {} }).split('\n').filter(Boolean);
    assert.equal(prefs.length, old.filter((l) => l.startsWith('- preference: ')).length);
    // The body matches; the header now counts all 60 preferences, not the ones shown.
    assert.deepEqual(lines.slice(1), old.slice(1));
    assert.equal(lines[0], '## rstaff memory (60 preferences, 0 recipes/principles for repo-x)');
  });

test('repo share AC3b: room preferences leave unused goes to repo entries', (t) => {
  const { repo, prefs } = sectionIn(t, [...prefsOver(5), ...repoX(40, 200)]);
  assert.equal(prefs.length, 5);
  assert.ok(lineSum(repo) > 4000, `repo lines total only ${lineSum(repo)}`);
});

test('repo share AC4: every criterion fixture stays within 8,000 code points', (t) => {
  for (const entries of [
    [...prefsOver(), ...repoX(10, 150)],
    [...prefsOver(), ...repoX(40, 200)],
    [...prefsOver(), yRecipe],
    [...prefsOver(5), ...repoX(40, 200)],
    [...prefsOver(), ...repoX(40, 200), yRecipe],
  ]) {
    const { section } = sectionIn(t, entries);
    assert.ok(F.codePoints(section) <= 8000, `section is ${F.codePoints(section)} code points`);
  }
});

test('repo share AC5: repo entries first, newest first per group, true counts, N, and scope', (t) => {
  const prefs = prefsOver();
  const repo = repoX(40, 200);
  const all = [...prefs, ...repo, yRecipe];
  assert.equal(new Set(all.map((e) => e.confirmed)).size, all.length, 'dates must be distinct');
  const { section, lines, repo: repoShown, prefs: prefShown } = sectionIn(t, all);
  const body = lines.filter((l) => l.startsWith('- '));
  const confirmedOf = (line) => all.find((e) => line.endsWith(`: ${e.statement}`)).confirmed;
  // (a) every repo line before every preference line
  assert.ok(repoShown.length > 0 && prefShown.length > 0);
  assert.deepEqual(body, [...repoShown, ...prefShown]);
  // (b) strictly descending confirmed dates within each group
  for (const group of [repoShown, prefShown]) {
    const dates = group.map(confirmedOf);
    dates.slice(1).forEach((d, i) => assert.ok(d < dates[i], `${d} is not older than ${dates[i]}`));
  }
  // (c) header numbers are the totals in scope, the Y recipe excluded
  assert.equal(lines[0], `## rstaff memory (${prefs.length} preferences, ${repo.length} recipes/principles for repo-x)`);
  // (d) the last line counts the 100 in-scope entries not shown, the Y recipe excluded
  assert.equal(lines[lines.length - 1], `${100 - body.length} more not shown — /prune`);
  // (e) the Y recipe stays out
  assert.ok(!section.includes('Y-only recipe marker'));
});

test('AC4: a recipe from repo Y never shows in repo X; a preference from Y does', (t) => {
  const fx = F.mkFixture(t);
  F.writeStore(fx.home, [
    F.entry('m-0001', 'recipe', 'Before a schema change, dry-run the migration in Y.', { source: 'repo-y' }),
    F.entry('m-0002', 'preference', 'Lead every answer with the conclusion.', { source: 'repo-y' }),
  ]);
  const out = F.sessionStart(fx, fx.repo('repo-x')).context;
  assert.match(out, /^- preference: Lead every answer with the conclusion\.$/m);
  assert.doesNotMatch(out, /dry-run the migration/);
  assert.match(F.sessionStart(fx, fx.repo('repo-y')).context, /^- recipe \(repo-y\): Before a schema change/m);
});

test('AC11: RSTAFF_MEMORY=off prints the off line and none of the 100 statements', (t) => {
  const { fx, entries, x } = ac1(t);
  const r = F.sessionStart(fx, x, { RSTAFF_MEMORY: 'off' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.context.split('\n').includes('rstaff memory: surfacing off'));
  for (const e of entries) assert.ok(!r.context.includes(e.statement), e.id);
});

// A store set up the way backfill sets it up: one journaled write.
function setUp(fx) {
  F.M.writeStore(fx.home, 'memory backfill', null, F.M.serialize([F.entry('m-0001', 'preference', 'Lead with the conclusion.')]), { added: ['m-0001'] });
}

test('AC12a: a deleted store dir prints the missing line, exits 0, and is not recreated', (t) => {
  const fx = F.mkFixture(t);
  setUp(fx);
  fs.rmSync(F.M.storeDir(fx.home), { recursive: true });
  const r = F.sessionStart(fx, fx.repo('repo-x'));
  assert.equal(r.status, 0, r.stderr);
  const lines = r.context.split('\n').filter((l) => l.includes('memory store missing'));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes('`/rstaff:health`'));
  assert.equal(fs.existsSync(F.M.storeDir(fx.home)), false);
});

test('a store that was never set up stays silent at session start', (t) => {
  const fx = F.mkFixture(t, { store: false });
  const r = F.sessionStart(fx, fx.repo('repo-x'));
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.context, /rstaff memory:|## rstaff memory \(/);
});

test('AC12c: a store file that is not UTF-8, or holds a NUL, prints the unreadable line and exits 0', (t) => {
  for (const bytes of [Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]), Buffer.from('# rstaff memory\n\0\n')]) {
    const fx = F.mkFixture(t);
    fs.writeFileSync(F.M.storeFile(fx.home), bytes);
    const r = F.sessionStart(fx, fx.repo('repo-x'));
    assert.equal(r.status, 0, r.stderr);
    const lines = r.context.split('\n').filter((l) => l.includes('memory store unreadable'));
    assert.equal(lines.length, 1, r.context);
    assert.ok(lines[0].includes('`/rstaff:health`'));
  }
});

test('health reports a missing and an unreadable memory store', (t) => {
  const fx = F.mkFixture(t);
  const health = () => {
    const r = spawnSync(process.execPath, [path.join(F.CORE, 'scripts', 'health.js'), '--static', '--json'], {
      cwd: fx.home, encoding: 'utf8', env: F.env(fx),
    });
    return JSON.parse(r.stdout).results.find((x) => x.check === 'memory store');
  };
  assert.equal(health().status, 'PASS');
  setUp(fx);
  fs.writeFileSync(F.M.storeFile(fx.home), Buffer.from([0xff, 0xfe]));
  assert.match(health().note, /memory store unreadable/);
  fs.rmSync(F.M.storeDir(fx.home), { recursive: true });
  const missing = health();
  assert.equal(missing.status, 'WARN');
  assert.match(missing.note, /memory store missing/);
});

// The `memory store` row of health.js for the fixture's control repo.
function memoryRow(fx) {
  const r = spawnSync(process.execPath, [path.join(F.CORE, 'scripts', 'health.js'), '--static', '--json'], {
    cwd: fx.home, encoding: 'utf8', env: F.env(fx),
  });
  return JSON.parse(r.stdout).results.find((x) => x.check === 'memory store');
}

// A control repo that is a git checkout, as a real one is.
function gitFixture(t, opts) {
  const fx = F.mkFixture(t, opts);
  const g = spawnSync('git', ['init', '-q', fx.home], { encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  return fx;
}

const missingLines = (context) => context.split('\n').filter((l) => l.includes('memory store missing'));
const memoryLines = (context) => context.split('\n').filter((l) => /^rstaff memory:|^## rstaff memory \(/.test(l));

test('a store that held memories and is gone is never silent, journaled or not, until the loss is accepted', (t) => {
  // (a) copied in with 2 memories, never journaled, read once, then deleted.
  const copied = gitFixture(t);
  F.writeStore(copied.home, [F.entry('m-0001', 'preference', 'Lead with the conclusion.'), F.entry('m-0002', 'preference', 'Ask with options.')]);
  assert.deepEqual(F.journalIds(copied.home), []);
  assert.equal(F.sessionStart(copied, copied.repo('repo-x')).status, 0);
  fs.rmSync(F.M.storeDir(copied.home), { recursive: true });
  const lines = missingLines(F.sessionStart(copied, copied.repo('repo-x')).context);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /accept-loss/);
  assert.equal(memoryRow(copied).status, 'WARN');
  // (c) after the accept step, session start is silent again.
  const accept = F.cli(copied, ['accept-loss']);
  assert.equal(accept.status, 0, accept.stderr);
  assert.deepEqual(memoryLines(F.sessionStart(copied, copied.repo('repo-x')).context), []);
  assert.equal(memoryRow(copied).status, 'PASS');
  // (b) journaled, then rm -rf var takes the journal with it.
  const journaled = gitFixture(t);
  setUp(journaled);
  fs.rmSync(path.join(journaled.home, 'var'), { recursive: true });
  assert.equal(missingLines(F.sessionStart(journaled, journaled.repo('repo-x')).context).length, 1);
  assert.equal(memoryRow(journaled).status, 'WARN');
  // A store only health has read counts as read too.
  const checked = gitFixture(t);
  F.writeStore(checked.home, [F.entry('m-0001', 'preference', 'Lead with the conclusion.')]);
  assert.equal(memoryRow(checked).status, 'PASS');
  fs.rmSync(F.M.storeDir(checked.home), { recursive: true });
  assert.equal(missingLines(F.sessionStart(checked, checked.repo('repo-x')).context).length, 1);
});

test('a control repo whose store never held a memory stays silent and not set up', (t) => {
  for (const store of [false, true]) {
    // (d) no store, or an empty store folder that session start read, then deleted.
    const fx = gitFixture(t, { store });
    assert.deepEqual(memoryLines(F.sessionStart(fx, fx.repo('repo-x')).context), []);
    fs.rmSync(F.M.storeDir(fx.home), { recursive: true, force: true });
    assert.deepEqual(memoryLines(F.sessionStart(fx, fx.repo('repo-x')).context), []);
    const row = memoryRow(fx);
    assert.equal(row.status, 'PASS');
    assert.match(row.note, /not set up yet/);
  }
});

test('the header counts every memory in scope, not the ones that fit', (t) => {
  const fx = F.mkFixture(t);
  const prefs = Array.from({ length: 30 }, (_, i) => F.entry(`m-${(0x1000 + i).toString(16)}`, 'preference', F.statement(`p${i}`)));
  const repo = Array.from({ length: 8 }, (_, i) => F.entry(`m-${(0x2000 + i).toString(16)}`, 'recipe', F.statement(`x${i}`)));
  F.writeStore(fx.home, [...prefs, ...repo]);
  // Budgets from about 2 lines to about 18 lines of the 38.
  for (let budget = 400; budget <= 3000; budget += 13) {
    const section = F.M.renderSection(fx.home, fx.repo('repo-x'), { budget, env: {} });
    const lines = section.split('\n').filter(Boolean);
    const shown = lines.filter((l) => l.startsWith('- ')).length;
    assert.ok(shown > 0 && shown < 38, `budget ${budget}: shown ${shown}`);
    assert.equal(lines[0], '## rstaff memory (30 preferences, 8 recipes/principles for repo-x)');
    assert.equal(lines[lines.length - 1], `${38 - shown} more not shown — /prune`);
    assert.ok(F.codePoints(section) <= budget, `budget ${budget}: section is ${F.codePoints(section)} code points`);
  }
});

test('store files round-trip: serialize writes one statement per line, parse reads it back', () => {
  const entries = [F.entry('m-00aa', 'recipe', 'Run   the linter\nbefore tests.', { cite: ['abcd1234:7', 'ef560000:12'] })];
  const text = F.M.serialize(entries);
  assert.match(text, /^- statement: Run the linter before tests\.$/m);
  assert.deepEqual(F.M.parse(text), [{ ...entries[0], statement: 'Run the linter before tests.' }]);
  assert.equal(F.M.serialize(F.M.parse(text)), text);
});
