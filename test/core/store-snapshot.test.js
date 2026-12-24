'use strict';
// store-snapshot hook: before each Bash call it copies a changed var/store/ into
// a generation folder in the git dir, so a store a command removed can be copied
// back. Run as Claude Code runs it: a child process with a JSON event on stdin.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const CORE = process.env.RSTAFF_CORE_ROOT || path.resolve(__dirname, '../../plugins/rstaff');
const HOOK = path.join(CORE, 'hooks', 'store-snapshot.js');
const B = require(path.join(CORE, 'scripts', 'lib-backlog.js'));

const GIT_ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
function bash(dir, command) {
  const r = spawnSync('bash', ['-c', command], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, `${command}: ${r.stderr}`);
}
function tmpdir(t, tag) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `rstaff-snap-${tag}-`)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function writeStore(home) {
  const store = path.join(home, 'var', 'store');
  fs.mkdirSync(path.join(store, 'backlog'), { recursive: true });
  fs.mkdirSync(path.join(store, 'roadmaps'), { recursive: true });
  fs.writeFileSync(path.join(store, 'backlog', 'demo.md'), '# Backlog — demo\n\n## DEMO-1: one\n- status: open\n');
  fs.writeFileSync(path.join(store, 'backlog', 'other.md'), '# Backlog — other\n');
  fs.writeFileSync(path.join(store, 'roadmaps', 'demo.md'), '# Roadmap — demo\n');
  fs.writeFileSync(path.join(store, '.migrated'), '{"from":null,"at":"2026-11-25T00:00:00.000Z"}\n');
}
// A control repo with a migrated store: rstaff.json committed, var/ ignored.
function fixture(t) {
  const home = tmpdir(t, 'home');
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}\n');
  fs.writeFileSync(path.join(home, '.gitignore'), 'var/\n');
  git(home, 'init', '-q', '-b', 'main');
  git(home, 'add', '-A');
  git(home, 'commit', '-q', '-m', 'init');
  writeStore(home);
  fs.writeFileSync(path.join(git(home, 'rev-parse', '--absolute-git-dir'), 'rstaff-store-migrated'), '{"from":null,"at":"2026-11-25T00:00:00.000Z"}\n');
  return home;
}
function runHook(home, { cwd = home } = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd }),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: os.tmpdir(), RSTAFF_HOME: home },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '', 'the hook never writes a decision');
  return r;
}
const snapRoot = (home) => path.join(git(home, 'rev-parse', '--absolute-git-dir'), 'rstaff-store-snapshots');
const gens = (home) => {
  const root = snapRoot(home);
  return fs.existsSync(root) ? fs.readdirSync(root).filter((n) => n !== 'latest.json' && !n.startsWith('.')).sort() : [];
};
// relpath -> sha256 of every regular file under dir.
function tree(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else out[r] = crypto.createHash('sha256').update(fs.readFileSync(path.join(d, e.name))).digest('hex');
    }
  };
  walk(dir, '');
  return out;
}
const store = (home) => path.join(home, 'var', 'store');
// The first way back the store-lost message names, as the operator would paste it.
const restoreCommand = (problem) => problem.match(/run (mkdir -p '[^']+' && rsync -a --ignore-existing '[^']+' '[^']+')/)[1];

test('the first call copies the store into one generation, byte for byte', (t) => {
  const home = fixture(t);
  runHook(home);
  const [gen, ...rest] = gens(home);
  assert.deepEqual(rest, []);
  assert.deepEqual(tree(path.join(snapRoot(home), gen)), tree(store(home)));
  assert.equal(Object.keys(tree(store(home))).length, 4);
});

test('an unchanged store adds no generation and writes nothing', (t) => {
  const home = fixture(t);
  runHook(home);
  const root = snapRoot(home);
  const before = fs.readdirSync(root).map((n) => [n, fs.statSync(path.join(root, n), { bigint: true }).mtimeNs]);
  runHook(home);
  runHook(home);
  assert.deepEqual(fs.readdirSync(root).map((n) => [n, fs.statSync(path.join(root, n), { bigint: true }).mtimeNs]), before);
});

test('a changed file adds a generation; the older one keeps the old content', (t) => {
  const home = fixture(t);
  runHook(home);
  const old = tree(store(home));
  fs.appendFileSync(path.join(store(home), 'backlog', 'demo.md'), '\n## DEMO-2: two\n');
  runHook(home);
  const [first, second] = gens(home);
  assert.equal(gens(home).length, 2);
  assert.deepEqual(tree(path.join(snapRoot(home), first)), old);
  assert.deepEqual(tree(path.join(snapRoot(home), second)), tree(store(home)));
});

for (const command of ['git stash -a -q', 'rm -rf "$(git rev-parse --show-toplevel)/var/store"']) {
  test(`after \`${command}\` the next call adds nothing and the way back the store-lost message names restores it`, (t) => {
    const home = fixture(t);
    runHook(home);
    const before = tree(store(home));
    const kept = gens(home);
    bash(home, command);
    assert.equal(fs.existsSync(store(home)), false, 'the command removed the store');
    runHook(home);
    assert.deepEqual(gens(home), kept, 'a lost store never becomes a generation');
    const problem = B.storeProblem(home);
    assert.match(problem, /Ways back, first to last: 1\) copy back the newest snapshot/);
    assert.match(problem, /2\) if git stash -a or -u took it/);
    const restore = restoreCommand(problem);
    assert.ok(restore.includes(path.join(snapRoot(home), kept[0])), restore);
    bash(home, restore);
    assert.deepEqual(tree(store(home)), before);
    assert.equal(B.storeProblem(home), null);
  });
}

test('a store whose backlog/ is gone writes nothing, so the newest generation stays whole', (t) => {
  const home = fixture(t);
  runHook(home);
  const kept = gens(home);
  const latest = fs.readFileSync(path.join(snapRoot(home), 'latest.json'), 'utf8');
  fs.rmSync(path.join(store(home), 'backlog'), { recursive: true });
  runHook(home);
  assert.deepEqual(gens(home), kept);
  assert.equal(fs.readFileSync(path.join(snapRoot(home), 'latest.json'), 'utf8'), latest);
});

test('a store that lost one file still snapshots; the previous generation still holds the file', (t) => {
  const home = fixture(t);
  runHook(home);
  const lost = path.join(store(home), 'roadmaps', 'demo.md');
  const content = fs.readFileSync(lost);
  fs.rmSync(lost);
  runHook(home);
  const [first, second] = gens(home);
  assert.equal(gens(home).length, 2);
  assert.equal(fs.existsSync(path.join(snapRoot(home), second, 'roadmaps', 'demo.md')), false);
  assert.deepEqual(fs.readFileSync(path.join(snapRoot(home), first, 'roadmaps', 'demo.md')), content);
});

test('retention keeps exactly the newest 30 generations', (t) => {
  const home = fixture(t);
  const seen = [];
  for (let i = 0; i < 33; i++) {
    fs.writeFileSync(path.join(store(home), 'backlog', 'demo.md'), `# change ${'x'.repeat(i)}\n`);
    runHook(home);
    seen.push(...gens(home).filter((g) => !seen.includes(g)));
  }
  assert.equal(seen.length, 33);
  assert.deepEqual(gens(home), seen.slice(-30));
});

test('a .tmp- leftover older than an hour is removed with the next generation; a fresh one stays', (t) => {
  const home = fixture(t);
  runHook(home);
  const root = snapRoot(home);
  const stale = path.join(root, '.tmp-killed-run');
  const fresh = path.join(root, '.tmp-live-run');
  fs.mkdirSync(path.join(stale, 'backlog'), { recursive: true });
  fs.mkdirSync(fresh);
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  fs.utimesSync(stale, old, old);
  fs.appendFileSync(path.join(store(home), 'backlog', 'demo.md'), 'more\n');
  runHook(home);
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(fresh), true);
});

test('a linked worktree home writes under its own git dir', (t) => {
  const main = fixture(t);
  const wt = path.join(tmpdir(t, 'wt'), 'linked');
  git(main, 'worktree', 'add', '-q', '-b', 'side', wt);
  assert.equal(fs.statSync(path.join(wt, '.git')).isFile(), true);
  writeStore(wt);
  runHook(wt, { cwd: wt });
  const own = snapRoot(wt);
  assert.notEqual(own, snapRoot(main));
  assert.equal(gens(wt).length, 1);
  assert.deepEqual(tree(path.join(own, gens(wt)[0])), tree(store(wt)));
  assert.equal(fs.existsSync(snapRoot(main)), false, 'the main checkout is untouched');
});

test('a home with no git dir is skipped silently', (t) => {
  const home = tmpdir(t, 'nogit');
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}\n');
  writeStore(home);
  const r = runHook(home);
  assert.equal(r.stderr, '');
  assert.deepEqual(fs.readdirSync(home).sort(), ['rstaff.json', 'var']);
});

test('an unreadable store fails open: exit 0, no output, one warning, no generation', { skip: process.getuid && process.getuid() === 0 }, (t) => {
  const home = fixture(t);
  const roadmaps = path.join(store(home), 'roadmaps');
  fs.chmodSync(roadmaps, 0o000);
  let r;
  try { r = runHook(home); } finally { fs.chmodSync(roadmaps, 0o755); }
  assert.match(r.stderr, /^rstaff: store snapshot skipped: EACCES\n$/);
  assert.deepEqual(gens(home), []);
});

test('every ticket file deleted with the folders left is snapshotted like any change; the previous generation still holds the tickets', (t) => {
  const home = fixture(t);
  runHook(home);
  const before = tree(store(home));
  bash(home, 'find var/store/backlog -type f -delete');
  runHook(home);
  const [first, second] = gens(home);
  assert.equal(gens(home).length, 2);
  assert.deepEqual(fs.readdirSync(path.join(snapRoot(home), second, 'backlog')), []);
  assert.deepEqual(tree(path.join(snapRoot(home), first)), before);
});

test('a library that fails to load is one warning and exit 0', (t) => {
  const root = tmpdir(t, 'core');
  fs.cpSync(CORE, root, { recursive: true });
  fs.appendFileSync(path.join(root, 'scripts', 'lib-backlog.js'), '\n)(junk\n');
  const r = spawnSync(process.execPath, [path.join(root, 'hooks', 'store-snapshot.js')], { input: '{}', encoding: 'utf8', env: { PATH: process.env.PATH, HOME: os.tmpdir(), RSTAFF_HOME: fixture(t) } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^rstaff: store snapshot skipped: .+\n$/);
});

test('an empty backlog/ is copied, so the printed way back brings it back', (t) => {
  const home = fixture(t);
  for (const f of ['demo.md', 'other.md']) fs.rmSync(path.join(store(home), 'backlog', f));
  assert.equal(B.storeProblem(home), null);
  runHook(home);
  assert.equal(fs.statSync(path.join(snapRoot(home), gens(home)[0], 'backlog')).isDirectory(), true);
  bash(home, 'rm -rf var');
  bash(home, restoreCommand(B.storeProblem(home)));
  assert.equal(B.storeProblem(home), null);
});

test('the printed way back keeps a file written after the loss and brings back only what is missing', (t) => {
  const home = fixture(t);
  const memory = path.join(store(home), 'memory', 'memory.md');
  fs.mkdirSync(path.dirname(memory), { recursive: true });
  fs.writeFileSync(memory, 'BEFORE loss\n');
  runHook(home);
  const tickets = fs.readFileSync(path.join(store(home), 'backlog', 'demo.md'), 'utf8');
  fs.rmSync(path.join(store(home), 'backlog'), { recursive: true });
  fs.appendFileSync(memory, 'AFTER loss\n');
  runHook(home);
  bash(home, restoreCommand(B.storeProblem(home)));
  assert.equal(fs.readFileSync(memory, 'utf8'), 'BEFORE loss\nAFTER loss\n');
  assert.equal(fs.readFileSync(path.join(store(home), 'backlog', 'demo.md'), 'utf8'), tickets);
  assert.equal(B.storeProblem(home), null);
});

test('with two generations the printed way back names the newest one', (t) => {
  const home = fixture(t);
  runHook(home);
  fs.appendFileSync(path.join(store(home), 'backlog', 'demo.md'), '\n## DEMO-2: two\n');
  runHook(home);
  const newest = tree(store(home));
  const [, second] = gens(home);
  bash(home, 'rm -rf var');
  const restore = restoreCommand(B.storeProblem(home));
  assert.ok(restore.includes(`${path.join(snapRoot(home), second)}/`), restore);
  bash(home, restore);
  assert.deepEqual(tree(store(home)), newest);
});

test('an edit that keeps the file size still adds a generation', (t) => {
  const home = fixture(t);
  const file = path.join(store(home), 'backlog', 'other.md');
  runHook(home);
  const size = fs.statSync(file).size;
  fs.writeFileSync(file, '# Backlog — OTHER\n');
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
  assert.equal(fs.statSync(file).size, size);
  runHook(home);
  assert.equal(gens(home).length, 2);
  assert.deepEqual(tree(path.join(snapRoot(home), gens(home)[1])), tree(store(home)));
});
