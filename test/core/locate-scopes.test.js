'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const CORE = process.env.RSTAFF_CORE_ROOT || path.resolve(__dirname, '../../plugins/rstaff');
const script = path.join(CORE, 'scripts/locate.js');
const { locate } = require(script);

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-scopes-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const configDir = path.join(root, 'config');
  const project = path.join(root, 'project');
  const installed = path.join(root, 'cache', 'target');
  fs.mkdirSync(path.join(configDir, 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  fs.mkdirSync(installed, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ plugins: { 'target@rstaff': [{ installPath: installed }] } }));
  const write = (dir, file, value) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file),
      typeof value === 'string' ? value : JSON.stringify(value));
  };
  const flag = value => ({ enabledPlugins: { 'target@rstaff': value } });
  const local = v => write(path.join(project, '.claude'), 'settings.local.json', v);
  const proj = v => write(path.join(project, '.claude'), 'settings.json', v);
  const user = v => write(configDir, 'settings.json', v);
  const run = (extraEnv = {}, cwd = project) => {
    const env = { ...process.env, CLAUDE_CONFIG_DIR: configDir, ...extraEnv };
    for (const k of Object.keys(extraEnv)) if (extraEnv[k] === undefined) delete env[k];
    if (!('CLAUDE_PROJECT_DIR' in extraEnv)) delete env.CLAUDE_PROJECT_DIR;
    return spawnSync(process.execPath, [script, 'target'], { env, cwd, encoding: 'utf8' });
  };
  return { root, configDir, project, installed, flag, local, proj, user, run, write };
}

function assertHit(r, f) {
  assert.equal(r.status, 0);
  assert.equal(r.stdout, f.installed + '\n');
  assert.equal(r.stderr, '');
}
function assertMiss(r) {
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
}

test('false only in project settings.json makes the CLI exit 1 silently', t => {
  const f = fixture(t);
  assertHit(f.run(), f);
  f.proj(f.flag(false));
  assertMiss(f.run());
  f.proj(f.flag(true));
  assertHit(f.run(), f);
});

test('false only in project settings.local.json makes the CLI exit 1 silently', t => {
  const f = fixture(t);
  f.local(f.flag(false));
  assertMiss(f.run());
  f.local({});
  assertHit(f.run(), f);
});

test('local true beats project false', t => {
  const f = fixture(t);
  f.proj(f.flag(false));
  f.local(f.flag(true));
  assertHit(f.run(), f);
});

test('project true beats user false', t => {
  const f = fixture(t);
  f.user(f.flag(false));
  assertMiss(f.run());
  f.proj(f.flag(true));
  assertHit(f.run(), f);
});

test('local false beats project true', t => {
  const f = fixture(t);
  f.proj(f.flag(true));
  f.local(f.flag(false));
  assertMiss(f.run());
});

test('user false still disables when project layers have no opinion', t => {
  const f = fixture(t);
  f.user(f.flag(false));
  f.proj(f.flag('no'));
  f.local({ enabledPlugins: {} });
  assertMiss(f.run());
});

test('CLAUDE_PROJECT_DIR is used instead of cwd when set', t => {
  const f = fixture(t);
  const other = path.join(f.root, 'other');
  fs.mkdirSync(other);
  f.proj(f.flag(false));
  assertMiss(f.run());
  assertHit(f.run({}, other), f);
  assertHit(f.run({ CLAUDE_PROJECT_DIR: other }), f);
  assertMiss(f.run({ CLAUDE_PROJECT_DIR: f.project }, other));
  assertMiss(f.run({ CLAUDE_PROJECT_DIR: '' }));
});

test('broken JSON or wrong shape in project files still resolves', t => {
  const f = fixture(t);
  for (const value of ['{broken', 'null', '[]', '{"enabledPlugins":null}',
    '{"enabledPlugins":"x"}', '{"enabledPlugins":[false]}', '{"enabledPlugins":{"target@rstaff":"false"}}']) {
    f.proj(value);
    f.local(value);
    assertHit(f.run(), f);
  }
});

test('in-process projectDir option reads the project layers', t => {
  const f = fixture(t);
  const env = process.env.CLAUDE_PROJECT_DIR;
  delete process.env.CLAUDE_PROJECT_DIR;
  t.after(() => { if (env !== undefined) process.env.CLAUDE_PROJECT_DIR = env; });
  const opts = { configDir: f.configDir, selfRoot: path.join(f.root, 'plugins', 'rstaff'), projectDir: f.project };
  assert.equal(locate('target', opts), f.installed);
  f.local(f.flag(false));
  assert.equal(locate('target', opts), null);
});

test('disabled plugin with a sibling dev checkout resolves to the sibling', t => {
  const f = fixture(t);
  const selfRoot = path.join(f.root, 'plugins', 'rstaff');
  const sibling = path.join(f.root, 'plugins', 'target');
  fs.mkdirSync(selfRoot, { recursive: true });
  fs.mkdirSync(path.join(sibling, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(sibling, '.claude-plugin', 'plugin.json'), '{}');
  f.local(f.flag(false));
  const env = process.env.CLAUDE_PROJECT_DIR;
  delete process.env.CLAUDE_PROJECT_DIR;
  t.after(() => { if (env !== undefined) process.env.CLAUDE_PROJECT_DIR = env; });
  assert.equal(locate('target', { configDir: f.configDir, selfRoot, projectDir: f.project }), sibling);
});
