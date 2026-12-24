'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { test } = require('node:test');

const SCRIPT = path.resolve(__dirname, '../../plugins/rstaff-pm/scripts/spec-path.js');
const { specPath } = require(SCRIPT);

const TODAY = '2026-11-27';
const ticket = overrides => ({
  id: 'DEMO-7', title: 'export report as CSV', status: 'open', pri: 'P1', route: 'spec', deps: '-',
  source: 'interview', filed: TODAY, falsifier: 'the CSV opens in a sheet with one row per report line',
  'cheapest-test': 'export a 3-line report and count the rows', links: '-', context: '-', repo: 'demo',
  ...overrides,
});
const run = (stdin, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { input: stdin, encoding: 'utf8' });
const list = (...tickets) => JSON.stringify({ tickets, gaps: [] });

test('a fresh interviewed ticket takes the fast path up to 30 days old', () => {
  assert.deepEqual(specPath(ticket(), TODAY),
    { path: 'fast', line: 'Fast path: DEMO-7 — interviewed 2026-11-27, 0 days ago.' });
  assert.deepEqual(specPath(ticket({ filed: '2026-10-28' }), TODAY),
    { path: 'fast', line: 'Fast path: DEMO-7 — interviewed 2026-10-28, 30 days ago.' });
});

test('a ticket last touched 31 days ago gets the full interview', () => {
  assert.deepEqual(specPath(ticket({ filed: '2026-10-27' }), TODAY),
    { path: 'full', line: 'Full interview: DEMO-7 — last touched 2026-10-27, 31 days ago (over 30).' });
});

test('touched later than filed decides freshness and the line names both dates', () => {
  assert.equal(specPath(ticket({ filed: '2026-08-02', touched: '2026-11-20' }), TODAY).line,
    'Fast path: DEMO-7 — interviewed 2026-08-02, last touched 2026-11-20, 7 days ago.');
  assert.equal(specPath(ticket({ filed: '2026-11-20', touched: '2026-08-02' }), TODAY).line,
    'Fast path: DEMO-7 — interviewed 2026-11-20, 7 days ago.');
  assert.equal(specPath(ticket({ filed: '2026-11-20', touched: '2026-11-20' }), TODAY).line,
    'Fast path: DEMO-7 — interviewed 2026-11-20, 7 days ago.');
});

test('a ticket with only a valid touched date names it as last touched', () => {
  assert.deepEqual(specPath(ticket({ filed: '-', touched: '2026-11-20' }), TODAY),
    { path: 'fast', line: 'Fast path: DEMO-7 — last touched 2026-11-20, 7 days ago.' });
});

test('a date later than today counts as today, so days is never negative', () => {
  assert.deepEqual(specPath(ticket({ filed: '2026-12-05' }), TODAY),
    { path: 'fast', line: 'Fast path: DEMO-7 — interviewed 2026-11-27, 0 days ago.' });
  assert.deepEqual(specPath(ticket({ filed: '2026-08-02', touched: '2027-01-15' }), TODAY),
    { path: 'fast', line: 'Fast path: DEMO-7 — interviewed 2026-08-02, last touched 2026-11-27, 0 days ago.' });
  assert.deepEqual(specPath(ticket({ filed: '2026-12-05', touched: '2027-01-15' }), TODAY),
    { path: 'fast', line: 'Fast path: DEMO-7 — interviewed 2026-11-27, 0 days ago.' });
});

test('a closed ticket is refused before every other rule', () => {
  for (const status of ['done', 'wontfix']) {
    for (const overrides of [{}, { source: 'hand', falsifier: '-', filed: '-' }]) {
      assert.deepEqual(specPath(ticket({ status, ...overrides }), TODAY),
        { path: 'refused', line: `DEMO-7 is ${status}; reopen it before /spec.` });
    }
  }
  for (const status of ['in-progress', 'blocked']) assert.equal(specPath(ticket({ status }), TODAY).path, 'fast');
});

test('a ticket without a valid filed or touched date gets the full interview', () => {
  assert.deepEqual(specPath(ticket({ filed: '-', touched: '2026-13-01' }), TODAY),
    { path: 'full', line: 'Full interview: DEMO-7 — no valid filed or touched date.' });
});

test('a ticket that was not interviewed gets the full interview with the reason', () => {
  const cases = [
    [{ source: 'hand' }, 'Full interview: DEMO-7 — source is hand, not interview.'],
    [{ falsifier: '' }, 'Full interview: DEMO-7 — falsifier is empty.'],
    [{ falsifier: '-' }, 'Full interview: DEMO-7 — falsifier is empty.'],
    [{ 'cheapest-test': '  ' }, 'Full interview: DEMO-7 — cheapest-test is empty.'],
    [{ 'cheapest-test': '-' }, 'Full interview: DEMO-7 — cheapest-test is empty.'],
    [{ source: 'review', falsifier: '-', filed: '2020-01-01' }, 'Full interview: DEMO-7 — source is review, not interview.'],
  ];
  for (const [overrides, line] of cases) assert.deepEqual(specPath(ticket(overrides), TODAY), { path: 'full', line });
});

test('CLI prints the line for the exact ID from list --json on stdin', () => {
  const other = ticket({ id: 'DEMO-70', source: 'hand' });
  const result = run(list(other, ticket({ filed: '2026-10-28' })), 'DEMO-7', '--today', TODAY);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'Fast path: DEMO-7 — interviewed 2026-10-28, 30 days ago.\n');
  const full = run(list(ticket({ filed: '2026-10-27' })), 'DEMO-7', '--today', TODAY);
  assert.equal(full.stdout, 'Full interview: DEMO-7 — last touched 2026-10-27, 31 days ago (over 30).\n');
});

test('CLI defaults today to the UTC date', () => {
  const today = new Date().toISOString().slice(0, 10);
  const result = run(list(ticket({ filed: today })), 'DEMO-7');
  assert.equal(result.stdout, `Fast path: DEMO-7 — interviewed ${today}, 0 days ago.\n`);
});

test('CLI fails with no stdout when the ID is absent or the JSON is unreadable', () => {
  for (const [stdin, args] of [
    [list(ticket()), ['DEMO-999', '--today', TODAY]],
    ['', ['DEMO-7', '--today', TODAY]],
    ['not json', ['DEMO-7', '--today', TODAY]],
    [list(ticket()), ['DEMO-7', '--today', '27-11-2026']],
  ]) {
    const result = run(stdin, ...args);
    assert.equal(result.status, 1, `${args.join(' ')} with ${JSON.stringify(stdin)}`);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.length > 0);
  }
});

test('CLI refuses a closed ticket on stderr with no stdout and exit 1', () => {
  for (const status of ['done', 'wontfix']) {
    const result = run(list(ticket({ status })), 'DEMO-7', '--today', TODAY);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, `spec-path: DEMO-7 is ${status}; reopen it before /spec.\n`);
  }
});

test('CLI rejects bad arguments without waiting for stdin to close', async () => {
  for (const args of [[], ['--today', TODAY], ['DEMO-7', '--today', '27-11-2026']]) {
    const child = spawn(process.execPath, [SCRIPT, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), 2000);
    const [code, signal] = await new Promise(resolve => child.on('close', (...exit) => resolve(exit)));
    clearTimeout(timer);
    assert.equal(signal, null, `${args.join(' ')} waited for stdin`);
    assert.equal(code, 1);
    assert.equal(stdout, '');
    assert.match(stderr, /^spec-path: /);
  }
});
