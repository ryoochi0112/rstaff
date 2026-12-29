'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CORE = process.env.RSTAFF_CORE_ROOT || path.join(__dirname, '..', '..', 'plugins', 'rstaff');
const CLI = path.join(CORE, 'scripts', 'notes.js');
const NOTE = 'title: More examples\ntried: 8 examples, not 3\nhappened: 9 of 12, same as before\nlearned: the count is not the problem\nnext: rewrite the label definitions\n';

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}

// A control repo that ignores var/, beside a product repo.
function world(t, { ignore = 'var/\n', marker = '{"rstaff":"control-repo"}' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-notes-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'control');
  const repo = path.join(root, 'My App');
  for (const dir of [home, repo]) { fs.mkdirSync(dir); git(dir, 'init', '-q'); }
  if (marker) fs.writeFileSync(path.join(home, 'rstaff.json'), marker);
  if (ignore) fs.writeFileSync(path.join(home, '.gitignore'), ignore);
  const run = (args, { input = '', cwd = repo, env = {} } = {}) => spawnSync(process.execPath, [CLI, ...args], {
    cwd, input, encoding: 'utf8',
    env: { ...process.env, HOME: root, USERPROFILE: root, RSTAFF_HOME: home, CLAUDE_CODE_REMOTE: '', ...env },
  });
  const notes = path.join(home, 'var', 'store', 'notes');
  return { root, home, repo, run, notes, file: path.join(notes, 'my-app.md') };
}

function refused(w, r, why) {
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /^NOT SAVED: /);
  assert.match(r.stdout, why);
  assert.equal(fs.existsSync(w.notes), false, 'nothing was written');
}

test('add saves one dated note in the project file of the control repo, and find prints it', (t) => {
  const w = world(t);
  const r = w.run(['add'], { input: NOTE });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(w.file), r.stdout);
  assert.match(fs.readFileSync(w.file, 'utf8'),
    /^# Experiment notes: my-app\n\n## \d{4}-\d{2}-\d{2} More examples\n- tried: 8 examples, not 3\n- happened: 9 of 12, same as before\n- learned: the count is not the problem\n- next: rewrite the label definitions\n$/);
  assert.match(w.run(['find', 'LABEL', 'examples']).stdout, /More examples[\s\S]*- next: rewrite/);
});

test('where names the file without creating it', (t) => {
  const w = world(t);
  const r = w.run(['where']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), w.file);
  assert.equal(fs.existsSync(w.notes), false);
});

test('a second note keeps the first, also after a hand edit dropped the last newline', (t) => {
  const w = world(t);
  w.run(['add'], { input: NOTE });
  fs.writeFileSync(w.file, fs.readFileSync(w.file, 'utf8').trimEnd());
  assert.equal(w.run(['add'], { input: NOTE.replace('More examples', 'Smaller model') }).status, 0);
  const out = w.run(['find']).stdout;
  assert.ok(out.indexOf('Smaller model') >= 0 && out.indexOf('Smaller model') < out.indexOf('More examples'), 'newest first');
});

test('find needs every word in one note, and says when nothing matches', (t) => {
  const w = world(t);
  w.run(['add'], { input: NOTE });
  w.run(['add'], { input: NOTE.replace('More examples', 'Smaller model').replace('8 examples, not 3', 'haiku') });
  const one = w.run(['find', 'haiku', 'label']).stdout;
  assert.match(one, /Smaller model/);
  assert.doesNotMatch(one, /More examples/);
  const none = w.run(['find', 'haiku', 'bananas']);
  assert.equal(none.status, 0);
  assert.match(none.stdout, /no note in my-app matches/);
});

test('find reads this project only, and --all reads every project', (t) => {
  const w = world(t);
  w.run(['add'], { input: NOTE });
  const other = path.join(w.root, 'other');
  fs.mkdirSync(other);
  assert.doesNotMatch(w.run(['find', 'examples'], { cwd: other }).stdout, /More examples/);
  assert.match(w.run(['find', '--all', 'examples'], { cwd: other }).stdout, /my-app[\s\S]*More examples/);
});

test('a subfolder and a git worktree share the notes of their repo', (t) => {
  const w = world(t);
  const sub = path.join(w.repo, 'src');
  fs.mkdirSync(sub);
  git(w.repo, 'commit', '-q', '--allow-empty', '-m', 'x');
  const tree = path.join(w.root, 'tree');
  git(w.repo, 'worktree', 'add', '-q', tree);
  for (const cwd of [sub, tree]) assert.equal(w.run(['where'], { cwd }).stdout.trim(), w.file);
});

test('without a control repo nothing is saved', (t) => {
  const w = world(t, { marker: '' });
  for (const cmd of ['where', 'add']) refused(w, w.run([cmd], { input: NOTE }), /no control repo/);
  assert.equal(fs.existsSync(path.join(w.root, '.rstaff')), false);
});

test('a control repo whose git would track the notes is refused', (t) => {
  const w = world(t, { ignore: '' });
  for (const cmd of ['where', 'add']) refused(w, w.run([cmd], { input: NOTE }), /git would track/);
});

test('a symlinked RSTAFF_HOME inside a repo that would track the notes is refused', (t) => {
  const w = world(t);
  const inner = path.join(w.repo, 'control');
  fs.mkdirSync(inner);
  fs.writeFileSync(path.join(inner, 'rstaff.json'), '{}');
  const link = path.join(w.root, 'link');
  fs.symlinkSync(inner, link);
  refused(w, w.run(['add'], { input: NOTE, env: { RSTAFF_HOME: link } }), /git would track/);
  assert.equal(fs.existsSync(path.join(inner, 'var')), false);
});

test('a control repo that is not a git repo works', (t) => {
  const w = world(t, { ignore: '' });
  fs.rmSync(path.join(w.home, '.git'), { recursive: true });
  assert.equal(w.run(['add'], { input: NOTE }).status, 0);
});

test('a cloud session never claims a save, even with a control repo', (t) => {
  const w = world(t);
  for (const cmd of ['where', 'add']) refused(w, w.run([cmd], { input: NOTE, env: { CLAUDE_CODE_REMOTE: 'true' } }), /cloud session/);
});

test('a note with a secret is refused', (t) => {
  const w = world(t);
  const r = w.run(['add'], { input: NOTE.replace('haiku', '').replace('8 examples', `AKIA${'A'.repeat(16)}`) });
  refused(w, r, /AWS access key id/);
  assert.doesNotMatch(r.stdout, /AKIAA/);
});

test('a note that misses a required field is refused by name; next is optional', (t) => {
  for (const field of ['title', 'tried', 'happened', 'learned']) {
    const w = world(t);
    refused(w, w.run(['add'], { input: NOTE.replace(new RegExp(`^${field}:.*\n`, 'm'), '') }), new RegExp(field));
  }
  const w = world(t);
  assert.equal(w.run(['add'], { input: NOTE.replace(/^next:.*\n/m, '') }).status, 0);
  assert.doesNotMatch(fs.readFileSync(w.file, 'utf8'), /next/);
});

test('a wrapped line joins its field, so note text cannot start a new note', (t) => {
  const w = world(t);
  w.run(['add'], { input: NOTE.replace('9 of 12', '9 of 12\n## 2020-01-01 fake\n') });
  assert.equal(fs.readFileSync(w.file, 'utf8').match(/^## /gm).length, 1);
});

test('--all works after the words too', (t) => {
  const w = world(t);
  w.run(['add'], { input: NOTE });
  assert.match(w.run(['find', 'examples', '--all'], { cwd: w.root }).stdout, /More examples/);
});

test('a control repo whose backlog is not migrated is refused, so the migration still runs', (t) => {
  const w = world(t);
  fs.mkdirSync(path.join(w.home, 'backlog'));
  refused(w, w.run(['add'], { input: NOTE }), /not migrated/);
  assert.equal(fs.existsSync(path.join(w.home, 'var')), false);
});

test('a product repo with a foreign rstaff.json is not a control repo', (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.repo, 'rstaff.json'), '{}');
  fs.writeFileSync(path.join(w.repo, '.gitignore'), 'var/\n');
  refused(w, w.run(['add'], { input: NOTE, env: { RSTAFF_HOME: '' } }), /no control repo/);
  assert.equal(fs.existsSync(path.join(w.repo, 'var')), false);
});

test('a field given twice is refused, not merged', (t) => {
  const w = world(t);
  refused(w, w.run(['add'], { input: `${NOTE}next: again\n` }), /next twice/);
});

test('a write that fails says NOT SAVED', (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.home, 'var'), '');
  fs.writeFileSync(path.join(w.home, '.gitignore'), 'var\n');
  const r = w.run(['add'], { input: NOTE });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stdout, /^NOT SAVED: E\w+/);
});

test('entry prints the note as one page entry and saves nothing, also in the cloud', (t) => {
  const w = world(t, { marker: '' });
  const r = w.run(['entry', '--replaces', '2026-12-01-old-a1b2'], { input: NOTE, env: { CLAUDE_CODE_REMOTE: 'true' } });
  assert.equal(r.status, 0, r.stderr);
  const { path: at, data } = JSON.parse(r.stdout);
  assert.match(at, /^entries\/\d{4}-\d{2}-\d{2}-more-examples-[0-9a-f]{4}$/);
  assert.ok(Math.abs(Date.parse(data.date) - Date.now()) < 60000, data.date);
  delete data.date;
  assert.deepEqual(data, {
    title: 'More examples', takeaway: 'the count is not the problem', about: 'my-app', kind: 'experiment',
    body: '**Tried:** 8 examples, not 3\n**Happened:** 9 of 12, same as before\n**Next:** rewrite the label definitions',
    replaces: '2026-12-01-old-a1b2',
  });
  assert.equal(fs.existsSync(path.join(w.home, 'var')), false);
});

test('two entries with one title get two ids, and no replaces field unless given', (t) => {
  const w = world(t);
  const [a, b] = [1, 2].map(() => JSON.parse(w.run(['entry'], { input: NOTE }).stdout));
  assert.notEqual(a.path, b.path);
  assert.equal('replaces' in a.data, false);
  const slashed = JSON.parse(w.run(['entry'], { input: NOTE.replace('More examples', 'Use A/B split') }).stdout);
  assert.match(slashed.path, /-use-a-b-split-[0-9a-f]{4}$/);
});

test('entry refuses a secret, an incomplete note and a bad --replaces', (t) => {
  const w = world(t);
  const secret = w.run(['entry'], { input: NOTE.replace('8 examples', `AKIA${'A'.repeat(16)}`) });
  refused(w, secret, /AWS access key id/);
  assert.doesNotMatch(secret.stdout, /AKIAA/);
  refused(w, w.run(['entry'], { input: NOTE.replace(/^learned:.*\n/m, '') }), /no learned/);
  for (const id of [[], ['a/b']]) refused(w, w.run(['entry', '--replaces', ...id], { input: NOTE }), /--replaces needs/);
});

test('project prints the name notes are filed under', (t) => {
  const w = world(t, { marker: '' });
  assert.equal(w.run(['project']).stdout.trim(), 'my-app');
});

test('the notes page reads the fields entry writes', (t) => {
  const page = fs.readFileSync(path.join(CORE, 'templates', 'notes-page.html'), 'utf8');
  const { path: at, data } = JSON.parse(world(t).run(['entry', '--replaces', 'x'], { input: NOTE }).stdout);
  assert.ok(page.includes(`collection('${at.split('/')[0]}')`));
  for (const field of Object.keys(data)) assert.match(page, new RegExp(`\\br\\.${field}\\b`), field);
  assert.match(page, /<title>What we learned<\/title>/);
});

test('an unknown command prints the usage and fails', (t) => {
  const r = world(t).run(['nope']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
});
