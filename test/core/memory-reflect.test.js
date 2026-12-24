'use strict';
// Automatic reflect after each session: the SessionEnd hook returns at once, a
// detached pass writes one journaled entry, and the next session start shows it.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const F = require('./memory-fixture.js');

function sessionEnd(fx, event, extra = {}) {
  const started = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [path.join(F.HOOKS, 'session-end.js')], {
    input: JSON.stringify(event), cwd: event.cwd, encoding: 'utf8', env: F.env(fx, extra), timeout: 10000,
  });
  return { ...r, ms: Number(process.hrtime.bigint() - started) / 1e6 };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

async function waitExit(pid, ms = 20000) {
  const until = Date.now() + ms;
  while (alive(pid)) {
    if (Date.now() > until) throw new Error(`reflect ${pid} still running after ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// A session whose records the fixture labels human or not, with one planted correction.
function session(fx, cwd) {
  const records = [
    F.rec.human('please add a lint step to the build', cwd),
    F.rec.assistant('I added the step after the tests.', cwd),
    F.rec.toolResult('npm run lint: ok', cwd),
    F.rec.human('no, always run the linter before the tests, not after', cwd),
    F.rec.assistant('Moved it before the tests.', cwd),
  ];
  const labels = ['human', 'other', 'other', 'human', 'other'];
  const tx = F.transcript(F.projectDir(fx.userHome, cwd), 'c0ffee00-5555-4444-8888-000000000005', records);
  return { tx, labels, planted: `${tx.session8}:${tx.line(3)}` };
}

test('AC5: the session-end hook returns in 2 s, reflect runs detached, writes one id, and the next session shows it', async (t) => {
  const fx = F.mkFixture(t);
  const cwd = fx.repo('repo-a');
  const { tx, planted } = session(fx, cwd);
  const before = F.journalIds(fx.home);
  const r = sessionEnd(fx, { cwd, transcript_path: tx.file, session_id: 'c0ffee00' }, { FAKE_MODEL_DELAY_MS: '2500' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.ms < 2000, `hook took ${r.ms} ms`);
  const { pid } = JSON.parse(fs.readFileSync(path.join(fx.home, 'var', 'sessions', 'memory-reflect.pid'), 'utf8'));
  assert.ok(alive(pid), 'reflect must still be running after the hook exits');
  await waitExit(pid);
  const fresh = F.journalIds(fx.home).filter((id) => !before.includes(id));
  assert.equal(fresh.length, 1, `journal ids: ${fresh}`);
  const [id] = fresh;
  const added = F.M.journalEntries(fx.home).find((e) => e.id === id).added;
  const entries = F.M.readStore(fx.home).entries.filter((e) => added.includes(e.id));
  assert.ok(entries.some((e) => e.cite.includes(planted)), `no entry cites ${planted}`);
  const out = F.sessionStart(fx, fx.repo('repo-b')).context;
  assert.ok(out.includes(`+${added.length} memories (undo: ${id})`), out);
});

test('AC12b: with the store deleted, session-end reflect creates no store and writes no entry', (t) => {
  const fx = F.mkFixture(t);
  const cwd = fx.repo('repo-a');
  const { tx } = session(fx, cwd);
  fs.rmSync(F.M.storeDir(fx.home), { recursive: true });
  const r = sessionEnd(fx, { cwd, transcript_path: tx.file, session_id: 'c0ffee00' });
  assert.equal(r.status, 0, r.stderr);
  // The reflect pass itself refuses too, if anything starts it.
  const direct = F.cli(fx, ['reflect', '--transcript', tx.file, '--cwd', cwd]);
  assert.equal(direct.status, 0, direct.stderr);
  assert.match(direct.stdout, /nothing written \(memory store missing\)/);
  assert.equal(fs.existsSync(F.M.storeDir(fx.home)), false);
  assert.deepEqual(F.journalIds(fx.home), []);
});

test('session-end starts nothing when memory is off', (t) => {
  const fx = F.mkFixture(t);
  const cwd = fx.repo('repo-a');
  const { tx } = session(fx, cwd);
  const r = sessionEnd(fx, { cwd, transcript_path: tx.file }, { RSTAFF_MEMORY: 'off' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(fx.home, 'var', 'sessions', 'memory-reflect.pid')), false);
});

test('AC9 (reflect): one write, one journal id, readable store, and undo restores it byte for byte', (t) => {
  const fx = F.mkFixture(t);
  const cwd = fx.repo('repo-a');
  F.writeStore(fx.home, [F.entry('m-0001', 'preference', 'Lead every answer with the conclusion.')]);
  const { tx } = session(fx, cwd);
  const snap = F.snapshot(fx.home);
  const before = F.journalIds(fx.home);
  const r = F.cli(fx, ['reflect', '--transcript', tx.file, '--cwd', cwd]);
  assert.equal(r.status, 0, r.stderr);
  const fresh = F.journalIds(fx.home).filter((id) => !before.includes(id));
  assert.equal(fresh.length, 1);
  F.assertReadable(fx.home);
  const u = F.cli(fx, ['undo', fresh[0]]);
  assert.equal(u.status, 0, u.stderr);
  assert.deepEqual(F.snapshot(fx.home), snap);
});
