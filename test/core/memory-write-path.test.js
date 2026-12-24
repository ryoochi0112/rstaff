'use strict';
// The memory write path: which transcript turns count as the operator's, what the
// model may return, and the named duplicate rule with its certified judge.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const F = require('./memory-fixture.js');

const CERT_PAIRS = path.join(__dirname, 'fixtures', 'memory-cert-pairs.json');

test('only typed human turns are citable; pasted, quoted, and secret-bearing text never is', (t) => {
  const fx = F.mkFixture(t);
  const cwd = fx.repo('repo-x');
  const key = 'gh' + 'p_' + 'A1b2C3d4'.repeat(5);
  const records = [
    F.rec.human('plain human turn', cwd),
    F.rec.humanBlocks('human turn as text blocks', cwd),
    F.rec.toolResult('tool output', cwd),
    F.rec.compaction('summary of before', cwd),
    F.rec.meta('meta caveat', cwd),
    { ...F.rec.human('sidechain turn', cwd), isSidechain: true },
    F.rec.human('<command-name>/clear</command-name>', cwd),
    F.rec.human('<local-command-stdout>ok</local-command-stdout>', cwd),
    F.rec.human('<system-reminder>harness text</system-reminder>', cwd),
    F.rec.human('[Request interrupted by user]', cwd),
    F.rec.human(`my token is ${key}`, cwd),
    F.rec.human(`keep this\n${'```'}\nPASTED CODE\n${'```'}\nand <pasted_content id="1">PASTED BLOCK</pasted_content> mail me at ${['a.b', 'example.com'].join('@')}`, cwd),
  ];
  const tx = F.transcript(F.projectDir(fx.userHome, cwd), '1234abcd-0000-0000-0000-000000000000', records);
  const { turns } = F.M.readTranscript(tx.file);
  assert.deepEqual(turns.map((x) => x.cite), [0, 1, 11].map((i) => `1234abcd:${tx.line(i)}`));
  assert.equal(turns[2].text.includes('PASTED'), false);
  assert.equal(turns[2].text.includes('@'), false);
  assert.match(turns[2].text, /^keep this[\s\S]*\[email\]$/);
});

test('a model call that fails or hits its cap writes nothing and logs one line', (t) => {
  const fx = F.mkFixture(t);
  const cwd = fx.repo('repo-x');
  const tx = F.transcript(F.projectDir(fx.userHome, cwd), 'aaaa0000-1', [F.rec.human('no, always run the linter first', cwd)]);
  const r = F.cli(fx, ['reflect', '--transcript', tx.file, '--cwd', cwd], { FAKE_MODEL_MODE: 'fail' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(F.M.storeFile(fx.home)), false);
  assert.deepEqual(F.journalIds(fx.home), []);
  const log = fs.readFileSync(path.join(fx.home, 'var', 'sessions', 'memory.log'), 'utf8').trim().split('\n');
  assert.equal(log.length, 1);
  assert.match(log[0], /nothing written/);
});

test('a candidate is discarded when its cite is not a kept human turn or its statement carries an email or a secret', (t) => {
  const fx = F.mkFixture(t);
  const cwd = fx.repo('repo-x');
  const tx = F.transcript(F.projectDir(fx.userHome, cwd), 'cccc0000-9', [
    F.rec.human('ok, record these', cwd),
    F.rec.toolResult('tool output', cwd),
  ]);
  const human = `${tx.session8}:${tx.line(0)}`;
  const candidates = [
    { kind: 'preference', statement: 'Cited to a tool result.', cite: `${tx.session8}:${tx.line(1)}` },
    { kind: 'preference', statement: 'Cited to a line that does not exist.', cite: `${tx.session8}:99` },
    { kind: 'preference', statement: `Mail the digest to ${['ops', 'example.com'].join('@')}.`, cite: human },
    { kind: 'preference', statement: `Deploy with ${'gh' + 'p_' + 'Q1w2E3r4'.repeat(5)}.`, cite: human },
    { kind: 'preference', statement: 'Kept: cited to the human turn.', cite: `[${human}]` },
  ];
  const out = path.join(fx.root, 'candidates.json');
  fs.writeFileSync(out, JSON.stringify(candidates));
  const r = F.cli(fx, ['reflect', '--transcript', tx.file, '--cwd', cwd], { FAKE_MODEL_MODE: 'fixed', FAKE_MODEL_OUT: out });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(F.M.readStore(fx.home).entries.map((e) => [e.statement, e.cite]), [['Kept: cited to the human turn.', [human]]]);
});

// AC 8 fixture: three sources, and for each 2 exact duplicates, 2 paraphrases the
// operator labeled "same", and 2 novel statements.
function ac8(t) {
  const fx = F.mkFixture(t);
  const cwd = fx.repo('repo-x');
  F.writeStore(fx.home, [
    F.entry('m-0001', 'preference', 'Run make verify once on the committed head.'),
    F.entry('m-0002', 'preference', 'Lead every answer with the conclusion.'),
  ]);
  fs.writeFileSync(path.join(fx.userHome, '.claude', 'CLAUDE.md'),
    '# Global\n\n- Ask with options: present questions as lettered options.\n- Merge is always the operator\'s call.\n');
  const native = path.join(F.projectDir(fx.userHome, cwd), 'memory');
  fs.mkdirSync(native, { recursive: true });
  fs.writeFileSync(path.join(native, 'notes.md'),
    'Check main before fixing a mirror CI red.\nDelegated writers cannot run make verify; brief them to run node --test.\n');
  const exact = [
    'run make verify ONCE on the committed head', 'Lead every answer   with the conclusion!!',
    'Ask with options — present questions as lettered options', 'merge is always the operators call',
    'CHECK MAIN BEFORE FIXING A MIRROR CI RED.', 'Delegated writers cannot run make verify, brief them to run node --test',
  ];
  const paraphrases = [
    ['Verify a single time, against the head commit.', 'Run make verify once on the committed head.'],
    ['Put the conclusion first in each reply.', 'Lead every answer with the conclusion.'],
    ['Offer choices as a lettered list.', '- Ask with options: present questions as lettered options.'],
    ['Only the operator merges a pull request.', '- Merge is always the operator\'s call.'],
    ['Before repairing a red mirror CI, look at main first.', 'Check main before fixing a mirror CI red.'],
    ['Codex writers cannot use make verify, so tell them to use node --test.', 'Delegated writers cannot run make verify; brief them to run node --test.'],
  ];
  const novel = [
    'Name the branch after the ticket id.', 'Keep hook output under ten lines.', 'Print spend after every paid run.',
    'Prefer node built-ins over packages.', 'Report the head sha with every handback.', 'Close a ticket only with a receipt.',
  ];
  const candidates = [...exact, ...paraphrases.map(([p]) => p), ...novel].map((statement) => ({ kind: 'preference', statement, cite: '*' }));
  const out = path.join(fx.root, 'candidates.json');
  fs.writeFileSync(out, JSON.stringify(candidates));
  const pairs = JSON.parse(fs.readFileSync(CERT_PAIRS, 'utf8')).pairs;
  // This judge gets 19 of the 20 certification pairs right and knows the 6 paraphrases.
  const same = path.join(fx.root, 'judge-same.json');
  fs.writeFileSync(same, JSON.stringify([...pairs.filter((p) => p.same).slice(1).map((p) => [p.a, p.b]), ...paraphrases]));
  const tx = F.transcript(F.projectDir(fx.userHome, cwd), 'bbbb0000-8', [F.rec.human('ok, record these', cwd)]);
  const envx = { FAKE_MODEL_MODE: 'fixed', FAKE_MODEL_OUT: out, FAKE_JUDGE_SAME: same };
  const stored = () => F.M.readStore(fx.home).entries.map((e) => e.statement);
  return { fx, cwd, tx, envx, exact, paraphrases, novel, stored };
}

test('AC8: certified judge plus the exact rule refuse duplicates and paraphrases and keep novel statements', (t) => {
  const { fx, cwd, tx, envx, exact, paraphrases, novel, stored } = ac8(t);
  const cert = F.cli(fx, ['certify', CERT_PAIRS], envx);
  assert.equal(cert.status, 0, cert.stderr);
  assert.match(cert.stdout, /certified: 19\/20/);
  const r = F.cli(fx, ['reflect', '--transcript', tx.file, '--cwd', cwd], envx);
  assert.equal(r.status, 0, r.stderr);
  const after = stored();
  assert.equal(exact.filter((s) => after.includes(s)).length, 0, 'an exact duplicate was stored');
  assert.ok(paraphrases.filter(([p]) => !after.includes(p)).length >= 5, 'fewer than 5 of 6 paraphrases refused');
  assert.ok(novel.filter((s) => after.includes(s)).length >= 5, 'fewer than 5 of 6 novel statements stored');
});

test('the paraphrase judge stays off until certified, and off for another command', (t) => {
  const { fx, cwd, tx, envx, exact, paraphrases, stored } = ac8(t);
  // Uncertified: exact duplicates still refused, paraphrases get through.
  F.cli(fx, ['reflect', '--transcript', tx.file, '--cwd', cwd], envx);
  assert.equal(exact.filter((s) => stored().includes(s)).length, 0);
  assert.equal(paraphrases.filter(([p]) => stored().includes(p)).length, 6);
  // A failing certification (judge says "different" to everything: 10/20) keeps it off.
  const fail = F.cli(fx, ['certify', CERT_PAIRS], { ...envx, FAKE_JUDGE_SAME: '/dev/null' });
  assert.match(fail.stdout, /NOT certified: 10\/20/);
  assert.equal(F.M.judgeOn(fx.home, F.env(fx, envx)), false);
  // A certificate binds the judge command it was earned by.
  F.cli(fx, ['certify', CERT_PAIRS], envx);
  assert.equal(F.M.judgeOn(fx.home, F.env(fx, envx)), true);
  assert.equal(F.M.judgeOn(fx.home, F.env(fx, { ...envx, RSTAFF_MEMORY_MODEL_CMD: 'other-judge' })), false);
  // Draft labels are refused.
  const draft = path.join(fx.root, 'draft.json');
  fs.writeFileSync(draft, JSON.stringify({ ...JSON.parse(fs.readFileSync(CERT_PAIRS, 'utf8')), labeled_by: 'draft' }));
  assert.match(F.cli(fx, ['certify', draft], envx).stderr, /draft/);
});
