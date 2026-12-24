// --timeout accepts only a positive, finite number of seconds.
'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const delegatePath = path.join(__dirname, '../..', 'plugins', 'rstaff-delegation', 'scripts', 'delegate.js');
const D = require(delegatePath);
const base = ['gemini', 'draft', '--brief', '/dev/null'];
const MSG = [/--timeout/, /positive number of seconds/];

test('a --timeout of 0, abc, -5, empty, Infinity or NaN is refused with a message naming --timeout', () => {
  for (const v of ['0', 'abc', '-5', '', 'Infinity', 'NaN']) {
    assert.throws(() => D.parseCliArgs([...base, '--timeout', v]), (e) => MSG.every((r) => r.test(e.message)), `value ${JSON.stringify(v)}`);
  }
});

test('a trailing --timeout with no value is refused', () => {
  assert.throws(() => D.parseCliArgs([...base, '--timeout']), (e) => MSG.every((r) => r.test(e.message)));
});

test('--timeout 2 parses and resolves to 2000 ms', () => {
  assert.equal(D.parseCliArgs([...base, '--timeout', '2']).timeoutSec, 2);
  assert.equal(D.resolveTimeoutMs({ adapter: 'gemini', mode: 'draft', timeoutSec: 2 }), 2000);
});

test('resolveTimeoutMs refuses a timeoutSec of 0, NaN or -5', () => {
  for (const timeoutSec of [0, NaN, -5]) {
    assert.throws(() => D.resolveTimeoutMs({ adapter: 'gemini', mode: 'draft', timeoutSec }), (e) => MSG.every((r) => r.test(e.message)));
  }
});

test('timeoutMs still works and still wins over timeoutSec', () => {
  assert.equal(D.resolveTimeoutMs({ adapter: 'gemini', mode: 'draft', timeoutMs: 250 }), 250);
  assert.equal(D.resolveTimeoutMs({ adapter: 'gemini', mode: 'draft', timeoutMs: 250, timeoutSec: 0 }), 250);
});

test('the CLI refuses a bad --timeout before spawning anything', () => {
  for (const v of ['0', 'abc', '-5']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timeout-flag-'));
    const bin = path.join(dir, 'bin');
    const marker = path.join(dir, 'marker');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'gemini'), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [delegatePath, ...base, '--timeout', v], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    });
    assert.equal(r.status, 2, `value ${v}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /^\s+at /m, 'no stack trace');
    assert.match(r.stderr, /--timeout/);
    assert.match(r.stderr, /positive number of seconds/);
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(marker), false);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
