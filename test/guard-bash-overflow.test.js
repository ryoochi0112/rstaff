'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HOOK = path.join(__dirname, '..', 'plugins', 'rstaff', 'hooks', 'guard-bash.js');
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-overflow-'));
const chain = (n) => 'git ' + '-c a=b '.repeat(n);

function run(command) {
  const input = JSON.stringify({
    hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd,
  });
  const r = spawnSync('node', [HOOK], { input, encoding: 'utf8' });
  assert.equal(r.status, 0);
  return r.stdout.trim();
}

test('a push word in a later segment does not make a 17-option git status ask', () => {
  assert.equal(run(chain(17) + 'status; echo push'), '');
});

test('a 17-option git status with no push word passes', () => {
  assert.equal(run(chain(17) + 'status'), '');
});

test('a 17-option git push asks and names the overflow', () => {
  const out = JSON.parse(run(chain(17) + 'push origin main')).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'ask');
  assert.match(out.permissionDecisionReason, /more than 16 global options/);
});

for (const sep of [';', '|', '&']) {
  test(`a "${sep}" inside a quoted option value keeps the push in the segment`, () => {
    const out = run(chain(16) + `-c "x=a${sep}b" push origin main -f`);
    assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'ask');
  });
}
