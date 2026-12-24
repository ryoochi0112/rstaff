'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { parseReview, processRun, locked } = require('../../integrations/codex/workflow');

const cli = path.resolve(__dirname, '../../integrations/codex/rstaff.js');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-workflow-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const product = path.join(dir, 'product');
  const control = path.join(dir, 'control');
  const specDir = path.join(control, 'var/specs/product');
  const bin = path.join(dir, 'bin');
  const calls = path.join(dir, 'calls');
  for (const target of [product, specDir, bin]) fs.mkdirSync(target, { recursive: true });
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, RSTAFF_HOME: control,
    CODEX_FIXTURE_CALLS: calls, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull };
  const run = (exe, args, cwd = product, extra = {}) => spawnSync(exe, args, {
    cwd, env: { ...env, ...extra }, encoding: 'utf8', timeout: 20000,
  });
  for (const args of [['init', '-q', '-b', 'main'], ['config', 'user.name', 'Fixture'],
    ['config', 'user.email', 'fixture@example.invalid']]) assert.equal(run('git', args).status, 0);
  fs.writeFileSync(path.join(product, 'hello.txt'), 'old\n');
  fs.writeFileSync(path.join(product, 'Makefile'), 'verify: ; @test "$$(cat hello.txt)" = new\n');
  assert.equal(run('git', ['add', '.']).status, 0);
  assert.equal(run('git', ['commit', '-qm', 'fixture']).status, 0);
  fs.writeFileSync(path.join(control, 'rstaff.json'), '{}');
  const addPlan = (slug, file = 'hello.txt') => {
    fs.writeFileSync(path.join(specDir, slug + '.md'), 'Change hello.txt to new.\n');
    fs.writeFileSync(path.join(specDir, slug + '.tasks.md'), [
      '# Tasks', 'status: planned', 'impl: codex', '', '| T1 | Greeting | - | pending |', '',
      '## T1: Greeting', '- status: pending', '- deps: -', '- risk: low', '- class: logic',
      '- impl: codex', '- files: ' + file, '- attempts: 0', '- review: -', '- commit: -', '',
    ].join('\n'));
  };
  addPlan('hello');
  const fake = `#!${process.execPath}
const fs = require('node:fs');
const cp = require('node:child_process');
const args = process.argv.slice(2);
const opt = key => args[args.indexOf(key) + 1];
if (args[0] === 'sandbox') {
  const [exe, ...rest] = args.slice(args.indexOf('--') + 1);
  process.exit(cp.spawnSync(exe, rest, { cwd: opt('-C'), stdio: 'inherit' }).status);
}
fs.readFileSync(0);
const mode = opt('-s');
fs.appendFileSync(process.env.CODEX_FIXTURE_CALLS, JSON.stringify({ mode, pid: process.pid, args }) + '\\n');
if (mode === 'workspace-write') {
  fs.writeFileSync('hello.txt', 'new\\n');
  if (process.env.CODEX_FIXTURE_OUTSIDE) fs.writeFileSync('outside.txt', 'outside');
  fs.writeFileSync(opt('-o'), 'done');
} else {
  fs.writeFileSync(opt('-o'), JSON.stringify({
    verify: 'PASS',
    specVerdict: 'PASS',
    qualityVerdict: process.env.CODEX_FIXTURE_BLOCK ? 'BLOCK' : 'PASS',
    findings: process.env.CODEX_FIXTURE_BLOCK ? [{ severity: 'P1', file: 'hello.txt', line: 1, summary: 'Regression' }] : [],
  }));
}
`;
  fs.writeFileSync(path.join(bin, 'codex'), fake, { mode: 0o755 });
  return { dir, env, product, control, specDir, addPlan,
    tree: path.join(dir, 'product-worktrees', 'hello'),
    calls: () => fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse) : [],
    cli: (args, cwd, extra) => run(process.execPath, [cli, ...args], cwd, extra),
    git: (args, cwd) => run('git', args, cwd),
  };
}

test('dispatch previews, parks for configured review, then resumes with an explicit fresh Codex reviewer', (t) => {
  const f = fixture(t);
  const preview = f.cli(['dispatch', 'hello']);
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(JSON.parse(preview.stdout)[0].state, 'planned');
  assert.equal(fs.existsSync(f.tree), false);
  assert.deepEqual(f.calls(), []);

  const parked = f.cli(['dispatch', 'hello', '--run']);
  assert.equal(parked.status, 2, parked.stderr);
  assert.match(JSON.parse(parked.stdout)[0].reason, /awaits claude review/);
  assert.deepEqual(f.calls().map(call => call.mode), ['workspace-write']);
  assert.equal(f.git(['rev-list', '--count', 'HEAD'], f.tree).stdout.trim(), '1');

  const resumed = f.cli(['dispatch', 'hello', '--run', '--codex-review']);
  assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
  assert.equal(JSON.parse(resumed.stdout)[0].state, 'ready_for_review');
  const calls = f.calls();
  assert.deepEqual(calls.map(call => call.mode), ['workspace-write', 'read-only']);
  assert.notEqual(calls[0].pid, calls[1].pid);
  assert.ok(calls.every(call => call.args.includes('--ephemeral') && call.args.includes('--no-read-memories')));
  assert.ok(calls.every(call => !call.args.includes('default')));
  assert.equal(f.git(['rev-list', '--count', 'HEAD'], f.tree).stdout.trim(), '2');
  assert.match(f.git(['log', '-1', '--format=%B'], f.tree).stdout, /rstaff-task: hello\/T1/);
  const ledger = fs.readFileSync(path.join(f.specDir, 'hello.tasks.md'), 'utf8');
  assert.match(ledger, /\| T1 \| Greeting \| - \| done \|/);
  assert.match(ledger, /fresh Codex, explicit host override/);
  assert.equal(fs.readFileSync(path.join(f.product, 'hello.txt'), 'utf8'), 'old\n');

  const whole = f.cli(['review', '--feature', 'hello', '--run'], f.tree);
  assert.equal(whole.status, 0, whole.stderr);
  assert.equal(JSON.parse(whole.stdout).verdict, 'pass');
  assert.equal(f.calls().at(-1).mode, 'read-only');
  const state = path.join(f.control, 'var/review-rounds/product', Buffer.from('feat/hello').toString('hex') + '.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(state, 'utf8')).rounds.map(round => round.mode), ['task', 'whole']);
});

test('dispatch refuses overlapping ledgers and preserves out-of-scope edits without checkpointing', (t) => {
  const f = fixture(t);
  f.addPlan('overlap');
  assert.match(f.cli(['dispatch', 'hello', 'overlap']).stderr, /allowlists overlap/);
  const fail = f.cli(['dispatch', 'hello', '--run', '--codex-review'], undefined, { CODEX_FIXTURE_OUTSIDE: '1' });
  assert.equal(fail.status, 2);
  assert.match(JSON.parse(fail.stdout)[0].reason, /outside T1 allowlist/);
  assert.ok(fs.existsSync(path.join(f.tree, 'outside.txt')));
  assert.equal(f.git(['rev-list', '--count', 'HEAD'], f.tree).stdout.trim(), '1');
  assert.deepEqual(f.calls().map(call => call.mode), ['workspace-write']);
});

test('a blocked fresh review preserves the candidate and does not commit it', (t) => {
  const f = fixture(t);
  const fail = f.cli(['dispatch', 'hello', '--run', '--codex-review'], undefined, { CODEX_FIXTURE_BLOCK: '1' });
  assert.equal(fail.status, 2);
  assert.match(JSON.parse(fail.stdout)[0].reason, /blocked by fresh Codex review/);
  assert.equal(f.git(['rev-list', '--count', 'HEAD'], f.tree).stdout.trim(), '1');
  assert.equal(fs.readFileSync(path.join(f.tree, 'hello.txt'), 'utf8'), 'new\n');
});

test('structured review cannot return PASS with blockers or override a failed verify', () => {
  const pass = { verify: 'PASS', specVerdict: 'PASS', qualityVerdict: 'PASS', findings: [] };
  assert.throws(() => parseReview(JSON.stringify(pass), { pass: false }), /inconsistent/);
  const findings = [{ severity: 'P1', file: 'a', line: 1, summary: 'blocking' }];
  assert.throws(() => parseReview(JSON.stringify({ ...pass, findings }), { pass: true }), /claims PASS/);
});

test('a commit hook that rewrites files can neither land nor be reconciled as reviewed work', (t) => {
  const f = fixture(t);
  const hook = path.join(f.product, '.git/hooks/pre-commit');
  fs.writeFileSync(hook, '#!/bin/sh\necho UNREVIEWED >> hello.txt\ngit add hello.txt\n', { mode: 0o755 });
  const dispatch = (...extra) => {
    const run = f.cli(['dispatch', 'hello', '--run', '--codex-review', ...extra]);
    return { status: run.status, ...JSON.parse(run.stdout)[0] };
  };
  const count = () => f.git(['rev-list', '--count', 'HEAD'], f.tree).stdout.trim();
  assert.equal(dispatch().status, 2);
  assert.equal(count(), '1', 'the altered commit must not reach the branch');
  assert.equal(f.git(['diff', '--cached', '--name-only'], f.tree).stdout, '', 'the index is restored for the next run');

  fs.rmSync(hook);
  fs.writeFileSync(path.join(f.tree, 'hello.txt'), 'never reviewed\n');
  f.git(['commit', '-qam', 'by hand', '-m', 'rstaff-task: hello/T1'], f.tree);
  const forged = dispatch();
  assert.equal(forged.status, 2);
  assert.match(forged.reason, /not the checkpoint that passed its gates/);
  assert.doesNotMatch(fs.readFileSync(path.join(f.specDir, 'hello.tasks.md'), 'utf8'), /- status: done/);
  f.git(['reset', '-q', 'HEAD~1'], f.tree);
  fs.writeFileSync(path.join(f.tree, 'hello.txt'), 'new\n');
  const ok = dispatch();
  assert.equal(ok.state, 'ready_for_review', ok.reason);
  assert.equal(count(), '2');
});

test('--resume-edits adopts inspected edits after a writer failure, and only then', (t) => {
  const f = fixture(t);
  f.cli(['dispatch', 'hello', '--run', '--codex-review'], undefined, { CODEX_FIXTURE_OUTSIDE: '1' });
  const again = (...extra) => JSON.parse(f.cli(['dispatch', 'hello', '--run', '--codex-review', ...extra]).stdout)[0];
  assert.match(again('--resume-edits').reason, /outside T1 allowlist/);
  fs.rmSync(path.join(f.tree, 'outside.txt'));
  assert.match(again().reason, /--resume-edits/);
  const resumed = again('--resume-edits');
  assert.equal(resumed.state, 'ready_for_review', resumed.reason);
  assert.deepEqual(f.calls().map(call => call.mode), ['workspace-write', 'read-only'], 'the writer is not run again');
});

test('--resume-edits refuses edits hidden in a commit the dispatcher did not make', (t) => {
  const f = fixture(t);
  f.cli(['dispatch', 'hello', '--run', '--codex-review'], undefined, { CODEX_FIXTURE_OUTSIDE: '1' });
  f.git(['add', 'outside.txt'], f.tree);
  f.git(['commit', '-qm', 'hidden'], f.tree);
  const result = JSON.parse(f.cli(['dispatch', 'hello', '--run', '--codex-review', '--resume-edits']).stdout)[0];
  assert.match(result.reason, /HEAD moved/);
});

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check, what) => {
  for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(done => setTimeout(done, 50)); }
  assert.fail('timed out waiting for ' + what);
};

test('hangup stops the child and releases the lock', async (t) => {
  const f = fixture(t);
  const pidFile = path.join(f.dir, 'verify.pid');
  fs.writeFileSync(path.join(f.control, 'var/specs/product/main.md'), 'spec');
  fs.mkdirSync(path.join(f.control, 'profiles'));
  fs.writeFileSync(path.join(f.control, 'profiles/product.md'), `**Verify (DoD):** \`echo $$ > ${pidFile}; exec sleep 30\`\n`);
  const args = ['review', '--feature', 'main', '--run'];
  const child = spawn(process.execPath, [cli, ...args], { cwd: f.product, env: f.env, stdio: 'ignore' });
  const closed = new Promise(resolve => child.once('close', resolve));
  await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim(), 'verify to start');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  child.kill('SIGHUP');
  await closed;
  await until(() => !alive(pid), 'the verify child to stop');
  const lock = path.join(f.control, 'var/review-rounds/product', Buffer.from('main').toString('hex') + '.json.codex-lock');
  assert.equal(fs.existsSync(lock), false);
});

test('a lock is reclaimed only when its owner and children are gone', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-lock-test-'));
  const sleeper = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
  t.after(() => {
    try { process.kill(-sleeper.pid, 'SIGKILL'); } catch { /* already gone */ }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const lock = path.join(dir, 'x.lock');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const hold = (pid, child) => {
    fs.rmSync(lock, { recursive: true, force: true });
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'pid'), String(pid));
    if (child) fs.writeFileSync(path.join(lock, 'child-' + child), '');
  };
  hold(process.pid);
  await assert.rejects(locked(lock, () => 'ran'), /already locked/);
  hold(dead, sleeper.pid);
  await assert.rejects(locked(lock, () => 'ran'), /still running/);
  hold(dead, dead);
  assert.equal(await locked(lock, () => 'ran'), 'ran');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a detached descendant holding the output open cannot outlast the command or time limit', async (t) => {
  const script = (wait) => `const c = require('node:child_process').spawn('sleep', ['20'], { detached: true, stdio: 'inherit' });
    console.log(c.pid); c.unref(); setTimeout(() => {}, ${wait});`;
  const started = Date.now();
  const done = await processRun(process.execPath, ['-e', script(0)], { cwd: os.tmpdir(), deadline: Date.now() + 15000 });
  t.after(() => { try { process.kill(Number(done.stdoutTail)); } catch { /* already gone */ } });
  assert.equal(done.code, 0, 'a command that passed is reported as passed');
  await assert.rejects(processRun(process.execPath, ['-e', script(20000).replace("'20'", "'12'")],
    { cwd: os.tmpdir(), deadline: Date.now() + 1000 }), /time limit/);
  assert.ok(Date.now() - started < 9000, 'took ' + (Date.now() - started) + 'ms');
});
