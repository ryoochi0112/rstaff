'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const SCRIPT = '/usr/bin/script';
const TARGET = 'test/engineer/sample.test.js';

function baseEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NO_COLOR;
  return env;
}

function run(command, args, env) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  assert.equal(result.error, undefined, result.error?.message);
  return result;
}

function assertColourPass(result) {
  const output = `${result.stdout}${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.ok(result.stdout.includes('\u001b'), `expected ESC in stdout, got:\n${result.stdout}`);
}

test('sample test file passes when colour output is forced', t => {
  const forced = run(process.execPath, ['--test', TARGET], { ...baseEnv(), FORCE_COLOR: '1' });
  assertColourPass(forced);

  if (process.platform !== 'darwin' || !fs.existsSync(SCRIPT)) {
    t.diagnostic('skipping TTY run: needs darwin and /usr/bin/script');
    t.skip('colour TTY run needs darwin and /usr/bin/script');
    return;
  }
  const tty = run(SCRIPT, ['-q', '/dev/null', process.execPath, '--test', TARGET], {
    ...baseEnv(),
    TERM: 'xterm-256color'
  });
  assertColourPass(tty);
});
