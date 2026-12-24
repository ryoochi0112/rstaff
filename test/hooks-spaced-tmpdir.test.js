'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('the hooks tests pass when TMPDIR contains a space', () => {
  const root = path.join(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-spaced tmp-'));
  try {
    const env = { ...process.env, TMPDIR: dir };
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, ['--test', 'test/hooks.test.js'], {
      cwd: root, env, encoding: 'utf8', timeout: 180000,
    });
    assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(-4000));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
