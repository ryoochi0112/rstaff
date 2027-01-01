'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SOURCE = path.join(__dirname, '../../plugins/rstaff-ds/skills/model-experiment/references/experiments.py');

// A project that has copied the script in. All numbers are made up.
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'experiments '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'experiments');
  fs.mkdirSync(dir);
  fs.copyFileSync(SOURCE, path.join(dir, 'experiments.py'));
  const run = (...args) => {
    const r = spawnSync('python3', ['-B', path.join(dir, 'experiments.py'), ...args], { cwd: root, encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const file = (name) => path.join(dir, name);
  const read = (name) => fs.readFileSync(file(name), 'utf8');
  const write = (name, text) => fs.writeFileSync(file(name), text);
  return { dir, run, read, write, file };
}

const FACTS = {
  name: 'Holiday feature', date: '2027-01-05', decision: 'keep', data: 'folds v1', tries: '1',
  score: '0.70', against: '0.68', gain: '+0.02', check: 'main | passed | +0.02, needed +0.01',
  run: 'train.py at commit abc1234', predictions: 'private notebook "holiday" v1, out_of_fold.csv',
};
const RULE = 'The gain is above 0.01 on every shuffle.';

function note(changes = {}, { rule = RULE, learned = 'Holidays matter.' } = {}) {
  const facts = { ...FACTS, ...changes };
  const lines = Object.entries(facts).filter(([, v]) => v !== null)
    .flatMap(([k, v]) => [].concat(v).map((one) => `${k}: ${one}`));
  return `---\n${lines.join('\n')}\n---\n# Title\n\n## The idea\n\nAn idea.\n\n## The rule, written before the run\n\n${rule}\n\n`
    + `## What we learned\n\n${learned}\n\n## Details\n\n- None.\n`;
}

// Write the note as running, start it, then put the finished facts in.
function finished(p, name, changes = {}, sections = {}) {
  p.write(name, note({ ...changes, decision: 'running' }, sections));
  const started = p.run('start', name.match(/^\d+/)[0]);
  assert.equal(started.code, 0, started.out);
  const rule = p.read(name).match(/^rule: (\w+)$/m)[1];
  p.write(name, note({ ...changes, rule }, sections));
}

function overview(p, { checks = 'main', better = 'higher' } = {}) {
  p.write('README.md', `# Where we are\n\nBy hand.\n\n## Answer\n\nIt helped.\n\n## All\n\n<!-- checks: ${checks} -->\n<!-- better: ${better} -->\n\n`
    + '<!-- made by experiments.py -->\n<!-- end -->\n\nAlso by hand.\n');
}

function refuses(p, pattern) {
  const before = p.read('README.md');
  for (const command of ['build', 'check']) {
    const r = p.run(command);
    assert.equal(r.code, 1, `${command}: ${r.out}`);
    assert.match(r.out, pattern);
    assert.doesNotMatch(r.out, /Traceback/);
  }
  assert.equal(p.read('README.md'), before, 'a refusal writes nothing');
}

test('new makes numbered notes and an overview, and a fresh project passes', (t) => {
  const p = project(t);
  assert.equal(p.run('new', 'Simple baseline').code, 0);
  assert.equal(p.run('new', 'Holiday feature').code, 0);
  assert.match(p.read('01-simple-baseline.md'), /^decision: running$/m);
  assert.match(p.read('02-holiday-feature.md'), /^name: Holiday feature$/m);
  assert.equal(p.run('build').code, 0);
  const r = p.run('check');
  assert.equal(r.code, 0, r.out);
  assert.match(p.read('README.md'), /\[Holiday feature\]\(02-holiday-feature\.md\).*running/);
});

test('new keeps a name in another language, and refuses an empty one', (t) => {
  const p = project(t);
  assert.equal(p.run('new', '枠は大事?').code, 0);
  assert.match(p.read('01-枠は大事.md'), /^name: 枠は大事\?$/m);
  assert.equal(p.run('new', '???').code, 0);
  assert.match(p.read('02-experiment.md'), /^name: \?\?\?$/m);
  assert.equal(p.run('new', '  ').code, 1);
});

test('start records the rule, refuses an empty one, and cannot be repeated on a changed rule', (t) => {
  const p = project(t);
  p.run('new', 'An idea');
  let r = p.run('start', '1');
  assert.equal(r.code, 1);
  assert.match(r.out, /pass rule/);
  p.write('01-an-idea.md', note({ decision: 'running' }));
  assert.equal(p.run('start', '1').code, 0);
  assert.match(p.read('01-an-idea.md'), /^rule: [0-9a-f]{8}$/m);
  assert.equal(p.run('start', '01').code, 0, 'the same rule again is harmless');
  p.write('01-an-idea.md', p.read('01-an-idea.md').replace('above 0.01', 'above 0.001'));
  r = p.run('start', '1');
  assert.equal(r.code, 1);
  assert.match(r.out, /changed/);
  assert.equal(p.run('start', '7').code, 1);
});

test('start refuses a note that is already finished', (t) => {
  const p = project(t);
  p.write('01-a.md', note());
  const r = p.run('start', '1');
  assert.equal(r.code, 1);
  assert.match(r.out, /running/);
});

test('build fills the tables, newest first, and leaves the rest alone', (t) => {
  const p = project(t);
  overview(p, { checks: 'home, later' });
  p.write('01-base.md', note({ name: 'Baseline', decision: 'baseline', against: null, gain: null, check: null, score: '0.68' }));
  finished(p, '02-a.md', { check: ['home | passed | +0.02', 'later | passed', 'kaggle | failed | same'], tries: '7' });
  finished(p, '03-b.md', { name: 'Broken test', decision: 'invalid', score: null, against: null, gain: null, check: null, data: 'folds v2' });
  let r = p.run('check');
  assert.equal(r.code, 1);
  assert.match(r.out, /out of date/);
  r = p.run('build');
  assert.equal(r.code, 0, r.out);
  assert.equal(p.run('check').code, 0);
  const text = p.read('README.md');
  assert.match(text, /^# Where we are\n\nBy hand\./);
  assert.match(text, /Also by hand\.\n$/);
  assert.ok(text.indexOf('03-b.md') < text.indexOf('02-a.md') && text.indexOf('02-a.md') < text.indexOf('01-base.md'));
  assert.match(text, /home ✅, later ✅, kaggle ❌/);
  assert.match(text, /invalid test/);
  assert.match(text, /\| folds v1 \| 2 \| 8 \|/);
  assert.match(text, /\| folds v2 \| 1 \| 1 \|/);
});

test('an overview that was edited or lags behind fails the check', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md');
  assert.equal(p.run('build').code, 0);
  p.write('README.md', p.read('README.md').replace('+0.02', '+0.20'));
  const r = p.run('check');
  assert.equal(r.code, 1);
  assert.match(r.out, /out of date/);
});

for (const fact of ['data', 'tries', 'run', 'predictions']) {
  test(`a finished note without ${fact} is refused`, (t) => {
    const p = project(t);
    overview(p);
    finished(p, '01-a.md', { decision: 'drop', [fact]: null });
    p.write('01-a.md', p.read('01-a.md').replace('decision: running', 'decision: drop'));
    refuses(p, new RegExp(`01-a\\.md: .*${fact}`));
  });
}

test('a finished note without a lesson is refused, also when only the hint is there', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md', {}, { learned: '<!-- One or two sentences. -->' });
  refuses(p, /What we learned/);
});

test('predictions: none needs a reason', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md', { predictions: 'none' });
  refuses(p, /reason/);
  finished(p, '01-a.md', { predictions: 'none: the run stopped early' });
  assert.equal(p.run('build').code, 0);
});

test('keep needs every required check to pass', (t) => {
  const p = project(t);
  overview(p, { checks: 'home, later' });
  finished(p, '01-a.md', { check: 'home | passed' });
  refuses(p, /later/);
  finished(p, '01-a.md', { check: ['home | passed', 'later | failed | -0.01'] });
  refuses(p, /later/);
  finished(p, '01-a.md', { check: ['home | passed', 'later | failed | -0.01'], decision: 'drop' });
  assert.equal(p.run('build').code, 0);
});

test('keep needs the scores, and a baseline needs its score', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md', { gain: null });
  refuses(p, /gain/);
  p.write('01-a.md', note({ decision: 'baseline', score: null, against: null, gain: null }));
  refuses(p, /score/);
});

test('drop keeps the evidence that the idea failed', (t) => {
  const p = project(t);
  overview(p);
  for (const fact of ['score', 'against', 'gain', 'check']) {
    const gone = fact === 'check' ? { check: null } : { score: null, against: null, gain: null };
    finished(p, '01-a.md', { decision: 'drop', ...gone });
    refuses(p, new RegExp(`needs ${fact}`));
  }
  finished(p, '01-a.md', { decision: 'unclear', score: null, against: null, gain: null, check: null });
  assert.equal(p.run('build').code, 0);
});

test('a finished note needs an answer at the top of the overview', (t) => {
  const p = project(t);
  p.run('new', 'An idea');
  assert.equal(p.run('build').code, 0);
  assert.equal(p.run('check').code, 0, 'nothing has finished yet');
  finished(p, '01-an-idea.md');
  const built = p.run('build');
  assert.equal(built.code, 0, 'build still fills the tables');
  assert.match(built.out, /Answer/);
  const r = p.run('check');
  assert.equal(r.code, 1);
  assert.match(r.out, /Answer/);
  p.write('README.md', p.read('README.md').replace('## Answer\n', '## Answer\n\nThe idea helped.\n'));
  assert.equal(p.run('check').code, 0);
});

test('a rule that changed after the start is refused, also below a ## line in a code block', (t) => {
  const p = project(t);
  overview(p);
  const rule = 'Run this:\n\n```\n## settings\nlimit 0.01\n```';
  finished(p, '01-a.md', {}, { rule });
  assert.equal(p.run('build').code, 0);
  p.write('01-a.md', p.read('01-a.md').replace('limit 0.01', 'limit 0.001'));
  refuses(p, /rule changed/);
});

test('a finished note that was never started is refused', (t) => {
  const p = project(t);
  overview(p);
  p.write('01-a.md', note());
  refuses(p, /never started/);
});

const BAD_FACTS = [
  ['an unknown fact', { scroe: '1' }, /scroe/],
  ['an unknown decision', { decision: 'kept' }, /decision/],
  ['a date that does not exist', { date: '2027-02-30' }, /date/],
  ['tries that is not a whole number above zero', { tries: '0' }, /tries/],
  ['a negative number of tries', { tries: '-2' }, /tries/],
  ['a missing date', { date: null }, /needs date/],
  ['a missing name', { name: null }, /needs name/],
  ['a missing decision', { decision: null }, /needs decision/],
  ['a score that is far too large', { score: '1e1000000' }, /score/],
  ['a gain whose sign contradicts coarse scores', { score: '1', gain: '-0.1' }, /gain/],
  ['a score that is not a number', { score: 'nan' }, /score/],
  ['a gain that does not match', { gain: '+0.04' }, /gain/],
  ['a gain with the wrong sign', { gain: '-0.02' }, /gain/],
  ['a gain with nothing to compare', { against: null, decision: 'unclear' }, /a gain needs/],
  ['a check without a result', { check: 'main', decision: 'drop' }, /write a check as/],
  ['a check that is written twice', { check: ['main | failed', 'main | passed'] }, /twice/],
];
for (const [what, changes, message] of BAD_FACTS) {
  test(`${what} is refused`, (t) => {
    const p = project(t);
    overview(p);
    finished(p, '01-a.md');
    const rule = p.read('01-a.md').match(/^rule: .*$/m)[0].slice(6);
    p.write('01-a.md', note({ ...changes, rule }));
    refuses(p, message);
  });
}

test('a fact that is written twice is refused', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md');
  p.write('01-a.md', p.read('01-a.md').replace('decision: keep', 'decision: drop\ndecision: keep'));
  refuses(p, /decision.*twice/);
});

test('when lower is better, a gain is the drop, within rounding', (t) => {
  const p = project(t);
  overview(p, { better: 'lower' });
  finished(p, '01-a.md', { score: '2.2094', against: '2.2210', gain: '+0.012' });
  let r = p.run('build');
  assert.equal(r.code, 0, r.out);
  finished(p, '01-a.md', { score: '0.68', against: '0.70', gain: '+0.028' });
  r = p.run('build');
  assert.equal(r.code, 0, `a gain may be written more finely than the scores: ${r.out}`);
});

test('a gap, a repeat or a bad file name in the numbers is refused', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md');
  finished(p, '03-c.md');
  refuses(p, /02/);
  finished(p, '02-b.md');
  p.write('02-again.md', p.read('02-b.md'));
  refuses(p, /02/);
  fs.rmSync(p.file('02-again.md'));
  p.write('4-d.md', note());
  refuses(p, /4-d\.md: name it like/);
});

test('every problem is listed, and nothing is written', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md');
  p.write('02-b.md', 'no facts here\n');
  finished(p, '03-c.md', { tries: 'many' });
  refuses(p, /02-b\.md[\s\S]*03-c\.md/);
});

test('an overview without its settings or marks is refused', (t) => {
  const p = project(t);
  for (const [cut, message] of [[/<!-- checks.*\n/, /checks/], [/<!-- better.*\n/, /better/], ['<!-- end -->', /end/]]) {
    overview(p);
    finished(p, '01-a.md');
    p.write('README.md', p.read('README.md').replace(cut, ''));
    refuses(p, message);
  }
  overview(p, { checks: ' ' });
  refuses(p, /checks/);
});

test('names with table signs, Windows line endings and more than 99 notes work', (t) => {
  const p = project(t);
  overview(p);
  for (let i = 1; i <= 100; i++) {
    p.write(`${String(i).padStart(2, '0')}-n.md`, note({ name: `Idea ${i}`, decision: 'running' }));
  }
  finished(p, '100-n.md', { name: 'a | b [c]' });
  p.write('100-n.md', p.read('100-n.md').replace(/\n/g, '\r\n'));
  let r = p.run('build');
  assert.equal(r.code, 0, r.out);
  assert.match(p.read('README.md'), /\| 100 \| \[a \\\| b \\\[c\\\]\]\(100-n\.md\)[^\n]*\n\| 99 \|/);
  p.write('README.md', p.read('README.md').replace(/\n/g, '\r\n'));
  r = p.run('check');
  assert.equal(r.code, 0, r.out);
});

test('wrong usage exits 2', (t) => {
  assert.equal(project(t).run('publish').code, 2);
});

test('the script stays one offline file that runs on Python 3.9', () => {
  const text = fs.readFileSync(SOURCE, 'utf8');
  const imports = [...text.matchAll(/^[ \t]*(?:import|from)[ \t]+\w.*$/gm)].map((m) => m[0]).sort();
  assert.deepEqual(imports, ['from datetime import date', 'from decimal import Decimal, InvalidOperation',
    'from pathlib import Path', 'import argparse', 'import hashlib', 'import re', 'import sys']);
  assert.doesNotMatch(text, /__import__|importlib/);
});

test('check and a failed build change no file, and new keeps a hand-written overview', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md');
  const before = p.read('README.md');
  assert.equal(p.run('check').code, 1);
  assert.equal(p.read('README.md'), before);
  assert.equal(p.run('new', 'Another').code, 0);
  assert.equal(p.read('README.md'), before);
});

test('each decision has its own full row', (t) => {
  const p = project(t);
  overview(p);
  const rows = { keep: '✅ kept', drop: '❌ dropped', unclear: '❔ unclear', invalid: '🚧 invalid test' };
  Object.keys(rows).forEach((decision, i) => finished(p, `0${i + 1}-n.md`, { decision, data: 'a | b' }));
  p.write('05-n.md', note({ decision: 'baseline', against: null, gain: null, check: null }));
  p.write('06-n.md', note({ decision: 'running', data: null, tries: null, score: null, against: null, gain: null, check: null }));
  assert.equal(p.run('build').code, 0);
  const text = p.read('README.md');
  Object.values(rows).forEach((shown, i) => assert.ok(text.includes(
    `| 0${i + 1} | [Holiday feature](0${i + 1}-n.md) | a \\| b | 0.70 | +0.02 | main ✅ | 1 | ${shown} |\n`), shown));
  assert.ok(text.includes('| 05 | [Holiday feature](05-n.md) | folds v1 | 0.70 |  |  | 1 | 🏁 baseline |\n'));
  assert.ok(text.includes('| 06 | [Holiday feature](06-n.md) |  |  |  |  |  | ⏳ running |\n'));
});

for (const decision of ['unclear', 'invalid']) {
  test(`${decision} also needs its facts and a start, and may have scored nothing`, (t) => {
    const p = project(t);
    overview(p);
    p.write('01-a.md', note({ decision }));
    refuses(p, /never started/);
    finished(p, '01-a.md', { decision, run: null });
    refuses(p, /needs run/);
    const nothing = { score: null, against: null, gain: null, check: null, tries: '0', predictions: 'none: stopped early' };
    finished(p, '01-a.md', { decision, ...nothing });
    assert.equal(p.run('build').code, 0);
    finished(p, '01-a.md', { decision, tries: '0' });
    refuses(p, /tries/);
  });
}

test('None without a reason, in any case, is refused', (t) => {
  const p = project(t);
  overview(p);
  for (const predictions of ['None', 'NONE:', 'none:  ']) {
    finished(p, '01-a.md', { predictions });
    refuses(p, /reason/);
  }
  finished(p, '01-a.md', { predictions: 'None: stopped early' });
  assert.equal(p.run('build').code, 0);
});

test('a rule edited before the run is caught too', (t) => {
  const p = project(t);
  overview(p);
  p.write('01-a.md', note({ decision: 'running' }));
  p.run('start', '1');
  p.write('01-a.md', p.read('01-a.md').replace('above 0.01', 'above 0.001'));
  refuses(p, /rule changed/);
});

for (const [what, rule] of [
  ['inline code with three backticks', '```gain >= 0.01``` on home'],
  ['a tilde block', '~~~\n## a\n```\nlimit 0.01\n~~~'],
  ['a longer fence around a shorter one', '````\n```\n## a\n```\nlimit 0.01\n````'],
  ['a comment in a code block', '```\n<!-- limit 0.01 -->\n```'],
  ['a smaller heading', '### Limits\n\nlimit 0.01'],
]) {
  test(`a rule with ${what} can finish, and an edit is caught`, (t) => {
    const p = project(t);
    overview(p);
    finished(p, '01-a.md', {}, { rule });
    const r = p.run('build');
    assert.equal(r.code, 0, r.out);
    p.write('01-a.md', p.read('01-a.md').replace(/(limit|>=) 0\.01/, '$1 0.001'));
    refuses(p, /rule changed/);
  });
}

test('start refuses a rule that hides the headings below it, and a rule fact written by hand', (t) => {
  const p = project(t);
  for (const rule of ['```\nlimit 0.01', 'Above 0.01 <!-- open']) {
    p.write('01-a.md', note({ decision: 'running' }, { rule }));
    const r = p.run('start', '1');
    assert.equal(r.code, 1);
    assert.match(r.out, /What we learned/);
  }
  p.write('01-a.md', note({ decision: 'running', rule: 'written by start' }));
  const r = p.run('start', '1');
  assert.equal(r.code, 1);
  assert.match(r.out, /leave rule empty/);
});

test('an answer needs its heading, and spaces around it do not matter', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md');
  p.run('build');
  const good = p.read('README.md');
  assert.equal(p.run('check').code, 0);
  for (const changed of [good.replace('## Answer\n\nIt helped.', '## Answer '), good.replace('## Answer\n', '')]) {
    p.write('README.md', changed);
    const r = p.run('check');
    assert.equal(r.code, 1);
    assert.match(r.out, /Answer/);
  }
});

test('a name with a mark in it cannot break the overview', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md', { name: 'a <!-- end --> b' });
  assert.equal(p.run('build').code, 0);
  const r = p.run('check');
  assert.equal(r.code, 0, r.out);
});

test('settings and marks may appear only once', (t) => {
  const p = project(t);
  for (const twice of ['<!-- checks: other -->', '<!-- better: lower -->', '<!-- end -->', '<!-- made by experiments.py -->']) {
    overview(p);
    finished(p, '01-a.md');
    p.write('README.md', `${p.read('README.md')}${twice}\n`);
    refuses(p, /README\.md: /);
  }
});

test('files that are not good notes get one clear message, and new does not count from them', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md');
  for (const [name, message] of [['2027-01-05-review.md', /02 to 2026/], ['２-a.md', /name it like/], ['²-a.md', /name it like/], ['02-a|b.md', /name it like/]]) {
    p.write(name, note());
    refuses(p, message);
    const r = p.run('check');
    assert.ok(r.out.split('\n').length < 8, r.out);
    assert.equal(p.run('new', 'Next').code, 1);
    fs.rmSync(p.file(name));
  }
  fs.renameSync(p.file('01-a.md'), p.file('02-a.md'));
  refuses(p, /number 01/);
});

test('unreadable notes are listed, a byte order mark is fine, and a repeated number cannot start', (t) => {
  const p = project(t);
  overview(p);
  finished(p, '01-a.md');
  p.write('01-a.md', `\uFEFF${p.read('01-a.md')}`);
  assert.equal(p.run('build').code, 0);
  p.write('02-b.md', Buffer.from([0x2d, 0xff, 0xfe]));
  fs.mkdirSync(p.file('03-c.md'));
  refuses(p, /02-b\.md: not a UTF-8[\s\S]*03-c\.md: /);
  p.write('02-c.md', note());
  const r = p.run('start', '2');
  assert.equal(r.code, 1);
  assert.match(r.out, /2 notes/);
});

test('a terminal that cannot show the name still gets one note and no crash', (t) => {
  const p = project(t);
  const r = spawnSync('python3', ['-B', p.file('experiments.py'), 'new', 'ラグ'],
    { encoding: 'latin1', env: { ...process.env, PYTHONIOENCODING: 'latin-1' } });
  assert.equal(r.status, 0, r.stderr);
});
