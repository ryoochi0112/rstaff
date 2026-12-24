'use strict';
// Prune on demand: proposals with a type and a reason, nothing changed before
// "yes", one journaled write after it, and fewer entries left unshown.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const F = require('./memory-fixture.js');

const NOT_SHOWN = /^(\d+) more not shown — \/prune$/m;

// The AC 1 store plus 10 planted duplicate pairs in repo-x's scope, one stale
// entry, and one repo-scoped preference. Each twin swaps 4 of its base's words, so
// a pair's word overlap sits just above the 0.7 merge line.
function ac10(t) {
  const fx = F.mkFixture(t);
  const pairs = [];
  const planted = [];
  for (let k = 0; k < 10; k += 1) {
    const kind = k < 5 ? 'preference' : 'recipe';
    const base = F.statement(`d${k}`);
    const swap = new Set([`d${k}w4`, `d${k}w5`, `d${k}w6`, `d${k}w7`]);
    const twin = base.split(' ').map((w) => (swap.has(w) ? `${w}x` : w)).join(' ');
    const a = F.entry(`m-${(0x3000 + 2 * k).toString(16)}`, kind, base, { confirmed: F.daysAgo(10 + k) });
    const b = F.entry(`m-${(0x3001 + 2 * k).toString(16)}`, kind, twin, { confirmed: F.daysAgo(40 + k), cite: [`dddd000${k}:9`] });
    planted.push(a, b);
    pairs.push([a.id, b.id]);
  }
  const stale = F.entry('m-4000', 'recipe', 'Rebuild the legacy bundle by hand before each release.', { source: 'repo-y', confirmed: F.daysAgo(400) });
  const scoped = F.entry('m-4001', 'preference', 'Answer in the language of the latest message.', { scope: 'repo:repo-y', source: 'repo-y' });
  F.writeStore(fx.home, [...F.ac1Entries(), ...planted, stale, scoped]);
  return { fx, pairs, x: fx.repo('repo-x') };
}

const notShown = (fx, x) => Number((F.sessionStart(fx, x).context.match(NOT_SHOWN) || [])[1]);

test('AC10: prune proposes typed, reasoned changes covering the planted pairs, changes nothing before yes, then one journaled write', (t) => {
  const { fx, pairs, x } = ac10(t);
  const beforeCount = notShown(fx, x);
  assert.ok(beforeCount > 0);
  const snap = F.snapshot(fx.home);
  const ids = F.journalIds(fx.home);
  const plan = path.join(fx.root, 'plan.json');
  const propose = F.cli(fx, ['prune', '--propose', '--out', plan]);
  assert.equal(propose.status, 0, propose.stderr);
  const { proposals } = JSON.parse(fs.readFileSync(plan, 'utf8'));
  assert.ok(proposals.length > 0);
  for (const p of proposals) {
    assert.ok(['merge', 'retire', 're-scope'].includes(p.type), JSON.stringify(p));
    assert.ok(typeof p.reason === 'string' && p.reason.trim() && !p.reason.includes('\n'), JSON.stringify(p));
  }
  assert.deepEqual(new Set(proposals.map((p) => p.type)), new Set(['merge', 'retire', 're-scope']));
  const merged = pairs.filter(([a, b]) => proposals.some((p) => p.type === 'merge' && p.ids.includes(a) && p.ids.includes(b)));
  assert.ok(merged.length >= 9, `${merged.length} of 10 planted pairs proposed`);
  // Before the answer: the store is untouched and the journal has no new id.
  assert.deepEqual(F.snapshot(fx.home), snap);
  assert.deepEqual(F.journalIds(fx.home), ids);
  // "yes": apply.
  const apply = F.cli(fx, ['prune', '--apply', plan]);
  assert.equal(apply.status, 0, apply.stderr);
  assert.equal(F.journalIds(fx.home).length, ids.length + 1);
  assert.ok(notShown(fx, x) < beforeCount, `not shown ${notShown(fx, x)} vs ${beforeCount}`);
});

test('a merge keeps the newest entry with every cite, and an apply refuses a store changed since propose', (t) => {
  const { fx, pairs } = ac10(t);
  const plan = path.join(fx.root, 'plan.json');
  F.cli(fx, ['prune', '--propose', '--out', plan]);
  F.cli(fx, ['prune', '--apply', plan]);
  const [keep, gone] = pairs[0];
  const entries = F.M.readStore(fx.home).entries;
  assert.equal(entries.some((e) => e.id === gone), false);
  assert.deepEqual(entries.find((e) => e.id === keep).cite, ['abcd0000:1', 'dddd0000:9']);
  assert.equal(entries.find((e) => e.id === 'm-4001').scope, 'global');
  assert.equal(entries.some((e) => e.id === 'm-4000'), false);
  // A plan made before a later write is refused.
  F.cli(fx, ['prune', '--propose', '--out', plan]);
  fs.appendFileSync(F.M.storeFile(fx.home), '\n');
  const stale = F.cli(fx, ['prune', '--apply', plan]);
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /changed since prune --propose/);
});

test('AC9 (prune): one write, one journal id, readable store, and undo restores it byte for byte', (t) => {
  const { fx } = ac10(t);
  const plan = path.join(fx.root, 'plan.json');
  F.cli(fx, ['prune', '--propose', '--out', plan]);
  const snap = F.snapshot(fx.home);
  const before = F.journalIds(fx.home);
  assert.equal(F.cli(fx, ['prune', '--apply', plan]).status, 0);
  const fresh = F.journalIds(fx.home).filter((id) => !before.includes(id));
  assert.equal(fresh.length, 1);
  F.assertReadable(fx.home);
  const u = F.cli(fx, ['undo', fresh[0]]);
  assert.equal(u.status, 0, u.stderr);
  assert.deepEqual(F.snapshot(fx.home), snap);
});

// Consolidation fallback: when the consolidation pass cannot run, prune still proposes the
// word-overlap changes, exits 0, and says why the pass was skipped.
for (const [name, extra, why] of [
  ['the model fails', { FAKE_MODEL_MODE: 'raw', FAKE_MODEL_EXIT: '1', reply: '' }, /exited 1/],
  ['the model hits its cap', { FAKE_MODEL_MODE: 'raw', FAKE_MODEL_EXIT: '1', reply: '{"subtype":"error_max_budget_usd"}' }, /hit its \$0\.5 budget/],
  ['the store is too large for one call', { RSTAFF_MEMORY_PRUNE_MAX_CHARS: '100' }, /too large/],
]) {
  test(`consolidation AC3: ${name} → word-overlap proposals, exit 0, and a consolidation skipped line`, (t) => {
    const { fx, pairs } = ac10(t);
    const { reply, ...env } = extra;
    const out = path.join(fx.root, 'reply.txt');
    const log = path.join(fx.root, 'model.log');
    if (reply !== undefined) fs.writeFileSync(out, reply);
    const plan = path.join(fx.root, 'plan.json');
    const r = F.cli(fx, ['prune', '--propose', '--out', plan], { FAKE_MODEL_OUT: out, FAKE_MODEL_LOG: log, ...env });
    assert.equal(r.status, 0, r.stderr);
    const line = r.stdout.split('\n').find((l) => l.startsWith('consolidation skipped: '));
    assert.ok(line, r.stdout);
    assert.match(line, why);
    const { proposals } = JSON.parse(fs.readFileSync(plan, 'utf8'));
    const merged = pairs.filter(([a, b]) => proposals.some((p) => p.type === 'merge' && p.ids.includes(a) && p.ids.includes(b)));
    assert.ok(merged.length >= 9, `${merged.length} of 10 planted pairs proposed`);
    if (env.RSTAFF_MEMORY_PRUNE_MAX_CHARS) assert.equal(fs.existsSync(log), false, 'the model was called for an over-size store');
  });
}

test('consolidation: an id is in at most one proposal; the model never sees a retired entry', (t) => {
  const { fx, pairs } = ac10(t);
  const partner = F.M.readStore(fx.home).entries.find((e) => e.kind === 'recipe' && e.scope === 'repo:repo-y' && e.id !== 'm-4000');
  const out = path.join(fx.root, 'reply.txt');
  fs.writeFileSync(out, JSON.stringify([
    { type: 'merge', ids: pairs[0], statement: 'Model-merged statement.', reason: 'same want' },
    { type: 'merge', ids: ['m-4000', partner.id], statement: 'Merged with a retired entry.', reason: 'same want' },
  ]));
  const plan = path.join(fx.root, 'plan.json');
  const r = F.cli(fx, ['prune', '--propose', '--out', plan], { FAKE_MODEL_MODE: 'raw', FAKE_MODEL_OUT: out });
  assert.equal(r.status, 0, r.stderr);
  const { proposals } = JSON.parse(fs.readFileSync(plan, 'utf8'));
  const ids = proposals.flatMap((p) => p.ids);
  assert.equal(ids.length, new Set(ids).size, r.stdout);
  assert.equal(proposals.find((p) => p.ids.includes(pairs[0][0])).statement, 'Model-merged statement.');
  assert.ok(!r.stdout.includes('Merged with a retired entry'));
});
