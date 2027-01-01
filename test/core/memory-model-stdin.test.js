// The model command must read its request from a file, not from spawnSync's `input`:
// on macOS a command blocked in read() can miss the end of a large `input`.
'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { M } = require('./memory-fixture.js');

const REPORT = `const fs = require('fs'); const isFile = fs.fstatSync(0).isFile();
const request = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify([{ isFile, size: request.text.length, left: fs.readdirSync(process.env.TMPDIR) }]));`;

function world(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-model-stdin-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(tmp);
  const script = path.join(root, 'report.js');
  fs.writeFileSync(script, REPORT);
  const before = process.env.TMPDIR;
  t.after(() => { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before; });
  process.env.TMPDIR = tmp;
  return { tmp, env: { ...process.env, RSTAFF_MEMORY_MODEL_CMD: `"${process.execPath}" "${script}"` } };
}

test('callModel feeds the whole request from a file already gone when the command runs', (t) => {
  const { tmp, env } = world(t);
  const reply = M.callModel({ mode: 'extract', text: 'x'.repeat(200000) }, { env });
  assert.equal(reply.ok, true, reply.why);
  assert.deepEqual(reply.value, [{ isFile: true, size: 200000, left: [] }]);
  assert.deepEqual(fs.readdirSync(tmp), []);
});

test('callModel reports a request it cannot write instead of throwing', (t) => {
  const { tmp, env } = world(t);
  process.env.TMPDIR = path.join(tmp, 'missing');
  const reply = M.callModel({ mode: 'extract', text: 'x' }, { env });
  assert.equal(reply.ok, false);
  assert.match(reply.why, /^model call failed: ENOENT/);
});

test('callModel never holds request text in a file that still has a name', (t) => {
  const { tmp, env } = world(t);
  const named = [];
  for (const name of ['writeFileSync', 'writeSync']) {
    const write = fs[name];
    t.mock.method(fs, name, (...args) => {
      const result = write(...args);
      for (const at of fs.readdirSync(tmp, { recursive: true })) {
        const file = path.join(tmp, at);
        if (fs.statSync(file).size && fs.statSync(file).isFile()) named.push(at);
      }
      return result;
    });
  }
  assert.equal(M.callModel({ mode: 'extract', text: 'x'.repeat(200000) }, { env }).ok, true);
  assert.ok(fs.writeFileSync.mock.callCount() + fs.writeSync.mock.callCount() > 0, 'the write was observed');
  assert.deepEqual(named, []);
});

test('callModel finishes a request the disk takes in pieces, and closes its file', (t) => {
  const { env } = world(t);
  const write = fs.writeSync;
  const spy = t.mock.method(fs, 'writeSync', (fd, bytes, at, length, position) => write(fd, bytes, at, Math.min(length, 7777), position));
  const close = t.mock.method(fs, 'closeSync');
  const reply = M.callModel({ mode: 'extract', text: 'x'.repeat(200000) }, { env });
  assert.equal(reply.value && reply.value[0].size, 200000, reply.why);
  const fd = spy.mock.calls[0].arguments[0];
  assert.ok(close.mock.calls.some((call) => call.arguments[0] === fd), 'the request file is closed');
});
