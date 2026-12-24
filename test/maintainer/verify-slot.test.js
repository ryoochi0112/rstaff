'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const CLI = path.join(ROOT, 'maintainer', 'verify-slot.js');
const { take, release, readOwner } = require(CLI);

function slot(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-verify-slot-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return path.join(base, 'nested', 'slot');
}
function sleeper(t) {
  const child = spawn('sleep', ['30'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  return child;
}
function deadPid() {
  return spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim() | 0;
}
const exited = (child) => new Promise((resolve) => child.on('exit', resolve));
const quiet = { log() {} };
// The command-line tests set the slot's switches themselves; the operator's own must not leak in.
function childEnv(dir, extra = {}) {
  const env = { ...process.env, RSTAFF_VERIFY_SLOT_DIR: dir };
  delete env.RSTAFF_VERIFY_SLOT;
  delete env.RSTAFF_VERIFY_SLOT_WAIT_MS;
  return { ...env, ...extra };
}

test('a free slot is taken and records its owner', (t) => {
  const dir = slot(t);
  assert.equal(take(process.pid, { dir, ...quiet }), 'taken');
  const owner = readOwner(dir);
  assert.equal(owner.pid, process.pid);
  assert.equal(owner.cwd, process.cwd());
});

test('a slot whose owner has exited is taken over', (t) => {
  const dir = slot(t);
  const dead = deadPid();
  assert.equal(take(dead, { dir, ...quiet }), 'taken');
  const other = sleeper(t);
  assert.equal(take(other.pid, { dir, maxWaitMs: 0, ...quiet }), 'taken');
  assert.equal(readOwner(dir).pid, other.pid);
});

test('a slot with a live owner is not taken; the wait limit ends the wait without stealing it', (t) => {
  const dir = slot(t);
  const holder = sleeper(t);
  const waiter = sleeper(t);
  assert.equal(take(holder.pid, { dir, ...quiet }), 'taken');
  const lines = [];
  assert.equal(take(waiter.pid, { dir, maxWaitMs: 0, log: (text) => lines.push(text) }), 'timeout');
  assert.equal(readOwner(dir).pid, holder.pid);
  assert.match(lines.join('\n'), new RegExp(`for pid ${holder.pid}; running without the slot`));
});

test('an abandoned slot that cannot be removed ends at the wait limit instead of spinning', { skip: process.platform !== 'darwin' }, (t) => {
  const dir = slot(t);
  assert.equal(take(deadPid(), { dir, ...quiet }), 'taken');
  assert.equal(spawnSync('chflags', ['uchg', dir]).status, 0);
  try {
    const lines = [];
    const started = Date.now();
    assert.equal(take(process.pid, { dir, maxWaitMs: 600, log: (text) => lines.push(text) }), 'timeout');
    assert.ok(Date.now() - started < 5000, 'the wait limit must end the loop');
    assert.match(lines.join('\n'), /cannot clear an abandoned slot .*; running without the slot/);
  } finally {
    spawnSync('chflags', ['nouchg', dir]);
  }
});

test('the command line waits for a live owner and takes the slot when that owner exits', async (t) => {
  const dir = slot(t);
  const holder = sleeper(t);
  const waiter = sleeper(t);
  assert.equal(take(holder.pid, { dir, ...quiet }), 'taken');
  const cli = spawn(process.execPath, [CLI, String(waiter.pid)], {
    env: childEnv(dir), stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  cli.stderr.on('data', (chunk) => { stderr += chunk; });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(cli.exitCode, null, 'the waiter must still be waiting while the owner lives');
  assert.equal(readOwner(dir).pid, holder.pid);
  holder.kill('SIGKILL');
  await exited(holder);
  assert.equal(await exited(cli), 0);
  assert.equal(readOwner(dir).pid, waiter.pid);
  assert.match(stderr, new RegExp(`another verify is running \\(pid ${holder.pid},`));
});

function takeInChild(dir, pid, { waitEnv, defaultWaitMs }, capMs = 10000) {
  const code = `console.log(require(${JSON.stringify(CLI)}).take(${pid}, `
    + `{ dir: ${JSON.stringify(dir)}, defaultWaitMs: ${defaultWaitMs}, log() {} }))`;
  return spawnSync(process.execPath, ['-e', code], {
    env: childEnv(dir, { RSTAFF_VERIFY_SLOT_WAIT_MS: waitEnv }), encoding: 'utf8', timeout: capMs,
  }).stdout.trim();
}

test('a wait limit that is not a number falls back to the default; a number still overrides the default', (t) => {
  const dir = slot(t);
  const holder = sleeper(t);
  const waiter = sleeper(t);
  assert.equal(take(holder.pid, { dir, ...quiet }), 'taken');
  const notNumbersFallBack = ['abc', '45m', '3600000ms'].map((waitEnv) => ({ waitEnv, defaultWaitMs: 0 }));
  const numberBeatsHourDefault = { waitEnv: '0', defaultWaitMs: 3600000 };
  for (const run of [...notNumbersFallBack, numberBeatsHourDefault]) {
    assert.equal(takeInChild(dir, waiter.pid, run), 'timeout', `RSTAFF_VERIFY_SLOT_WAIT_MS=${run.waitEnv}`);
  }
  assert.equal(readOwner(dir).pid, holder.pid);
});

test('a blank wait limit uses the default; Infinity waits with no limit', (t) => {
  const dir = slot(t);
  const holder = sleeper(t);
  const waiter = sleeper(t);
  assert.equal(take(holder.pid, { dir, ...quiet }), 'taken');
  const blankUsesHourDefault = [' ', '\t'].map((waitEnv) => ({ waitEnv, defaultWaitMs: 3600000 }));
  const infinityBeatsZeroDefault = { waitEnv: 'Infinity', defaultWaitMs: 0 };
  for (const run of [...blankUsesHourDefault, infinityBeatsZeroDefault]) {
    // Still waiting when the 2 s cap kills the child: it printed no result.
    assert.equal(takeInChild(dir, waiter.pid, run, 2000), '', `RSTAFF_VERIFY_SLOT_WAIT_MS=${JSON.stringify(run.waitEnv)}`);
  }
  assert.equal(readOwner(dir).pid, holder.pid);
});

test('a verify started from inside the owner shares the slot instead of waiting on itself', (t) => {
  const dir = slot(t);
  assert.equal(take(process.pid, { dir, ...quiet }), 'taken');
  const child = sleeper(t);
  assert.equal(take(child.pid, { dir, maxWaitMs: 0, ...quiet }), 'nested');
  assert.equal(readOwner(dir).pid, process.pid);
});

test('only the owner releases the slot', (t) => {
  const dir = slot(t);
  const other = sleeper(t);
  assert.equal(take(process.pid, { dir, ...quiet }), 'taken');
  assert.equal(release(other.pid, { dir }), false);
  assert.equal(readOwner(dir).pid, process.pid);
  assert.equal(release(process.pid, { dir }), true);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(take(other.pid, { dir, maxWaitMs: 0, ...quiet }), 'taken');
});

test('the command line never fails the build: bad input and RSTAFF_VERIFY_SLOT=off exit 0', (t) => {
  const dir = slot(t);
  const run = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], {
    env: childEnv(dir, env), encoding: 'utf8',
  });
  const bad = run(['not-a-pid']);
  assert.equal(bad.status, 0);
  assert.match(bad.stderr, /running without the slot/);
  const off = run([String(process.pid)], { RSTAFF_VERIFY_SLOT: 'off' });
  assert.equal(off.status, 0);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(run([String(process.pid)]).status, 0);
  assert.equal(readOwner(dir).pid, process.pid);
  assert.equal(run(['--release', String(process.pid)]).status, 0);
  assert.equal(fs.existsSync(dir), false);
});

test('make verify and make test take the slot first, release it last, and cap test processes', () => {
  const makefile = fs.readFileSync(path.join(ROOT, 'Makefile'), 'utf8');
  const recipe = (target) => makefile.split(new RegExp(`^${target}:\\n`, 'm'))[1].split(/\n(?!\t)/)[0].split('\n');
  for (const target of ['verify', 'test']) {
    const lines = recipe(target);
    assert.match(lines[0], /^\t@node maintainer\/verify-slot\.js \$\$PPID \|\| true$/, target);
    assert.match(lines.at(-1), /^\t@node maintainer\/verify-slot\.js --release \$\$PPID \|\| true$/, target);
    const suite = lines.find((line) => line.includes("'test/**/*.test.js'"));
    assert.match(suite, /node --test --test-concurrency=\$\(TEST_JOBS\) /, target);
  }
  assert.match(recipe('core-only').join('\n'), /node --test --test-concurrency=\$\(TEST_JOBS\) /);
  assert.match(makefile, /^TEST_JOBS \?= [1-9]\d*$/m);
});
