'use strict';
// lib-backlog migrate-store: the one-time copy of a control repo's legacy
// backlog/ (tracked) and roadmaps/ into the var/store/ store, with no commit,
// index or branch change (the only git-dir write is the marker).
const assert = require('node:assert');
const { test } = require('node:test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const CORE = process.env.RSTAFF_CORE_ROOT || path.resolve(__dirname, '../../plugins/rstaff');
const CLI = path.join(CORE, 'scripts', 'lib-backlog.js');
const B = require(CLI);

const ticket = (id, context = `fixture ${id}`) => [
  `## ${id}: Work ${id}`, '- status: open', '- pri: P1', '- route: build', '- deps: -', '- source: hand',
  '- filed: 2026-10-01', '- falsifier: -', '- cheapest-test: -', '- links: -', `- context: ${context}`, '',
].join('\n');
const field = (text, id, name) => (text.split(/^## /m).find((s) => s.startsWith(`${id}:`)).match(new RegExp(`^- ${name}: (.*)$`, 'm')) || [])[1];
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const today = new Date().toISOString().slice(0, 10);

// A commit starts background maintenance, which would still write in .git while state() reads it.
function git(dir, args, env = {}) {
  const r = spawnSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

// A control repo as it was before the move: backlog/demo.md tracked over three
// commits (a person's edit to DEMO-1, a steward close-style edit to DEMO-2),
// an uncommitted edit to DEMO-3, backlog/other.md tracked, an untracked roadmap.
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-migrate-store-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}\n');
  fs.writeFileSync(path.join(home, '.gitignore'), 'var/\n');
  fs.mkdirSync(path.join(home, 'backlog'));
  const demo = path.join(home, 'backlog', 'demo.md');
  fs.writeFileSync(demo, ['# Backlog — demo\n', ticket('DEMO-1'), ticket('DEMO-2'), ticket('DEMO-3'), ticket('DEMO-4')].join('\n'));
  fs.writeFileSync(path.join(home, 'backlog', 'other.md'), ['# Backlog — other\n', ticket('OTHER-1')].join('\n'));
  git(home, ['init', '-q', '-b', 'main']);
  git(home, ['config', 'user.name', 't']);
  git(home, ['config', 'user.email', 't@example.invalid']);
  const commit = (message, date) => {
    git(home, ['add', '-A']);
    git(home, ['commit', '-q', '-m', message], { GIT_AUTHOR_DATE: `${date}T12:00:00Z`, GIT_COMMITTER_DATE: `${date}T12:00:00Z` });
  };
  commit('file the tickets', '2026-10-01');
  const edit = (from, to) => fs.writeFileSync(demo, fs.readFileSync(demo, 'utf8').replace(from, to));
  edit('fixture DEMO-1', 'fixture DEMO-1, narrowed by a person');
  commit('backlog: narrow DEMO-1', '2026-11-10');
  edit('fixture DEMO-2', 'fixture DEMO-2, noted by the steward');
  commit('steward(demo): pri 1', '2026-11-12');
  edit('fixture DEMO-3', 'fixture DEMO-3, edited and not committed');
  fs.mkdirSync(path.join(home, 'roadmaps'));
  fs.writeFileSync(path.join(home, 'roadmaps', 'demo.md'), '# Roadmap — demo\n');
  const old = new Date('2026-10-01T00:00:00Z');
  fs.utimesSync(path.join(home, 'roadmaps', 'demo.md'), old, old);
  const run = () => spawnSync(process.execPath, [CLI, 'migrate-store', '--home', home], { encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: '' } });
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: home } });
  return { home, run, cli, commit };
}

// Every file under dir with its bytes and mtime, so "nothing changed" is checked whole.
function state(dir) {
  const out = {};
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(child);
      else out[child] = `${sha(path.join(dir, child))} ${fs.statSync(path.join(dir, child)).mtimeMs}`;
    }
  };
  if (fs.existsSync(dir)) walk('');
  return out;
}

test('migrate-store copies backlog/ and roadmaps/ into var/store/ byte for byte, seeds touched from blame, and writes no git state', (t) => {
  const f = fixture(t);
  const legacy = { backlog: state(path.join(f.home, 'backlog')), roadmaps: state(path.join(f.home, 'roadmaps')) };
  const sources = Object.fromEntries(['backlog/demo.md', 'backlog/other.md', 'roadmaps/demo.md']
    .map((rel) => [rel, fs.readFileSync(path.join(f.home, rel), 'utf8')]));
  const head = git(f.home, ['rev-parse', 'HEAD']);
  const index = sha(path.join(f.home, '.git', 'index'));
  const status = git(f.home, ['status', '--porcelain']);

  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `Copied var/store/backlog/demo.md, var/store/backlog/other.md, var/store/roadmaps/demo.md from commit ${head.slice(0, 12)} into var/store/. The legacy files are unchanged.\n`);
  const demo = fs.readFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), 'utf8');
  assert.equal(demo.replace(/^- touched: .*\n/gm, ''), sources['backlog/demo.md'], 'byte-identical apart from the touched lines, the uncommitted edit included');
  assert.equal(field(demo, 'DEMO-1', 'touched'), '2026-11-10', 'a person\'s commit');
  assert.equal(field(demo, 'DEMO-2', 'touched'), undefined, 'a steward( commit is not a person\'s touch');
  assert.equal(field(demo, 'DEMO-3', 'touched'), today, 'an uncommitted line counts as today');
  assert.equal(field(demo, 'DEMO-4', 'touched'), undefined, 'untouched since filed');
  assert.equal(fs.readFileSync(path.join(f.home, 'var', 'store', 'backlog', 'other.md'), 'utf8'), sources['backlog/other.md']);
  assert.equal(fs.readFileSync(path.join(f.home, 'var', 'store', 'roadmaps', 'demo.md'), 'utf8'), sources['roadmaps/demo.md']);
  assert.equal(fs.statSync(path.join(f.home, 'var', 'store', 'roadmaps', 'demo.md')).mtime.toISOString(), '2026-10-01T00:00:00.000Z',
    'a roadmap keeps its age');
  assert.deepEqual(fs.readdirSync(path.join(f.home, 'var', 'store')).sort(), ['.migrated', 'backlog', 'roadmaps']);
  assert.equal(B.readMarker(f.home).from, head, 'the marker names the commit copied from');
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'migrate-store')), false, 'no staging folder is left');
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'migrate-store.lock')), false, 'the lock is released');

  assert.deepEqual({ backlog: state(path.join(f.home, 'backlog')), roadmaps: state(path.join(f.home, 'roadmaps')) }, legacy,
    'the legacy files are never changed');
  assert.equal(git(f.home, ['rev-parse', 'HEAD']), head);
  assert.equal(sha(path.join(f.home, '.git', 'index')), index, 'the index is not written');
  assert.equal(git(f.home, ['status', '--porcelain']), status, 'var/store/ stays ignored');
});

test('a second migrate-store reports already migrated and changes nothing', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const before = state(f.home);
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Already migrated \(from commit [0-9a-f]{12}, \d{4}-\d{2}-\d{2}T[^)]+\)\. Nothing changed\.\n$/);
  assert.deepEqual(state(f.home), before);
});

test('a store lost after the migration is not re-seeded from the legacy copy: migrate-store and the writers refuse, naming the way back', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const ticketsAfter = fs.readFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), 'utf8');
  // The store-snapshot hook runs before the Bash call that removes backlog/.
  const hook = spawnSync(process.execPath, [path.join(CORE, 'hooks', 'store-snapshot.js')], { input: '{}', encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: f.home } });
  assert.equal(hook.status, 0, hook.stderr);
  fs.rmSync(path.join(f.home, 'var', 'store', 'backlog'), { recursive: true });
  const before = state(f.home);
  const r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^lib-backlog: refusing: store lost: the store was migrated on \S+ but var\/store\/backlog\/ is gone .*delete var\/store\/\.migrated and \S+rstaff-store-migrated and rerun migrate-store; nothing was changed\n$/);
  assert.match(r.stderr, /Ways back, first to last: 1\) copy back the newest snapshot, the store as it was before the Bash call that removed it: run mkdir -p '[^']+' && rsync -a --ignore-existing '[^']+rstaff-store-snapshots\/[^']+\/' '[^']+\/' \(it keeps every file still in var\/store\/, so a write since the loss survives; older generations are in \S+rstaff-store-snapshots, newest name last\); 2\) if git stash -a or -u took it.*; 3\) otherwise .*; 4\) last, /);
  assert.deepEqual(state(f.home), before, 'not re-seeded from the legacy copy');
  assert.match(f.cli('validate').stdout, /store lost/);
  assert.match(f.cli('set', 'DEMO-1', '--repo', 'demo', '--pri', 'P0').stderr, /store lost/);
  // The first way back the message names, run as written, into a store that still has roadmaps/.
  const restore = spawnSync('bash', ['-c', r.stderr.match(/run (mkdir -p .*?) \(it keeps every file/)[1]], { encoding: 'utf8' });
  assert.equal(restore.status, 0, restore.stderr);
  assert.equal(fs.readFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), 'utf8'), ticketsAfter);
  assert.equal(f.cli('validate').status, 0);
});

test('a whole var/store/ removed after the migration (stash -a, clean -x, rm -rf var) is still known lost through the git-dir marker', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const outside = path.join(f.home, '.git', 'rstaff-store-migrated');
  assert.equal(B.gitMarkerFile(f.home), outside);
  assert.deepEqual(JSON.parse(fs.readFileSync(outside, 'utf8')), B.readMarker(f.home), 'both markers hold the same record');
  fs.rmSync(path.join(f.home, 'var', 'store'), { recursive: true });
  const before = state(f.home);
  const r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^lib-backlog: refusing: store lost: /);
  assert.match(r.stderr, /Ways back, first to last: 1\) if git stash -a or -u took it/, 'no snapshot, so no snapshot step');
  assert.deepEqual(state(f.home), before, 'not re-seeded from the legacy copy');
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'store')), false);
  const validate = f.cli('validate');
  assert.equal(validate.status, 1);
  assert.match(validate.stdout, /store lost/);
  const add = f.cli('add', '--repo', 'demo', '--type', 'DEMO', '--title', 'One more', '--pri', 'P1', '--route', 'build', '--context', 'x');
  assert.equal(add.status, 1);
  assert.match(add.stderr, /store lost/);
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'store')), false, 'add created nothing');
});

// The stash steps of the store-lost message, as a person types them.
const STASH_LIST = "git stash list --format='%H %gs'";
const STASH_SHOW = 'git show --stat "<sha>^3" -- var/store';
const STASH_APPLY = 'git stash apply <sha>';
// zsh with extendedglob reads an unquoted ^ as a glob, so the steps run there when it exists.
const ZSH = spawnSync('zsh', ['-fc', 'true']).status === 0;
function shell(dir, command) {
  const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/dev/null' };
  const [bin, args] = ZSH ? ['zsh', ['-f', '-o', 'extendedglob', '-c']] : ['sh', ['-c']];
  return spawnSync(bin, [...args, command], { cwd: dir, encoding: 'utf8', env });
}

// Runs the message's stash steps word for word in a shell: list the stashes, show
// each one's untracked-files parent until one holds var/store, apply that one by sha.
function followStashSteps(home, lost) {
  for (const step of [STASH_LIST, STASH_SHOW, STASH_APPLY]) assert.ok(lost.includes(step), `the message names ${step}: ${lost}`);
  assert.ok(lost.includes('fatal: bad revision'), 'the message says what a stash without untracked files prints');
  const list = shell(home, STASH_LIST);
  assert.equal(list.status, 0, list.stderr);
  let badRevision = 0;
  const sha = list.stdout.trim().split('\n').map((line) => line.split(' ')[0]).find((h) => {
    const show = shell(home, STASH_SHOW.replaceAll('<sha>', h));
    if (show.status !== 0) {
      assert.match(show.stderr, /^fatal: bad revision /, 'a stash without untracked files has no ^3');
      badRevision += 1;
    }
    return show.stdout.includes('var/store/backlog/demo.md');
  });
  assert.ok(sha, `${STASH_SHOW} finds the stash that took the store`);
  assert.equal(badRevision, 1, 'the other session\'s plain stash printed fatal: bad revision');
  return shell(home, STASH_APPLY.replaceAll('<sha>', sha));
}

test('after git stash -a took var/, the store-lost message names git stash apply first, and following it brings the store back', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  fs.mkdirSync(path.join(f.home, 'var', 'sessions'));
  fs.writeFileSync(path.join(f.home, 'var', 'sessions', 'x'), 'before the stash\n');
  git(f.home, ['stash', '-a', '-q']);
  assert.equal(fs.existsSync(path.join(f.home, 'var')), false, 'stash -a took the ignored var/');
  fs.mkdirSync(path.join(f.home, 'var', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(f.home, 'var', 'sessions', 'x'), 'written by a session start\n');
  const lost = f.cli('validate').stdout;
  assert.match(lost, /store lost/);
  const first = Math.max(lost.indexOf('git stash list'), lost.indexOf('git stash apply <sha>'));
  assert.ok(lost.indexOf('git stash list') >= 0 && lost.indexOf('git stash apply <sha>') >= 0, lost);
  assert.ok(first < lost.indexOf('another clone'), 'the stash comes before a copy');
  assert.ok(first < lost.indexOf('delete var/store/.migrated'), 'the stash comes before starting again');
  assert.match(lost, /could not restore untracked files from stash".*yet var\/store\/ still comes back/, 'names the apply caveat');
  // Follow the message: another session's newer stash sits on top, so pick the entry by sha.
  fs.writeFileSync(path.join(f.home, 'rstaff.json'), '{"rstaff":"control-repo","other":"session"}\n');
  git(f.home, ['stash', 'push', '-q', '-m', 'another session']);
  const apply = followStashSteps(f.home, lost);
  assert.notEqual(apply.status, 0, 'var/sessions/x already exists, so git reports the untracked restore failed');
  assert.ok(fs.existsSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md')), 'yet var/store/ is back');
  assert.equal(fs.readFileSync(path.join(f.home, 'var', 'sessions', 'x'), 'utf8'), 'written by a session start\n');
  assert.match(git(f.home, ['stash', 'list']), /stash@\{0\}/, 'apply keeps the stash');
  assert.equal(f.cli('validate').status, 0);
});

test('after git stash -u on a commit that does not ignore var/ took the store, the message names that cause, and following it brings the store back', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  fs.writeFileSync(path.join(f.home, '.gitignore'), '');
  git(f.home, ['add', '.gitignore']);
  git(f.home, ['commit', '-q', '-m', 'a commit that does not ignore var/']);
  git(f.home, ['stash', '-u', '-q']);
  assert.equal(fs.existsSync(path.join(f.home, 'var')), false, 'stash -u took the unignored var/');
  const lost = f.cli('validate').stdout;
  const causes = (lost.match(/var\/store\/backlog\/ is gone \(([^)]*)\)/) || [])[1];
  assert.ok(causes && causes.includes('git stash -u'), `the opening cause list names git stash -u: ${lost}`);
  fs.writeFileSync(path.join(f.home, 'rstaff.json'), '{"rstaff":"control-repo","other":"session"}\n');
  git(f.home, ['stash', 'push', '-q', '-m', 'another session']);
  const apply = followStashSteps(f.home, lost);
  assert.equal(apply.status, 0, apply.stderr);
  assert.ok(fs.existsSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md')), 'var/store/ is back');
  assert.equal(f.cli('validate').status, 0);
});

test('the git-dir marker alone counts as migrated', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  fs.rmSync(path.join(f.home, 'var', 'store', '.migrated'));
  assert.equal(f.cli('validate').status, 0, 'migrated, store present');
  assert.match(f.run().stdout, /^Already migrated \(from commit [0-9a-f]{12}, /);
  assert.equal(f.cli('set', 'DEMO-1', '--repo', 'demo', '--pri', 'P0').status, 0);
});

test('migrate-store refuses, writing nothing, when var/store/ exists without the marker', (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.home, 'var', 'store', 'backlog'), { recursive: true });
  fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), '# a store someone already started\n');
  const before = state(f.home);
  const r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^lib-backlog: refusing: var\/store\/ exists without var\/store\/\.migrated .*; nothing was changed\n$/);
  assert.deepEqual(state(f.home), before);


  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-not-control-'));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  const stray = spawnSync(process.execPath, [CLI, 'migrate-store', '--home', elsewhere], { encoding: 'utf8' });
  assert.equal(stray.status, 1);
  assert.match(stray.stderr, /has no rstaff\.json: not a control repo/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test('migrate-store copies only from the default branch level with its upstream, and names the branch otherwise', (t) => {
  const f = fixture(t);
  const remote = path.join(path.dirname(f.home), `${path.basename(f.home)}-origin.git`);
  t.after(() => fs.rmSync(remote, { recursive: true, force: true }));
  git(path.dirname(f.home), ['clone', '-q', '--bare', f.home, remote]);
  git(f.home, ['remote', 'add', 'origin', remote]);
  git(f.home, ['fetch', '-q', 'origin']);
  git(f.home, ['branch', '-q', '-u', 'origin/main']);
  git(f.home, ['checkout', '-q', '-b', 'feat']);
  const sha12 = git(f.home, ['rev-parse', 'HEAD']).slice(0, 12);
  const before = state(f.home);
  let r = f.run();
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `lib-backlog: refusing: the control repo is on feat at ${sha12}, not main: check out main and pull, then rerun; nothing was changed\n`);
  assert.deepEqual(state(f.home), before);

  git(f.home, ['checkout', '-q', 'main']);
  fs.appendFileSync(path.join(f.home, 'backlog', 'other.md'), '\n');
  f.commit('backlog: a commit not pushed yet', '2026-11-20');
  r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^lib-backlog: refusing: backlog\/ on main at [0-9a-f]{12} differs from origin\/main: pull \(or push\) first/);
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'store')), false);

  git(f.home, ['push', '-q', 'origin', 'main']);
  r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`from commit ${git(f.home, ['rev-parse', 'HEAD']).slice(0, 12)} into var/store/`));
});

test('one migrate-store at a time: a live lock refuses; a dead, empty or unparsable owner is taken over', (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.home, 'var'));
  const lock = path.join(f.home, 'var', 'migrate-store.lock');
  fs.writeFileSync(lock, String(process.pid));
  let r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`another migrate-store \\(pid ${process.pid}\\) holds var\\/migrate-store\\.lock; nothing was changed`));
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'store')), false);
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  for (const stale of ['', 'not a pid', '-1']) {
    fs.writeFileSync(lock, stale);
    r = f.run();
    assert.equal(r.status, 0, `${JSON.stringify(stale)}: ${r.stderr}`);
    assert.equal(fs.existsSync(lock), false);
    fs.rmSync(path.join(f.home, 'var', 'store'), { recursive: true });
    fs.rmSync(B.gitMarkerFile(f.home));
  }
  fs.writeFileSync(lock, dead);
  r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(lock), false);
  assert.deepEqual(fs.readdirSync(path.join(f.home, 'var')).filter((name) => name.includes('stale')), [], 'no aside lock is left');
});

// writeFileSync is an open and then a write. Split it the same way, and the first
// time the lock exists, run a second migrate-store in that instant.
test('a live lock is never seen empty: a second run at the moment the lock appears refuses naming the first pid', (t) => {
  const f = fixture(t);
  const lock = path.join(f.home, 'var', 'migrate-store.lock');
  const { writeFileSync, linkSync } = fs;
  t.after(() => Object.assign(fs, { writeFileSync, linkSync }));
  let second = null;
  const probe = () => { if (!second && fs.existsSync(lock)) second = f.run(); };
  fs.writeFileSync = (file, data, options) => {
    if (typeof file !== 'string') return writeFileSync(file, data, options);
    const fd = fs.openSync(file, (options && options.flag) || 'w');
    try { probe(); fs.writeSync(fd, data); } finally { fs.closeSync(fd); }
  };
  fs.linkSync = (from, to) => { linkSync(from, to); probe(); };
  B.migrateStore(f.home);
  assert.ok(second, 'the second run ran while the lock existed');
  assert.equal(second.status, 1, second.stdout);
  assert.match(second.stderr, new RegExp(`another migrate-store \\(pid ${process.pid}\\) holds var\\/migrate-store\\.lock; nothing was changed`));
  assert.equal(fs.existsSync(lock), false, 'the first run released its lock');
  assert.deepEqual(fs.readdirSync(path.join(f.home, 'var')).filter((name) => name.startsWith('migrate-store.lock')), [], 'no temp lock is left');
});

test('a run releases only its own lock: a lock another run took over in the meantime stays', (t) => {
  const f = fixture(t);
  const lock = path.join(f.home, 'var', 'migrate-store.lock');
  const utimes = fs.utimesSync;
  t.after(() => { fs.utimesSync = utimes; });
  fs.utimesSync = (...args) => {
    fs.utimesSync = utimes;
    fs.rmSync(lock);
    fs.writeFileSync(lock, '424242');
    return utimes(...args);
  };
  B.migrateStore(f.home);
  assert.equal(fs.readFileSync(lock, 'utf8'), '424242');
});

test('a store folder that appears during the copy is never renamed over, and no marker is written', (t) => {
  const f = fixture(t);
  const utimes = fs.utimesSync;
  t.after(() => { fs.utimesSync = utimes; });
  fs.utimesSync = (...args) => {
    fs.mkdirSync(path.join(f.home, 'var', 'store', 'backlog'), { recursive: true });
    fs.writeFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), 'written meanwhile\n');
    return utimes(...args);
  };
  assert.throws(() => B.migrateStore(f.home), /var\/store\/backlog\/ appeared during the copy/);
  fs.utimesSync = utimes;
  assert.equal(fs.readFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), 'utf8'), 'written meanwhile\n');
  assert.equal(B.readMarker(f.home), null);
  assert.deepEqual(fs.readdirSync(path.join(f.home, '.git')).filter((name) => name.startsWith('rstaff-store-migrated')), [],
    'no git-dir marker, not even its temporary file');
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'migrate-store.lock')), false);
});

test('a staging folder left by a cut-off run is replaced, never mistaken for the store', (t) => {
  const f = fixture(t);
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  for (const pid of [dead, String(process.pid)]) {
    fs.mkdirSync(path.join(f.home, 'var', 'migrate-store', pid, 'backlog'), { recursive: true });
    fs.writeFileSync(path.join(f.home, 'var', 'migrate-store', pid, 'backlog', 'stale.md'), 'half a copy\n');
  }
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(path.join(f.home, 'var', 'store', 'backlog')).sort(), ['demo.md', 'other.md']);
  assert.deepEqual(fs.readdirSync(path.join(f.home, 'var', 'migrate-store')), [String(process.pid)],
    'a dead run\'s stage is removed; a live process\'s stage is left alone');
});

test('a legacy file git cannot blame counts every ticket as touched today', (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.home, 'backlog', 'new.md'), ['# Backlog — new\n', ticket('NEW-1')].join('\n'));
  assert.equal(f.run().status, 0);
  assert.equal(field(fs.readFileSync(path.join(f.home, 'var', 'store', 'backlog', 'new.md'), 'utf8'), 'NEW-1', 'touched'), today);
});

test('until the marker is written, writers refuse and validate fails, all naming the default-branch migrate-store', (t) => {
  const f = fixture(t);
  const add = f.cli('add', '--repo', 'demo', '--type', 'DEMO', '--title', 'One more', '--pri', 'P1', '--route', 'build', '--context', 'x');
  assert.equal(add.status, 1);
  assert.match(add.stderr, /the backlog is not migrated to var\/store\/ yet: in the control repo, on its default branch and pulled, run node ".*lib-backlog\.js" migrate-store\n$/);
  const close = f.cli('close', 'DEMO-1', '--repo', 'demo', '--resolution', 'x', '--status', 'wontfix');
  assert.equal(close.status, 1);
  assert.match(close.stderr, /migrate-store/);
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'store')), false, 'nothing created');
  const validate = f.cli('validate');
  assert.equal(validate.status, 1);
  assert.match(validate.stdout, /^var\/store\/backlog\/: the backlog is not migrated .*migrate-store$/m);
  // A store folder made by hand, without the marker, unblocks nothing.
  fs.mkdirSync(path.join(f.home, 'var', 'store', 'backlog'), { recursive: true });
  fs.copyFileSync(path.join(f.home, 'backlog', 'demo.md'), path.join(f.home, 'var', 'store', 'backlog', 'demo.md'));
  const set = f.cli('set', 'DEMO-1', '--repo', 'demo', '--pri', 'P0');
  assert.equal(set.status, 1);
  assert.match(set.stderr, /var\/store\/ exists without var\/store\/\.migrated/);
  fs.rmSync(path.join(f.home, 'var', 'store'), { recursive: true });
  assert.equal(f.run().status, 0);
  assert.equal(f.cli('validate').status, 0, 'the migrated store validates');
  assert.equal(f.cli('set', 'DEMO-1', '--repo', 'demo', '--pri', 'P0').status, 0);
});

test('setup refuses a legacy home until it is migrated, then reuses the copied backlog', (t) => {
  const f = fixture(t);
  const setup = (...args) => spawnSync(process.execPath, [path.join(CORE, 'scripts', 'setup.js'), '--home', f.home, ...args], { encoding: 'utf8' });
  const legacy = fs.readFileSync(path.join(f.home, 'backlog', 'demo.md'), 'utf8');
  const before = state(f.home);
  const refused = setup('--name', 'demo');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /refusing: the backlog is not migrated to var\/store\/ yet/);
  assert.deepEqual(state(f.home), before, 'no var/store/backlog/demo.md header-only copy');
  assert.equal(f.run().status, 0);
  const ok = setup('--name', 'demo');
  assert.equal(ok.status, 0, ok.stderr);
  const copied = fs.readFileSync(path.join(f.home, 'var', 'store', 'backlog', 'demo.md'), 'utf8');
  assert.equal(copied.replace(/^- touched: .*\n/gm, ''), legacy);
});

test('a linked worktree keeps its marker in its own git dir, not the primary checkout\'s', (t) => {
  const f = fixture(t);
  const tree = path.join(path.dirname(f.home), `${path.basename(f.home)}-tree`);
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  git(f.home, ['worktree', 'add', '-q', '-b', 'side', tree]);
  const own = git(tree, ['rev-parse', '--absolute-git-dir']);
  assert.notEqual(fs.realpathSync(own), fs.realpathSync(path.join(f.home, '.git')));
  assert.equal(fs.realpathSync(path.dirname(B.gitMarkerFile(tree))), fs.realpathSync(own));
  assert.equal(B.gitMarkerFile(path.join(f.home, 'no-such-dir')), null, 'no git dir: in-tree marker only');
});

// The loss the git-dir marker exists to catch: a migration, one ticket filed in
// the store only, then the whole var/ removed. migrate-store must then refuse
// with store lost, never copy the stale legacy backlog/ over the loss.
const fileOne = (home) => spawnSync(process.execPath, [CLI, 'add', '--repo', 'demo', '--type', 'DEMO', '--title', 'Filed after the move',
  '--pri', 'P1', '--route', 'build', '--context', 'x'], { cwd: home, encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: home } });
const migrate = (home) => spawnSync(process.execPath, [CLI, 'migrate-store', '--home', home], { encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: '' } });
function assertLostAfterRm(home, via = home) {
  fs.rmSync(path.join(home, 'var'), { recursive: true, force: true });
  const before = state(home);
  const r = migrate(via);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^lib-backlog: refusing: store lost: /);
  assert.deepEqual(state(home), before, 'not re-seeded from the legacy copy');
}

test('a control repo moved to another folder still knows its store is lost', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  assert.equal(fileOne(f.home).status, 0);
  const moved = `${f.home}-moved`;
  fs.renameSync(f.home, moved);
  t.after(() => fs.rmSync(moved, { recursive: true, force: true }));
  assertLostAfterRm(moved);
});

test('a home given in another letter case on a case-insensitive disk still knows its store is lost', (t) => {
  const f = fixture(t);
  const upper = path.join(path.dirname(f.home), path.basename(f.home).toUpperCase());
  if (!fs.existsSync(upper)) { t.skip('case-sensitive file system'); return; }
  assert.equal(migrate(upper).status, 0);
  assert.equal(fileOne(f.home).status, 0);
  assertLostAfterRm(f.home);
});

test('a home read through a symlink finds the marker written through the real path', (t) => {
  const f = fixture(t);
  const link = `${f.home}-link`;
  fs.symlinkSync(f.home, link);
  t.after(() => fs.rmSync(link, { force: true }));
  assert.equal(f.run().status, 0);
  assert.equal(fileOne(f.home).status, 0);
  assertLostAfterRm(f.home, link);
});

test('migrating a linked worktree on main leaves the primary checkout\'s marker alone', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  assert.equal(fileOne(f.home).status, 0);
  git(f.home, ['checkout', '-q', '-b', 'feat']);
  const tree = path.join(path.dirname(f.home), `${path.basename(f.home)}-tree`);
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  git(f.home, ['worktree', 'add', '-q', tree, 'main']);
  const r = migrate(tree);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Copied /, 'the worktree has its own store');
  git(f.home, ['worktree', 'remove', '--force', tree]);
  git(f.home, ['checkout', '-q', 'main']);
  assertLostAfterRm(f.home);
});

test('a new linked worktree of a migrated control repo reads not migrated, not store lost', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const tree = path.join(path.dirname(f.home), `${path.basename(f.home)}-tree`);
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  git(f.home, ['worktree', 'add', '-q', '-b', 'side', tree]);
  assert.equal(B.readMarker(tree), null);
  assert.match(B.storeProblem(tree), /^the backlog is not migrated to var\/store\/ yet/);
});

test('a read-only git dir stops migrate-store before anything is copied or staged', (t) => {
  if (process.getuid && process.getuid() === 0) { t.skip('root ignores file modes'); return; }
  const f = fixture(t);
  const dotgit = path.join(f.home, '.git');
  const before = state(f.home);
  fs.chmodSync(dotgit, 0o555);
  let r;
  try { r = f.run(); } finally { fs.chmodSync(dotgit, 0o755); }
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^lib-backlog: refusing: cannot write \S+rstaff-store-migrated \(EACCES\).*; nothing was changed\n$/);
  assert.match(r.stderr, /Make the git dir writable, then rerun/, 'a git dir that exists is a permissions problem');
  assert.deepEqual(state(f.home), before);
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'store')), false);
  assert.equal(fs.existsSync(path.join(f.home, 'var', 'migrate-store')), false, 'no staging folder is left');
  assert.equal(f.run().status, 0);
  assert.equal(fileOne(f.home).status, 0);
  assertLostAfterRm(f.home);
});

test('a migrated home whose git dir lost its marker gets it back from the next migrate-store', (t) => {
  if (process.getuid && process.getuid() === 0) { t.skip('root ignores file modes'); return; }
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const outside = B.gitMarkerFile(f.home);
  fs.rmSync(outside);
  const dotgit = path.join(f.home, '.git');
  fs.chmodSync(dotgit, 0o555);
  let refused;
  try { refused = f.run(); } finally { fs.chmodSync(dotgit, 0o755); }
  assert.equal(refused.status, 1, 'a git dir that refuses the marker is named, not passed over as already migrated');
  assert.match(refused.stderr, /cannot write \S+rstaff-store-migrated \(EACCES\)/);
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Already migrated /);
  assert.deepEqual(JSON.parse(fs.readFileSync(outside, 'utf8')), JSON.parse(fs.readFileSync(path.join(f.home, 'var', 'store', '.migrated'), 'utf8')));
  assert.equal(fileOne(f.home).status, 0);
  assertLostAfterRm(f.home);
});
