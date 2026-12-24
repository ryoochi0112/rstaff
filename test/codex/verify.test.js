'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const adapter = path.resolve(__dirname, '../../integrations/codex/rstaff.js');

test('Codex completion requires a passing receipt for the current tree', (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-codex-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const control = path.join(scratch, 'control');
  const cwd = path.join(scratch, 'project');
  fs.mkdirSync(control);
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(control, 'rstaff.json'), '{}');
  fs.writeFileSync(path.join(cwd, 'Makefile'), 'verify: ; @test -f ready\n');
  const env = {
    ...process.env, RSTAFF_HOME: control, RSTAFF_GATE: 'on', TMPDIR: scratch, TEMP: scratch, TMP: scratch,
    GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = spawnSync('git', ['init', '-q', cwd], { encoding: 'utf8', env });
  assert.equal(git.status, 0, git.stderr);
  const sid = 'codex-test';
  const hook = (mode, extra = {}) => {
    const result = spawnSync(process.execPath, [adapter, mode], {
      cwd, env, encoding: 'utf8', input: JSON.stringify({ cwd, session_id: sid, ...extra }),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  };
  const verify = () => spawnSync(process.execPath, [adapter, 'verify', sid], { cwd, env, encoding: 'utf8' });

  assert.deepEqual(hook('baseline'), {});
  assert.deepEqual(hook('stop'), {});
  fs.writeFileSync(path.join(cwd, 'note'), 'unverified change');
  assert.equal(hook('stop').decision, 'block');
  assert.notEqual(verify().status, 0);
  assert.equal(hook('stop').decision, 'block');
  assert.match(hook('stop', { stop_hook_active: true }).systemMessage, /verification still pending/);

  fs.writeFileSync(path.join(cwd, 'ready'), '');
  const pass = verify();
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /rstaff verify PASS/);
  assert.deepEqual(hook('stop'), {});
  fs.appendFileSync(path.join(cwd, 'note'), '\nnew change');
  assert.equal(hook('stop').decision, 'block');
  assert.equal(fs.existsSync(path.join(control, 'var')), false);
  assert.deepEqual(hook('end'), {});
});

test('verify hides gate storage from the project command and uses the primary profile in a linked worktree', (t) => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-codex-')));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const control = path.join(scratch, 'control');
  const cwd = path.join(scratch, 'project');
  const linked = path.join(scratch, 'project-worktrees', 'feature');
  fs.mkdirSync(path.join(control, 'profiles'), { recursive: true });
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(control, 'rstaff.json'), '{}');
  fs.writeFileSync(path.join(cwd, 'Makefile'), 'verify: ; @test -z "$$RSTAFF_GATE_STATE_DIR$$RSTAFF_GATE_OBJECT_DIR"\n');
  const env = { ...process.env, RSTAFF_HOME: control, TMPDIR: scratch, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'],
    ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x'],
    ['worktree', 'add', '-q', '-b', 'feature', linked]]) {
    const git = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(git.status, 0, git.stderr);
  }
  const verify = (dir) => spawnSync(process.execPath, [adapter, 'verify'], { cwd: dir, env, encoding: 'utf8' });
  for (const dir of [cwd, linked]) assert.equal(verify(dir).status, 0, verify(dir).stderr);
  fs.writeFileSync(path.join(control, 'profiles', 'project.md'), '**Verify (DoD):** `false`\n');
  for (const dir of [cwd, linked]) {
    const result = verify(dir);
    assert.notEqual(result.status, 0, 'the project profile must win in ' + dir);
    assert.doesNotMatch(result.stdout, /PASS/);
  }
});
