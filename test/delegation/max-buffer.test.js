'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const route = require('../../plugins/rstaff-delegation/scripts/route.js');

const delegate = path.join(__dirname, '../..', 'plugins', 'rstaff-delegation', 'scripts', 'delegate.js');

// A fake codex that streams `bytes` of command output as JSONL events, then
// reports the turn as completed. codex exec --json streams every event, so a long
// run's stdout is mostly this kind of tool output.
function fakeCodex(t, bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'delegate-max-buffer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'codex-home');
  fs.mkdirSync(bin);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(bin, 'codex'), [
    `#!${process.execPath}`,
    `if (process.argv[2] === '--version') { console.log('codex-cli ${route.CODEX_MIN_VERSION}'); process.exit(0); }`,
    "const chunk = 'x'.repeat(100000);",
    `for (let n = 0; n < ${bytes}; n += chunk.length) {`,
    "  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: chunk } }) + '\\n');",
    '}',
    "console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'codex text' } }));",
    "console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }));",
    '',
  ].join('\n'));
  fs.chmodSync(path.join(bin, 'codex'), 0o755);
  const r = spawnSync(process.execPath, [
    delegate, 'codex', 'execute', '--cwd', dir, '--prompt', 'go', '--usage-log', path.join(dir, 'usage.jsonl'),
  ], {
    encoding: 'utf8', timeout: 30000,
    env: { ...process.env, PATH: `${bin}:${path.dirname(process.execPath)}`, CODEX_HOME: home, RSTAFF_CODEX_HOME: home },
  });
  assert.equal(r.error, undefined);
  return JSON.parse(r.stdout);
}

// Unfinished real runs reached about 2 MiB of stdout, so this run streams twice that:
// a cap that would still kill those runs fails here.
test('codex stdout of 4 MiB that ends in turn.completed is a finished run', (t) => {
  const env = fakeCodex(t, 4 * 1024 * 1024);
  assert.equal(env.timedOut, false, env.stderrTail);
  assert.equal(env.ok, true, env.stderrTail);
  assert.equal(env.text, 'codex text');
});

test('codex stdout over the buffer cap is reported as an overflow, not a timeout or an unfinished run', (t) => {
  const env = fakeCodex(t, 65 * 1024 * 1024);
  assert.equal(env.ok, false);
  assert.equal(env.timedOut, false);
  assert.match(env.stderrTail, /ENOBUFS/);
  assert.doesNotMatch(env.stderrTail, /did not finish/);
});
