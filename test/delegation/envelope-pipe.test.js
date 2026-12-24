'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const route = require('../../plugins/rstaff-delegation/scripts/route.js');

const delegate = path.join(__dirname, '../..', 'plugins', 'rstaff-delegation', 'scripts', 'delegate.js');
const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

// A pipe holds 64 KiB on macOS. The reader sleeps before it reads, so the
// envelope cannot fit in the pipe while delegate.js is still running.
test('an envelope larger than the pipe buffer reaches a slow reader whole', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'delegate-envelope-pipe-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'codex-home');
  fs.mkdirSync(bin);
  fs.mkdirSync(home);
  const answer = 'y'.repeat(300 * 1024);
  fs.writeFileSync(path.join(bin, 'codex'), [
    `#!${process.execPath}`,
    `if (process.argv[2] === '--version') { console.log('codex-cli ${route.CODEX_MIN_VERSION}'); process.exit(0); }`,
    `console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'y'.repeat(${answer.length}) } }));`,
    "console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }));",
    '',
  ].join('\n'));
  fs.chmodSync(path.join(bin, 'codex'), 0o755);

  const cmd = [
    process.execPath, delegate, 'codex', 'execute', '--cwd', dir, '--prompt', 'go',
    '--usage-log', path.join(dir, 'usage.jsonl'),
  ].map(quote).join(' ');
  const r = spawnSync('/bin/sh', ['-c', `${cmd} | (sleep 1; cat)`], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, PATH: `${bin}:${path.dirname(process.execPath)}:/bin:/usr/bin`, CODEX_HOME: home, RSTAFF_CODEX_HOME: home },
  });
  assert.equal(r.error, undefined);
  assert.ok(r.stdout.length > 64 * 1024, `stdout was ${r.stdout.length} bytes`);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, true, env.stderrTail);
  assert.equal(env.text, answer);
  assert.equal(r.stderr, '', 'a finished codex run writes nothing to stderr');
});
