'use strict';
// lib-backlog migrate-store: what a cut-off or refused run leaves behind is
// removed by the next run, and a linked worktree whose main checkout moved is
// told how to reconnect it.
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const CORE = process.env.RSTAFF_CORE_ROOT || path.resolve(__dirname, '../../plugins/rstaff');
const CLI = path.join(CORE, 'scripts', 'lib-backlog.js');

function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

// A control repo with a tracked legacy backlog/ on main and no remote.
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-migrate-leftovers-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}\n');
  fs.writeFileSync(path.join(home, '.gitignore'), 'var/\n');
  fs.mkdirSync(path.join(home, 'backlog'));
  fs.writeFileSync(path.join(home, 'backlog', 'demo.md'), [
    '# Backlog — demo\n', '## DEMO-1: Work DEMO-1', '- status: open', '- pri: P1', '- route: build', '- deps: -',
    '- source: hand', '- filed: 2026-10-01', '- falsifier: -', '- cheapest-test: -', '- links: -', '- context: fixture', '',
  ].join('\n'));
  git(home, ['init', '-q', '-b', 'main']);
  git(home, ['config', 'user.name', 't']);
  git(home, ['config', 'user.email', 't@example.invalid']);
  git(home, ['add', '-A']);
  git(home, ['commit', '-q', '-m', 'file the tickets']);
  return home;
}

const migrate = (home, preload = []) => spawnSync(process.execPath, [...preload, CLI, 'migrate-store', '--home', home],
  { encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: '' } });
// The pid of a process that has exited: what a killed run's pid looks like to the next run.
const deadPid = () => spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
const read = (file) => fs.readFileSync(file, 'utf8');

test('a git-dir marker temp file left by a killed run is removed by the next migrate-store; a live process\'s is kept', (t) => {
  const home = fixture(t);
  const dotgit = path.join(home, '.git');
  const plant = () => {
    const dead = path.join(dotgit, `rstaff-store-migrated.tmp-${deadPid()}`);
    fs.writeFileSync(dead, '{"from":null,"at":"2026-12-01T00:00:00.000Z"}\n');
    fs.writeFileSync(path.join(dotgit, `rstaff-store-migrated.tmp-${process.pid}`), 'a live run\'s\n');
    return dead;
  };
  const temps = () => fs.readdirSync(dotgit).filter((name) => name.startsWith('rstaff-store-migrated.tmp-'));

  let dead = plant();
  let r = migrate(home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Copied /);
  assert.equal(fs.existsSync(dead), false, 'a migrating run removes it');
  assert.deepEqual(temps(), [`rstaff-store-migrated.tmp-${process.pid}`], 'a live process\'s temp file is left alone');

  dead = plant();
  r = migrate(home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Already migrated /);
  assert.equal(fs.existsSync(dead), false, 'an already-migrated run removes it too');
  assert.deepEqual(temps(), [`rstaff-store-migrated.tmp-${process.pid}`]);
});

test('a linked worktree inside a main checkout that moved with it is refused naming git worktree repair <its path>, and running that lets it migrate', (t) => {
  const home = fixture(t);
  git(home, ['checkout', '-q', '-b', 'feat']);
  git(home, ['worktree', 'add', '-q', path.join(home, '.claude', 'worktrees', 'w'), 'main']);
  const moved = `${home}-moved`;
  fs.renameSync(home, moved);
  t.after(() => fs.rmSync(moved, { recursive: true, force: true }));
  const tree = path.join(moved, '.claude', 'worktrees', 'w');

  const refused = migrate(tree);
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /^lib-backlog: refusing: cannot write \S+rstaff-store-migrated \(ENOENT\)/);
  assert.ok(refused.stderr.includes(`git worktree repair ${tree}`), `names the repair of this worktree: ${refused.stderr}`);
  assert.doesNotMatch(refused.stderr, /writable/, 'not a permissions problem');
  assert.match(refused.stderr, /; nothing was changed\n$/);
  assert.equal(fs.existsSync(path.join(tree, 'var', 'store')), false);

  git(moved, ['worktree', 'repair', tree]);
  const r = migrate(tree);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Copied /);
});

test('a pruned linked worktree is refused naming git worktree add too, and is not told its main checkout moved', (t) => {
  const home = fixture(t);
  git(home, ['checkout', '-q', '-b', 'feat']);
  const tree = `${home}-tree`;
  const elsewhere = `${home}-elsewhere`;
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  git(home, ['worktree', 'add', '-q', tree, 'main']);
  fs.renameSync(tree, elsewhere);
  git(home, ['worktree', 'prune']);

  const refused = migrate(elsewhere);
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /\(ENOENT\)/);
  assert.match(refused.stderr, /git worktree add/, 'names the way back for a pruned worktree');
  assert.doesNotMatch(refused.stderr, /has moved/, 'the main checkout never moved');
  assert.doesNotMatch(refused.stderr, /writable/);
});

test('a linked worktree whose git dir exists but cannot be searched keeps the writable refusal', (t) => {
  if (process.getuid && process.getuid() === 0) { t.skip('root ignores file modes'); return; }
  const home = fixture(t);
  git(home, ['checkout', '-q', '-b', 'feat']);
  const tree = `${home}-tree`;
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  git(home, ['worktree', 'add', '-q', tree, 'main']);
  assert.equal(migrate(tree).status, 0);
  const admin = read(path.join(tree, '.git')).match(/^gitdir:\s*(.+)$/m)[1].trim();
  fs.rmSync(path.join(admin, 'rstaff-store-migrated'));
  const worktrees = path.dirname(admin);
  fs.chmodSync(worktrees, 0o600);
  let r;
  try { r = migrate(tree); } finally { fs.chmodSync(worktrees, 0o755); }
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /\(EACCES\)/);
  assert.match(r.stderr, /Make the git dir writable, then rerun/);
  assert.doesNotMatch(r.stderr, /does not exist/, 'the folder is there');
});

test('a dead temp file a read-only git dir will not give up fails no run: a migrated home exits 0, a fresh one gets the writable refusal', (t) => {
  if (process.getuid && process.getuid() === 0) { t.skip('root ignores file modes'); return; }
  const home = fixture(t);
  const dotgit = path.join(home, '.git');
  const plant = () => fs.writeFileSync(path.join(dotgit, `rstaff-store-migrated.tmp-${deadPid()}`), '{}\n');
  const readOnly = (run) => { fs.chmodSync(dotgit, 0o555); try { return run(); } finally { fs.chmodSync(dotgit, 0o755); } };

  plant();
  const refused = readOnly(() => migrate(home));
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /^lib-backlog: refusing: cannot write \S+rstaff-store-migrated \(EACCES\)/);
  assert.match(refused.stderr, /Make the git dir writable, then rerun; nothing was changed\n$/);
  assert.equal(fs.existsSync(path.join(home, 'var', 'store')), false);

  assert.equal(migrate(home).status, 0);
  plant();
  const r = readOnly(() => migrate(home));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Already migrated /);
  assert.equal(r.stderr, '');
});

test('a dead stage folder that a read-only var/migrate-store keeps fails no already-migrated run', (t) => {
  if (process.getuid && process.getuid() === 0) { t.skip('root ignores file modes'); return; }
  const home = fixture(t);
  assert.equal(migrate(home).status, 0);
  const stages = path.join(home, 'var', 'migrate-store');
  fs.mkdirSync(path.join(stages, deadPid(), 'backlog'), { recursive: true });
  fs.chmodSync(stages, 0o555);
  let r;
  try { r = migrate(home); } finally { fs.chmodSync(stages, 0o755); }
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Already migrated /);
  assert.equal(r.stderr, '');
});

test('a migrated store that will not take its in-tree marker back still exits 0, names the file, and loses its dead stage folder', (t) => {
  if (process.getuid && process.getuid() === 0) { t.skip('root ignores file modes'); return; }
  const home = fixture(t);
  assert.equal(migrate(home).status, 0);
  const store = path.join(home, 'var', 'store');
  const inTree = path.join(store, '.migrated');
  const stages = path.join(home, 'var', 'migrate-store');
  fs.rmSync(inTree);
  fs.mkdirSync(path.join(stages, deadPid(), 'backlog'), { recursive: true });
  fs.chmodSync(store, 0o555);
  let r;
  try { r = migrate(home); } finally { fs.chmodSync(store, 0o755); }
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Already migrated /);
  assert.match(r.stderr, /var\/store\/\.migrated \(EACCES\)/, 'names the file it could not restore');
  assert.equal(fs.existsSync(inTree), false);
  assert.equal(fs.existsSync(stages), false, 'the dead run\'s stage folder is removed all the same');

  const again = migrate(home);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stderr, '');
  assert.ok(fs.existsSync(inTree), 'a writable store gets it back');
});

test('a run cut off after the git-dir marker gets its in-tree marker back and its stage folder removed by the next migrate-store', (t) => {
  const home = fixture(t);
  // The in-tree marker write fails after the git-dir marker is in place.
  const preload = path.join(home, 'fail-in-tree-marker.js');
  fs.writeFileSync(preload, [
    "const fs = require('node:fs');",
    'const write = fs.writeFileSync;',
    'fs.writeFileSync = function (file, ...rest) {',
    "  if (/[\\\\/]\\.migrated\\.tmp-/.test(String(file))) throw Object.assign(new Error('EIO: simulated'), { code: 'EIO' });",
    '  return write.call(this, file, ...rest);',
    '};',
  ].join('\n'));
  const cut = migrate(home, ['-r', preload]);
  assert.equal(cut.status, 1, cut.stdout);
  assert.match(cut.stderr, /EIO: simulated/);
  const gitMarker = path.join(home, '.git', 'rstaff-store-migrated');
  const inTree = path.join(home, 'var', 'store', '.migrated');
  const stages = path.join(home, 'var', 'migrate-store');
  assert.ok(fs.existsSync(gitMarker), 'the git-dir marker was written');
  assert.equal(fs.existsSync(inTree), false, 'the in-tree marker was not');
  assert.equal(fs.readdirSync(stages).length, 1, 'the cut-off run left its stage folder');

  const r = migrate(home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Already migrated /);
  assert.deepEqual(JSON.parse(read(inTree)), JSON.parse(read(gitMarker)), 'the in-tree marker is back, the same record');
  assert.equal(fs.existsSync(stages), false, 'the dead run\'s stage folder is removed');
});

test('a lock temp file left by a killed run is removed by the next migrate-store; a live process\'s is kept', (t) => {
  const home = fixture(t);
  const vardir = path.join(home, 'var');
  fs.mkdirSync(vardir);
  const plant = () => {
    const dead = path.join(vardir, `migrate-store.lock.${deadPid()}`);
    fs.writeFileSync(dead, '12345');
    fs.writeFileSync(path.join(vardir, `migrate-store.lock.${process.pid}`), String(process.pid));
    return dead;
  };
  const temps = () => fs.readdirSync(vardir).filter((name) => name.startsWith('migrate-store.lock'));

  let dead = plant();
  let r = migrate(home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Copied /);
  assert.equal(fs.existsSync(dead), false, 'a migrating run removes it');
  assert.deepEqual(temps(), [`migrate-store.lock.${process.pid}`], 'a live process\'s temp file is left alone');

  dead = plant();
  r = migrate(home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Already migrated /);
  assert.equal(fs.existsSync(dead), false, 'an already-migrated run removes it too');
  assert.deepEqual(temps(), [`migrate-store.lock.${process.pid}`]);
});
