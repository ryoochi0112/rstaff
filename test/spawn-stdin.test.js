// A sync child must read a large stdin from a file, not from spawnSync's `input`.
'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnWithStdin } = require('./fixtures/spawn-stdin.js');

const REPORT = `const fs = require('fs'); const isFile = fs.fstatSync(0).isFile();
  process.stdout.write(JSON.stringify({ isFile, bytes: fs.readFileSync(0).length }));`;
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(`rstaff-stdin-${process.pid}-`));

test('spawnWithStdin feeds the whole input from a regular file and removes it', () => {
  for (const input of ['', 'x'.repeat(200061)]) {
    const r = spawnWithStdin(process.execPath, ['-e', REPORT], { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { isFile: true, bytes: input.length });
  }
  assert.deepEqual(leftovers(), []);
});

test('spawnWithStdin keeps the caller\'s extra pipes and timeout', () => {
  const piped = spawnWithStdin(process.execPath, ['-e', "require('fs').writeSync(3, 'extra')"],
    { input: 'x', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
  assert.equal(piped.output[3], 'extra');
  const killed = spawnWithStdin(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { input: 'x', timeout: 300 });
  assert.equal(killed.signal, 'SIGTERM');
});

// These two files send the large events (70 KB to 1.4 MB).
test('the tests that send large hook events do not use spawnSync input', () => {
  for (const file of ['hooks.test.js', 'maintainer/guard-mutation.test.js']) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.match(source, /spawnWithStdin\(/, `${file} must use the helper`);
    const calls = source.split(/\bspawnSync\(/).slice(1).map((rest) => rest.split(');\n')[0]);
    for (const call of calls) assert.doesNotMatch(call, /\binput\b/, `${file} passes input to spawnSync`);
  }
});
