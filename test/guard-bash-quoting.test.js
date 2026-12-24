'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HOOK = path.join(__dirname, '..', 'plugins', 'rstaff', 'hooks', 'guard-bash.js');
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-quoting-'));

function run(command) {
  const input = JSON.stringify({
    hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd,
  });
  const r = spawnSync('node', [HOOK], { input, encoding: 'utf8' });
  return r.stdout.trim();
}
function decision(command) {
  const out = run(command);
  return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : '';
}

const asks = [
  'git push origin main -f',
  'git "push" origin main -f',
  '`git push origin main -f`',
  '`"git" push origin main -f`',
  'git -c a=b push origin main --force',
  'git -c "a=b c" push origin main --force',
];
for (const c of asks) {
  test(`force-push to main asks: ${c}`, () => assert.strictEqual(decision(c), 'ask'));
}
for (const c of ['git -c "a=b c" status', 'echo "push"']) {
  test(`non-push stays quiet: ${c}`, () => assert.strictEqual(run(c), ''));
}
