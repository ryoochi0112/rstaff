'use strict';
// The rstaff source checkout and the control repo (RSTAFF_HOME) can be two folders:
// the public repo carries no rstaff.json, so its maintainer keeps the data elsewhere.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const MARKER = '{"rstaff":"control-repo"}\n';

function write(root, file, text) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
}

// A source checkout next to a data home, with a fake user home and stub CLIs.
function fixture(t, { sourceMarker = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-separate-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const data = path.join(root, 'data');
  const user = path.join(root, 'user');
  for (const dir of ['.claude-plugin', 'install', 'maintainer', 'plugins']) {
    fs.cpSync(path.join(ROOT, dir), path.join(source, dir), { recursive: true });
  }
  if (sourceMarker) write(source, 'rstaff.json', MARKER);
  write(data, 'rstaff.json', MARKER);
  fs.mkdirSync(user);
  const bin = path.join(root, 'bin');
  for (const name of ['claude', 'gemini']) {
    write(bin, name, '#!/bin/sh\nexit 0\n');
    fs.chmodSync(path.join(bin, name), 0o755);
  }
  const settings = path.join(user, '.claude', 'settings.json');
  const env = extra => ({
    PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: user, SHELL: '/bin/sh', ...extra,
  });
  const install = (extra, args = ['--install']) => spawnSync('/bin/bash', [path.join(source, 'install', 'install-apply.sh'), ...args], {
    encoding: 'utf8', cwd: source, env: env(extra),
  });
  const setHome = home => write(user, '.claude/settings.json', JSON.stringify({ model: 'x', env: { RSTAFF_HOME: home } }));
  const homeInSettings = () => JSON.parse(fs.readFileSync(settings, 'utf8')).env.RSTAFF_HOME;
  const profile = () => fs.existsSync(path.join(user, '.profile')) ? fs.readFileSync(path.join(user, '.profile'), 'utf8') : '';
  // The installed core is an old version, so a drift check that runs reports it.
  const installedOld = () => write(user, '.claude/plugins/installed_plugins.json',
    JSON.stringify({ version: 2, plugins: { 'rstaff@rstaff': [{ version: '0.0.1', installPath: '/x' }] } }));
  const marketplace = record => write(user, '.claude/plugins/known_marketplaces.json', JSON.stringify({ rstaff: record }));
  return { root, source, data, user, settings, env, install, setHome, homeInSettings, profile, installedOld, marketplace };
}
const out = r => r.stdout + r.stderr;

for (const sourceMarker of [false, true]) {
  test(`--install keeps a valid RSTAFF_HOME in settings.json (source ${sourceMarker ? 'with' : 'without'} rstaff.json)`, t => {
    const f = fixture(t, { sourceMarker });
    f.setHome(f.data);
    const before = fs.readFileSync(f.settings, 'utf8');
    const r = f.install();
    assert.equal(r.status, 0, out(r));
    assert.equal(fs.readFileSync(f.settings, 'utf8'), before);
    assert.ok(f.profile().includes(`export RSTAFF_HOME="${f.data}"`), f.profile());
    assert.ok(fs.existsSync(path.join(f.data, 'var', 'sessions')));
    assert.ok(!fs.existsSync(path.join(f.source, 'var')) && !fs.existsSync(path.join(f.source, 'profiles')));
  });
}

test('--install takes a valid RSTAFF_HOME from the environment when settings.json has none or a dead one', t => {
  const f = fixture(t);
  const fresh = f.install({ RSTAFF_HOME: f.data });
  assert.equal(fresh.status, 0, out(fresh));
  assert.equal(f.homeInSettings(), f.data);
  f.setHome(path.join(f.root, 'gone'));
  const dead = f.install({ RSTAFF_HOME: f.data });
  assert.equal(dead.status, 0, out(dead));
  assert.equal(f.homeInSettings(), f.data);
});

test('--install still uses a source checkout that is a control repo when no other home is set', t => {
  const f = fixture(t, { sourceMarker: true });
  const r = f.install();
  assert.equal(r.status, 0, out(r));
  assert.equal(f.homeInSettings(), f.source);
  assert.ok(fs.existsSync(path.join(f.source, 'profiles')));
});

test('--install with no control repo anywhere sets no RSTAFF_HOME and names /rstaff:setup', t => {
  const f = fixture(t);
  const r = f.install();
  assert.equal(r.status, 0, out(r));
  assert.ok(!fs.existsSync(f.settings));
  assert.equal(f.profile(), '');
  assert.match(r.stderr, /no control repo.*\/rstaff:setup/);
  assert.ok(!fs.existsSync(path.join(f.source, 'var')));
});

test('--set-home writes the data home, never a source checkout that is not a control repo', t => {
  const f = fixture(t);
  const none = f.install({}, ['--set-home']);
  assert.equal(none.status, 0, out(none));
  assert.equal(f.profile(), '');
  const r = f.install({ RSTAFF_HOME: f.data }, ['--set-home']);
  assert.equal(r.status, 0, out(r));
  assert.ok(f.profile().includes(`export RSTAFF_HOME="${f.data}"`));
});

// The checks run from the data home, and find the source through the registered marketplace.
const sessionStart = f => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'plugins/rstaff/hooks/session-start.js')], {
    input: JSON.stringify({ cwd: f.data }), encoding: 'utf8', cwd: f.data, env: f.env({ RSTAFF_HOME: f.data }),
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
};
const health = f => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'plugins/rstaff/scripts/health.js'), '--json'], {
    encoding: 'utf8', cwd: f.data, env: f.env({ RSTAFF_HOME: f.data }),
  });
  return JSON.parse(r.stdout).results.find(result => result.check === 'installed copy current');
};

test('a stale install is reported from a data home when the marketplace is a source folder', t => {
  const f = fixture(t);
  f.installedOld();
  f.marketplace({ source: { source: 'directory', path: f.source }, installLocation: f.source });
  assert.match(sessionStart(f), /rstaff install drift[\s\S]*0\.0\.1/);
  const row = health(f);
  assert.equal(row && row.status, 'FAIL');
  assert.match(row.note, /0\.0\.1/);
});

test('the registered source wins over plugin code left in the data home', t => {
  const f = fixture(t);
  fs.cpSync(f.source, f.data, { recursive: true });
  const core = 'plugins/rstaff/.claude-plugin/plugin.json';
  write(f.data, core, JSON.stringify({ name: 'rstaff', version: '0.0.1' }));
  write(f.user, '.claude/plugins/installed_plugins.json', JSON.stringify({
    version: 2, plugins: { 'rstaff@rstaff': [{ version: '0.0.1', installPath: path.join(f.data, 'plugins/rstaff') }] },
  }));
  f.marketplace({ source: { source: 'directory', path: f.source } });
  assert.match(sessionStart(f), /rstaff install drift[\s\S]*0\.0\.1/);
  assert.equal(health(f).status, 'FAIL');
  // A registered folder that is gone falls back to the home.
  f.marketplace({ source: { source: 'directory', path: path.join(f.root, 'gone') } });
  assert.notEqual(health(f), undefined);
});

for (const flag of ['--install', '--set-home']) {
  test(`${flag} refuses a settings.json that is not JSON and names it, before it picks a home`, t => {
    const f = fixture(t, { sourceMarker: true });
    const broken = `{"env":{"RSTAFF_HOME":"${f.data}"},}`;
    write(f.user, '.claude/settings.json', broken);
    const r = f.install({}, [flag]);
    assert.equal(r.status, 1, out(r));
    assert.match(r.stderr, /settings\.json exists but is not valid JSON/);
    assert.equal(fs.readFileSync(f.settings, 'utf8'), broken);
    assert.equal(f.profile(), '');
  });
}

test('a relative RSTAFF_HOME is not taken as a home', t => {
  const f = fixture(t);
  const r = f.install({ RSTAFF_HOME: '../data' });
  assert.equal(r.status, 0, out(r));
  assert.ok(!fs.existsSync(f.settings));
  assert.match(r.stderr, /no control repo/);
});

test('--install warns when the shell profile names another RSTAFF_HOME than the one in use', t => {
  const f = fixture(t);
  f.setHome(f.data);
  write(f.user, '.profile', `export RSTAFF_HOME="${f.source}"\n`);
  const r = f.install();
  assert.equal(r.status, 0, out(r));
  assert.ok(r.stderr.includes(`does not name ${f.data}`), r.stderr);
  assert.equal(f.profile(), `export RSTAFF_HOME="${f.source}"\n`);
});

test('--install accepts every usual spelling of the home in the shell profile', t => {
  const f = fixture(t);
  const home = path.join(f.user, 'rstaff-home');
  write(home, 'rstaff.json', MARKER);
  f.setHome(home);
  for (const spelling of ['~/rstaff-home', '"$HOME/rstaff-home"', '"${HOME}/rstaff-home"', `"${home}"`]) {
    write(f.user, '.profile', `export RSTAFF_HOME=${spelling}\n`);
    const r = f.install({}, ['--set-home']);
    assert.equal(r.status, 0, out(r));
    assert.doesNotMatch(r.stderr, /does not name/, spelling);
  }
});

test('a GitHub marketplace, a folder without the tools, or no registry gives no drift report and no crash', t => {
  const f = fixture(t);
  f.installedOld();
  const records = [
    { source: { source: 'github', repo: 'o/rstaff' }, installLocation: f.source },
    { source: { source: 'directory', path: path.join(f.root, 'gone') } },
    // A path inside a fetched repo is not a local checkout: never load code through it.
    { source: { source: 'git-subdir', url: 'https://example.invalid/r.git', path: f.source } },
    // A relative path would resolve against whatever repo the session runs in.
    { source: { source: 'directory', path: '../source' } },
    { source: { source: 'directory' } },
    null,
  ];
  for (const record of records) {
    f.marketplace(record);
    assert.doesNotMatch(sessionStart(f), /install drift/, JSON.stringify(record));
    assert.equal(health(f), undefined, JSON.stringify(record));
  }
  fs.rmSync(path.join(f.user, '.claude/plugins/known_marketplaces.json'));
  assert.doesNotMatch(sessionStart(f), /install drift/);
});
