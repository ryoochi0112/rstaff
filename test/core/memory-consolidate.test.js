'use strict';
// Prune's model consolidation pass. The model's reply is data: every
// proposal it makes is checked against the entries it was shown before it is listed.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const F = require('./memory-fixture.js');

const jaccard = (a, b) => {
  const words = (s) => new Set(s.toLowerCase().replace(/[\p{P}\p{S}]/gu, ' ').split(/\s+/).filter(Boolean));
  const [A, B] = [words(a), words(b)];
  const both = [...A].filter((w) => B.has(w)).length;
  return both / (A.size + B.size - both);
};

// Four paraphrase groups no word-overlap rule can see, as [kind, source, statements, merged].
const GROUPS = [
  ['preference', 'repo-x', ['Lead every reply with the conclusion.', 'Put the answer first, then the details.', 'Start responses by stating the result up front.'],
    'Lead with the conclusion, then give the details.'],
  ['preference', 'repo-y', ['Ask before pushing any branch to the remote.', 'Never push without my explicit go.'],
    'Ask for an explicit go before pushing any branch.'],
  ['recipe', 'repo-x', ['Run make verify once on the committed head before review.', 'The full gate executes a single time against HEAD after committing, prior to reviewing.'],
    'Run make verify once on the committed head before review.'],
  ['principle', 'repo-y', ['Keep the backlog store out of git.', 'Never commit var/store files.', 'Ticket data stays local and untracked.'],
    'Keep var/store, the backlog store, local, untracked, and out of git.'],
];

// 30 entries: the 10 grouped ones plus 20 fillers with words of their own.
function store(t) {
  const fx = F.mkFixture(t);
  let n = 0;
  const groups = GROUPS.map(([kind, source, statements, merged]) => ({
    merged,
    entries: statements.map((s) => { n += 1; return F.entry(`m-${(0x5000 + n).toString(16)}`, kind, s, { source, confirmed: F.daysAgo(n), cite: [`cccc00${String(n).padStart(2, '0')}:${n}`] }); }),
  }));
  const kinds = ['preference', 'recipe', 'principle'];
  const fillers = Array.from({ length: 20 }, (_, i) => F.entry(`m-${(0x6000 + i).toString(16)}`, kinds[i % 3], F.statement(`f${i}`, 60), { source: i % 2 ? 'repo-y' : 'repo-x', confirmed: F.daysAgo(20 + i) }));
  for (const g of groups) {
    for (const [i, a] of g.entries.entries()) for (const b of g.entries.slice(i + 1)) assert.ok(jaccard(a.statement, b.statement) < 0.4, `${a.statement} / ${b.statement}`);
  }
  const all = [...groups.flatMap((g) => g.entries), ...fillers];
  assert.equal(all.length, 30);
  F.writeStore(fx.home, all);
  return { fx, groups, fillers, ids: (k) => groups[k].entries.map((e) => e.id) };
}

// Runs prune --propose with the fake model replying `reply` (an array, or raw text).
function propose(fx, reply, extra = {}) {
  const out = path.join(fx.root, 'reply.txt');
  fs.writeFileSync(out, typeof reply === 'string' ? reply : JSON.stringify(reply));
  const plan = path.join(fx.root, 'plan.json');
  const r = F.cli(fx, ['prune', '--propose', '--out', plan], { FAKE_MODEL_MODE: 'raw', FAKE_MODEL_OUT: out, ...extra });
  assert.equal(r.status, 0, r.stderr);
  return { stdout: r.stdout, plan, planText: fs.readFileSync(plan, 'utf8'), proposals: JSON.parse(fs.readFileSync(plan, 'utf8')).proposals };
}

const mergeOf = (ids, statement, reason = 'the same want in other words') => ({ type: 'merge', ids, statement, reason });
const sameSet = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());

test('AC1: four paraphrase groups become four merges with their statements; after yes, one entry each with every cite', (t) => {
  const { fx, groups, fillers } = store(t);
  const snap = F.snapshot(fx.home);
  const { stdout, plan, proposals } = propose(fx, groups.map((g) => mergeOf(g.entries.map((e) => e.id), g.merged)));
  const merges = proposals.filter((p) => p.type === 'merge');
  assert.equal(merges.length, 4, stdout);
  for (const g of groups) {
    const p = merges.find((m) => m.ids.includes(g.entries[0].id));
    sameSet(p.ids, g.entries.map((e) => e.id));
    assert.ok(p.reason.trim());
    assert.ok(stdout.includes(g.merged), `statement not printed: ${g.merged}`);
  }
  assert.deepEqual(F.snapshot(fx.home), snap);
  const apply = F.cli(fx, ['prune', '--apply', plan]);
  assert.equal(apply.status, 0, apply.stderr);
  const after = F.M.readStore(fx.home).entries;
  assert.equal(after.length, 24);
  for (const g of groups) {
    const left = after.filter((e) => g.entries.some((x) => x.id === e.id));
    assert.equal(left.length, 1);
    assert.equal(left[0].statement, g.merged);
    sameSet(left[0].cite, g.entries.flatMap((e) => e.cite));
  }
  for (const f of fillers) assert.deepEqual(after.find((e) => e.id === f.id), f);
  assert.doesNotMatch(stdout, /dropped/);
});

test('AC2: a bad proposal from the model is dropped before it is shown; good ones stay; the store is untouched', (t) => {
  const email = ['ops', 'example.com'].join('@');
  const secret = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
  const cases = [
    ['unknown id', (s) => [mergeOf([s.ids(1)[0], 'm-ffff'], 'Ask first.')], ['m-ffff']],
    ['one id in two groups', (s) => [mergeOf(s.ids(3).slice(0, 2), 'Twice merged one.'), mergeOf(s.ids(3).slice(1), 'Twice merged two.')], ['Twice merged']],
    ['mixed kinds', (s) => [mergeOf([s.ids(2)[0], s.fillers.find((f) => f.kind === 'principle' && f.source === 'repo-x').id], 'Mixed kinds merged.')], ['Mixed kinds merged']],
    ['mixed scopes', (s) => [mergeOf([s.ids(2)[0], s.fillers.find((f) => f.kind === 'recipe' && f.source === 'repo-y').id], 'Mixed scopes merged.')], ['Mixed scopes merged']],
    ['email', (s) => [mergeOf(s.ids(1), `Mail ${email} before pushing.`)], [email]],
    ['secret', (s) => [mergeOf(s.ids(1), `Push with key ${secret}.`)], [secret]],
    ['over 500 characters', (s) => [mergeOf(s.ids(1), `Overlong ${'word '.repeat(110)}end.`)], ['Overlong']],
    ['empty statement', (s) => [mergeOf(s.ids(1), '')], []],
    ['two-character statement', (s) => [mergeOf(s.ids(1), 'Ok')], []],
    ['empty reason', (s) => [mergeOf(s.ids(1), 'No reason given.', '')], ['No reason given']],
    ['merge of one id', (s) => [mergeOf([s.ids(1)[0]], 'Lone rewrite.')], ['Lone rewrite']],
    ['one id twice in a group', (s) => [mergeOf([s.ids(1)[0], s.ids(1)[0]], 'Self merged.')], ['Self merged']],
    ['re-scope of a non-preference', (s) => [{ type: 're-scope', ids: [s.ids(2)[0]], statement: 'Rescoped recipe.', reason: 'repo only' }], ['Rescoped recipe']],
  ];
  for (const [name, bad, absent] of cases) {
    const s = store(t);
    const snap = F.snapshot(s.fx.home);
    const good = mergeOf(s.ids(0), GROUPS[0][3]);
    const { stdout, planText, proposals } = propose(s.fx, [good, ...bad(s)]);
    const fromModel = proposals.filter((p) => p.statement !== undefined);
    assert.equal(fromModel.length, 1, `${name}: ${stdout}`);
    sameSet(fromModel[0].ids, s.ids(0));
    for (const text of absent) {
      assert.ok(!stdout.includes(text) && !planText.includes(text), `${name}: "${text}" reached the proposals`);
    }
    assert.match(stdout, /^consolidation: [1-9]\d* model proposals dropped by the checks$/m, name);
    if (['empty statement', 'two-character statement', 'empty reason'].includes(name)) {
      assert.ok(!proposals.some((p) => p.ids.includes(s.ids(1)[0])), `${name}: group 1 proposed`);
    }
    assert.deepEqual(F.snapshot(s.fx.home), snap, name);
  }
});

test('AC2: a reply that is not JSON falls back to word overlap with a skipped line', (t) => {
  const s = store(t);
  const snap = F.snapshot(s.fx.home);
  const { stdout, proposals } = propose(s.fx, 'I merged them all for you.');
  assert.match(stdout, /^consolidation skipped: \S/m);
  assert.ok(!stdout.includes('I merged them all'));
  assert.equal(proposals.filter((p) => p.statement !== undefined).length, 0);
  assert.deepEqual(F.snapshot(s.fx.home), snap);
});

test('AC5: a global preference naming a repo-only thing is re-scoped to that repo as a principle', (t) => {
  const fx = F.mkFixture(t);
  const pref = F.entry('m-7000', 'preference', 'Regenerate the widget fixtures with make widget-sync before editing them.', { source: 'repo-x' });
  const other = F.entry('m-7001', 'preference', 'Lead with the conclusion.', { source: 'repo-y' });
  F.writeStore(fx.home, [pref, other]);
  const [x, y] = [fx.repo('repo-x'), fx.repo('repo-y')];
  const rewritten = 'Run make widget-sync to regenerate the widget fixtures before editing them.';
  assert.ok(F.sessionStart(fx, y).context.includes(pref.statement));
  const { stdout, plan } = propose(fx, [{ type: 're-scope', ids: ['m-7000'], statement: rewritten, reason: 'names a make target only repo-x has' }]);
  assert.match(stdout, /^1\. re-scope m-7000 → repo:repo-x — names a make target only repo-x has$/m);
  assert.equal(F.cli(fx, ['prune', '--apply', plan]).status, 0);
  const after = F.M.readStore(fx.home).entries.find((e) => e.id === 'm-7000');
  assert.equal(after.kind, 'principle');
  assert.equal(after.scope, 'repo:repo-x');
  assert.ok(!F.sessionStart(fx, y).context.includes('widget'));
  assert.ok(F.sessionStart(fx, x).context.includes(rewritten));
});

test('AC6: the extraction and consolidation instructions ask for imperative statements addressed to the assistant', () => {
  for (const mode of ['extract', 'consolidate']) {
    assert.match(F.M.PROMPTS[mode], /imperative sentence addressed to the assistant/, mode);
    assert.doesNotMatch(F.M.PROMPTS[mode], /third-person/, mode);
  }
});

test('an empty store never calls the model', (t) => {
  const fx = F.mkFixture(t);
  F.writeStore(fx.home, []);
  const log = path.join(fx.root, 'model.log');
  const r = F.cli(fx, ['prune', '--propose', '--out', path.join(fx.root, 'plan.json')], { FAKE_MODEL_LOG: log });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(log), false);
});
