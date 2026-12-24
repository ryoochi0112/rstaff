#!/usr/bin/env node
// One verify at a time per machine. `make verify` and `make test` take this slot first, so
// parallel sessions, reviewers and runner jobs queue instead of each starting a full test
// suite at once. The slot belongs to a process id (the calling make): it frees itself when
// that process exits, so a killed run never leaves a stuck lock.
//   node maintainer/verify-slot.js <owner-pid>            take the slot (waits)
//   node maintainer/verify-slot.js --release <owner-pid>  give it back early
// Any fault taking the slot only warns and exits 0: the slot limits load, it is not a gate.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const POLL_MS = 2000;
const NOTE_MS = 60000;

function slotDir(env = process.env) {
  if (env.RSTAFF_VERIFY_SLOT_DIR) return env.RSTAFF_VERIFY_SLOT_DIR;
  // The account's real home, not $HOME: test runs point HOME at a temp folder.
  return path.join(os.userInfo().homedir, '.cache', 'rstaff', 'verify-slot');
}
const validPid = (pid) => Number.isSafeInteger(pid) && pid > 1;
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}
function readOwner(dir) {
  try {
    const owner = JSON.parse(fs.readFileSync(path.join(dir, 'owner.json'), 'utf8'));
    return validPid(owner.pid) ? owner : null;
  } catch (_) {
    return null;
  }
}
// Process ids from `pid` up to the root.
function ancestors(pid) {
  const chain = [];
  for (let p = pid; validPid(p) && chain.length < 64; ) {
    chain.push(p);
    const out = spawnSync('ps', ['-o', 'ppid=', '-p', String(p)], { encoding: 'utf8' });
    if (out.status !== 0) break;
    p = Number(out.stdout.trim());
  }
  return chain;
}
function tryTake(dir, owner) {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  // Write the owner beside the slot, then rename into place: the slot never exists unowned.
  const temp = `${dir}.${process.pid}.tmp`;
  fs.rmSync(temp, { recursive: true, force: true });
  fs.mkdirSync(temp);
  fs.writeFileSync(path.join(temp, 'owner.json'), JSON.stringify(owner));
  try {
    fs.renameSync(temp, dir);
    return true;
  } catch (error) {
    fs.rmSync(temp, { recursive: true, force: true });
    if (error.code === 'ENOTEMPTY' || error.code === 'EEXIST' || error.code === 'EPERM') return false;
    throw error;
  }
}
// Remove the slot only while `pid` still owns it. The rename is the atomic step: two
// waiters clearing one dead owner cannot both win.
function clear(dir, pid) {
  const owner = readOwner(dir);
  if (owner && owner.pid !== pid) return false;
  const gone = `${dir}.${process.pid}.gone`;
  try { fs.renameSync(dir, gone); }
  catch (_) { return false; }
  const moved = readOwner(gone);
  if (moved && moved.pid !== pid) {
    // Lost a race: a new owner took the slot between the read and the rename. Put it back.
    try { fs.renameSync(gone, dir); } catch (_) { /* a third process holds it now */ }
    return false;
  }
  fs.rmSync(gone, { recursive: true, force: true });
  return true;
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function take(pid, { dir = slotDir(), log = (text) => process.stderr.write(`${text}\n`), maxWaitMs, defaultWaitMs = 45 * 60000 } = {}) {
  // Milliseconds, 0 or more; Infinity waits with no limit. Blank or anything else uses the default.
  const raw = process.env.RSTAFF_VERIFY_SLOT_WAIT_MS?.trim();
  const asked = raw ? Number(raw) : defaultWaitMs;
  const limit = maxWaitMs ?? (asked >= 0 ? asked : defaultWaitMs);
  const owner = { pid, cwd: process.cwd(), since: new Date().toISOString() };
  const started = Date.now();
  let noted = 0;
  for (;;) {
    if (tryTake(dir, owner)) return 'taken';
    const holder = readOwner(dir);
    const waited = Date.now() - started;
    const giveUp = (why) => {
      log(`rstaff verify-slot: ${why}; running without the slot`);
      return 'timeout';
    };
    if (!holder || !alive(holder.pid)) {
      // No readable owner: give a writer a moment before treating the slot as abandoned.
      if (!holder) {
        sleep(200);
        if (readOwner(dir)) continue;
      }
      if (clear(dir, holder ? holder.pid : undefined)) continue;
      // An abandoned slot that cannot be removed must not spin or wait forever.
      if (waited >= limit) return giveUp(`cannot clear an abandoned slot at ${dir}`);
      sleep(200);
      continue;
    }
    // A verify started from inside a verify (a test that runs make) shares its parent's slot.
    if (ancestors(pid).includes(holder.pid)) return 'nested';
    if (waited >= limit) return giveUp(`waited ${Math.round(waited / 60000)} min for pid ${holder.pid}`);
    if (!noted || Date.now() - noted >= NOTE_MS) {
      log(`rstaff verify-slot: another verify is running (pid ${holder.pid}, ${holder.cwd}); waiting for it — one at a time keeps this machine cool`);
      noted = Date.now();
    }
    sleep(POLL_MS);
  }
}
function release(pid, { dir = slotDir() } = {}) {
  const owner = readOwner(dir);
  return !!owner && owner.pid === pid && clear(dir, pid);
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const releasing = args[0] === '--release';
    const pid = Number(releasing ? args[1] : args[0]);
    if (!validPid(pid)) throw new Error('usage: verify-slot.js [--release] <owner-pid>');
    if (process.env.RSTAFF_VERIFY_SLOT !== 'off') {
      if (releasing) release(pid);
      else take(pid);
    }
  } catch (error) {
    process.stderr.write(`rstaff verify-slot: ${error.message}; running without the slot\n`);
  }
}

module.exports = { take, release, slotDir, readOwner };
