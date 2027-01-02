'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// The suite also runs inside a cloud session; only the cloud tests below set this.
delete process.env.CLAUDE_CODE_REMOTE;
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-config-'));
const { RETIRED, checkNode, checkPluginLoads, checkRetired } = require('../plugins/rstaff/scripts/health.js');

const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');

test('health plugin loads PASS for loaded plugins and ignore other marketplaces', () => {
  const result = checkPluginLoads((cmd, args) => {
    assert.equal(cmd, 'claude');
    assert.deepEqual(args, ['plugin', 'list', '--json']);
    return { status: 0, stdout: JSON.stringify([
      { id: 'rstaff@rstaff', enabled: true },
      { id: 'rstaff-extra@rstaff', loaded: true },
      { id: 'rstaff-extra@other', errors: ['broken'] },
      { id: 'other@rstaff', loaded: false },
      { id: 'rstaff-more@rstaff', enabled: false },
    ]) };
  });
  assert.equal(result.status, 'PASS');
  assert.match(result.note, /3 installed rstaff plugin/);
});

test('health plugin loads WARN with the failed plugin, its error and where the copy is', () => {
  for (const failure of [{ errors: ['Dependency not installed'] }, { loaded: false },
    { status: 'failed to load' }, { status: 'not loaded' }]) {
    for (const wrapped of [false, true]) {
      const plugins = [{ id: 'rstaff@rstaff', enabled: true },
        { id: 'rstaff-extra@rstaff', enabled: true, installPath: '/cache/extra', ...failure }];
      const result = checkPluginLoads(() => ({ status: 0,
        stdout: JSON.stringify(wrapped ? { plugins } : plugins) }));
      assert.equal(result.status, 'WARN', JSON.stringify(failure));
      assert.equal(result.note, `rstaff-extra@rstaff failed to load (${failure.errors ? 'Dependency not installed' : 'no error given'}) — FIX: repair it by hand, because health cannot tell whether a reinstall would work. The error names the problem, and the installed copy is in /cache/extra`);
    }
  }
  const folder = checkPluginLoads(() => ({ status: 0, stdout: JSON.stringify([
    { id: 'rstaff@rstaff', enabled: true, readFromFolder: '/src/rstaff', errors: ['bad hooks.json'] }]) }));
  assert.equal(folder.note, 'rstaff@rstaff failed to load (bad hooks.json) — FIX: correct or restore the files in /src/rstaff, then start a new session');
  const source = checkPluginLoads(() => ({ status: 0, stdout: JSON.stringify([
    { id: 'rstaff@rstaff', enabled: true, errors: ['Marketplace rstaff failed to load: cache-miss'] }]) }));
  assert.match(source.note, /FIX: claude plugin install rstaff@rstaff\. If that fails, restore the folder .*claude plugin marketplace add <its new path>/);
});

test('no load failure is ever answered with an uninstall, which a broken source could not undo', () => {
  for (const error of ['Hook load failed: JSON Parse error', 'Marketplace rstaff failed to load: cache-miss',
    'Plugin directory not found at path: /clone/plugins/rstaff', 'Dependency not installed', 'something new']) {
    for (const readFromFolder of [undefined, '/src/rstaff']) {
      const { status, note } = checkPluginLoads(() => ({ status: 0, stdout: JSON.stringify([
        { id: 'rstaff@rstaff', enabled: true, installPath: '/cache/rstaff', readFromFolder, errors: [error] }]) }));
      assert.equal(status, 'WARN');
      assert.ok(note.includes(error), note);
      assert.doesNotMatch(note, /uninstall|remove|rm /, note);
    }
  }
});

test('a retired plugin that fails to load is left to the retired check, which has the right fix', () => {
  const gone = { id: 'rstaff-pm@rstaff', errors: ['Plugin rstaff-pm not found in marketplace rstaff'] };
  const list = plugins => () => ({ status: 0, stdout: JSON.stringify(plugins) });
  const only = checkPluginLoads(list([{ id: 'rstaff@rstaff', enabled: true }, gone]));
  assert.equal(only.status, 'PASS', only.note);
  assert.match(only.note, /^1 installed/);
  const both = checkPluginLoads(list([gone, { id: 'rstaff-extra@rstaff', errors: ['Dependency not installed'] }]));
  assert.match(both.note, /^rstaff-extra@rstaff failed to load/);
});

test('health plugin loads INFO skip when claude is absent or output is unknown', () => {
  const absent = checkPluginLoads(() => ({ status: null, error: { code: 'ENOENT' } }));
  assert.equal(absent.status, 'INFO');
  assert.match(absent.note, /claude unavailable.*skipping/);
  const thrown = checkPluginLoads(() => { throw new Error('unavailable'); });
  assert.equal(thrown.status, 'INFO');
  for (const stdout of ['not JSON', 'null', '{}', '{"plugins":{}}', '[null]', '[{"id":42}]']) {
    const result = checkPluginLoads(() => ({ status: 0, stdout }));
    assert.equal(result.status, 'INFO', stdout);
    assert.match(result.note, /skipping plugin load checks/);
  }
});

test('health static is green with only core and never invokes claude', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-core-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const core = path.join(temp, 'plugins', 'rstaff');
  fs.cpSync(path.join(ROOT, 'plugins', 'rstaff'), core, { recursive: true });
  const probe = path.join(temp, 'probe.cjs');
  const log = path.join(temp, 'claude-calls');
  fs.writeFileSync(log, '');
  fs.writeFileSync(probe, `const cp = require('node:child_process');
const original = cp.spawnSync;
cp.spawnSync = (cmd, ...args) => {
  if (cmd === 'claude') require('node:fs').appendFileSync(${JSON.stringify(log)}, cmd);
  return original(cmd, ...args);
};
`);
  const result = spawnSync(process.execPath, ['--require', probe, path.join(core, 'scripts', 'health.js'), '--static', '--json'], {
    cwd: temp, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', HOME: temp,
      RSTAFF_HOME: '', CLAUDE_CONFIG_DIR: path.join(temp, 'empty-config') },
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.summary, 'all green');
  assert.ok(report.results.every(row => row.status !== 'FAIL'));
  for (const check of ['control repo layout']) {
    const row = report.results.find(row => row.check === check);
    assert.equal(row?.status, 'INFO', check);
    assert.match(row.note, /skipping/);
  }
  assert.equal(fs.readFileSync(log, 'utf8'), '');
});


test('health static checks the repo marketplace without a control repo and retains the home fallback', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-marketplace-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const repo = path.join(temp, 'repo');
  fs.cpSync(path.join(ROOT, 'plugins', 'rstaff'), path.join(repo, 'plugins', 'rstaff'), { recursive: true });
  const marketplace = path.join(repo, '.claude-plugin', 'marketplace.json');
  fs.mkdirSync(path.dirname(marketplace), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), marketplace);
  const env = { ...process.env, NODE_OPTIONS: '', HOME: temp,
    CLAUDE_CONFIG_DIR: path.join(temp, 'empty-config') };
  delete env.RSTAFF_HOME;
  assert.equal(fs.existsSync(path.join(repo, 'rstaff.json')), false);
  const health = () => spawnSync(process.execPath,
    [path.join(repo, 'plugins', 'rstaff', 'scripts', 'health.js'), '--static', '--json'],
    { cwd: temp, encoding: 'utf8', env });
  const manifests = result => JSON.parse(result.stdout).results.find(row => row.check === 'manifests + hook syntax');
  const standalone = health();
  assert.equal(standalone.status, 0, standalone.stdout + standalone.stderr);
  assert.equal(manifests(standalone).status, 'PASS');
  assert.match(manifests(standalone).note, /^3 manifests, /);

  const fallback = path.join(temp, 'control');
  fs.mkdirSync(path.join(fallback, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(fallback, 'rstaff.json'), '{}');
  const fallbackMarketplace = path.join(fallback, '.claude-plugin', 'marketplace.json');
  fs.writeFileSync(fallbackMarketplace, 'invalid JSON');
  env.RSTAFF_HOME = fallback;
  const preferred = health();
  assert.equal(preferred.status, 0, preferred.stdout + preferred.stderr);
  assert.match(manifests(preferred).note, /^3 manifests, /);

  fs.renameSync(marketplace, fallbackMarketplace);
  const installed = health();
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  assert.equal(manifests(installed).status, 'PASS');
  assert.match(manifests(installed).note, /^3 manifests, /);
});

test('health full reports plugin load failures and has no superpowers check', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-full-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const core = path.join(temp, 'plugins', 'rstaff');
  fs.cpSync(path.join(ROOT, 'plugins', 'rstaff'), core, { recursive: true });
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(bin);
  const cli = path.join(bin, 'claude');
  fs.writeFileSync(cli, `#!${process.execPath}
console.log(JSON.stringify([{ id: 'rstaff@rstaff', enabled: true },
  { id: 'rstaff-extra@rstaff', enabled: true, errors: ['Dependency not installed'] }]));
`);
  fs.chmodSync(cli, 0o755);
  const result = spawnSync(process.execPath, [path.join(core, 'scripts', 'health.js'), '--json'], {
    cwd: temp, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', HOME: temp,
      RSTAFF_HOME: '', CLAUDE_CONFIG_DIR: path.join(temp, 'config'), PATH: bin + ':/bin' },
  });
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  const loads = report.results.find(row => row.check === 'rstaff plugin loads');
  assert.equal(loads?.status, 'WARN');
  assert.match(loads.note, /rstaff-extra@rstaff failed to load \(Dependency not installed\)/);
  assert.ok(report.results.every(row => !row.check.includes('superpowers')));
  assert.ok(report.results.every(row => row.check !== 'codex CLI'));
});

test('node check: floor is 22.5', () => {
  assert.equal(checkNode('v22.4.0').status, 'FAIL');
  assert.equal(checkNode('v22.5.0').status, 'PASS');
  assert.equal(checkNode('v18.20.0').status, 'FAIL');
  assert.equal(checkNode('v26.7.0').status, 'PASS');
  assert.equal(checkNode('v23.0.0').status, 'PASS');
  assert.equal(checkNode('v22.4.0').note, 'found v22.4.0 — upgrade node to 22.5 or newer');
});

test('health full accepts a marketplace install and never names the source-checkout installer', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-mkt-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const core = path.join(temp, 'cache', 'plugins', 'rstaff');
  fs.cpSync(path.join(ROOT, 'plugins', 'rstaff'), core, { recursive: true });
  const ctrl = path.join(temp, 'rstaff-home');
  fs.mkdirSync(path.join(ctrl, 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(ctrl, 'rstaff.json'), '{}\n');
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(bin);
  const cli = path.join(bin, 'claude');
  fs.writeFileSync(cli, `#!${process.execPath}
const args = process.argv.slice(2).join(' ');
if (args.startsWith('plugin marketplace list')) {
  console.log(JSON.stringify([{ name: 'rstaff', source: 'github', repo: 'example/rstaff',
    installLocation: ${JSON.stringify(path.join(temp, 'marketplaces', 'rstaff'))} }]));
} else {
  console.log(JSON.stringify([{ id: 'rstaff@rstaff', enabled: true }]));
}
`);
  fs.chmodSync(cli, 0o755);
  const result = spawnSync(process.execPath, [path.join(core, 'scripts', 'health.js'), '--json'], {
    cwd: ctrl, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', HOME: temp,
      RSTAFF_HOME: ctrl, CLAUDE_CONFIG_DIR: path.join(temp, 'config'), PATH: bin + ':/bin' },
  });
  const report = JSON.parse(result.stdout);
  const row = report.results.find(r => r.check === 'marketplace registered');
  assert.equal(row?.status, 'PASS', JSON.stringify(row));
  assert.doesNotMatch(result.stdout + result.stderr, /install-apply\.sh/);
  const home = report.results.find(r => r.check === 'RSTAFF_HOME');
  assert.match(home.note, /settings\.json/);
});

// A cloud session as seen on 2026-12-28: plugins under ~/.claude/plugins/synced/<account>/,
// no installed_plugins.json, no marketplace, `claude plugin list` ids ending in @synced.
function cloudSession(t, { list, registry, env: extra } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-cloud-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, '.claude');
  const core = path.join(config, 'plugins', 'synced', 'account', 'rstaff');
  fs.cpSync(path.join(ROOT, 'plugins', 'rstaff'), core, { recursive: true });
  if (registry) fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: registry(core) }));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const plugins = list || [{ id: 'rstaff@synced', scope: 'synced', enabled: true }];
  fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}
console.log(JSON.stringify(process.argv[3] === 'marketplace' ? [] : ${JSON.stringify(plugins)}));
`);
  fs.chmodSync(path.join(bin, 'claude'), 0o755);
  const cwd = path.join(home, 'project');
  fs.mkdirSync(cwd);
  const env = { HOME: home, PATH: `${bin}:/bin`, CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_REMOTE: 'true', ...extra };
  const run = (script, args, input) => spawnSync(process.execPath, [path.join(core, script), ...args],
    { cwd, input, encoding: 'utf8', env });
  return {
    home,
    env,
    start: () => run('hooks/guard-context.js', [], JSON.stringify({ cwd })),
    rows: () => {
      const r = run('scripts/health.js', ['--json']);
      assert.equal(r.stderr, '');
      return Object.fromEntries(JSON.parse(r.stdout).results.map(({ check, status, note }) => [check, { status, note }]));
    },
  };
}
const FAILS = rows => Object.keys(rows).filter(check => rows[check].status === 'FAIL');

test('health in a cloud session treats an absent control repo as normal', t => {
  const cloud = cloudSession(t);
  assert.equal(cloud.start().status, 0);
  const rows = cloud.rows();
  assert.deepEqual(FAILS(rows), []);
  assert.equal(rows['control repo layout'].status, 'INFO');
  assert.equal(rows.RSTAFF_HOME.status, 'INFO');
  assert.equal(rows['marketplace registered'].status, 'PASS');
  assert.equal(rows['plugin installed + enabled'].status, 'PASS');
  assert.equal(rows['hooks fired'].status, 'PASS');
  assert.match(rows['rstaff plugin loads'].note, /^1 installed/);
  assert.match(rows['control repo layout'].note, /no control repo in this cloud session/);
  for (const [check, { note }] of Object.entries(rows)) {
    assert.doesNotMatch(note, /private|shell profile|settings\.json|marketplace add|plugin install /, check);
  }
  assert.equal(rows['product profile (cwd)'].status, 'INFO');
  assert.match(rows.pstack.note, /claude\.ai plugins/);
});

test('health in a cloud session is free of FAIL once RSTAFF_HOME names a control repo', t => {
  const cloud = cloudSession(t);
  const ctrl = path.join(cloud.home, 'control');
  fs.mkdirSync(path.join(ctrl, 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(ctrl, 'rstaff.json'), '{}\n');
  cloud.env.RSTAFF_HOME = ctrl;
  cloud.start();
  const rows = cloud.rows();
  assert.deepEqual(FAILS(rows), []);
  assert.equal(rows.RSTAFF_HOME.status, 'PASS');
});

test('health in a cloud session fails on an RSTAFF_HOME that names no control repo', t => {
  const rows = cloudSession(t, { env: { RSTAFF_HOME: '/nonexistent-xyz' } }).rows();
  for (const check of ['control repo layout', 'RSTAFF_HOME']) {
    assert.equal(rows[check].status, 'FAIL', check);
    assert.match(rows[check].note, /RSTAFF_HOME=\/nonexistent-xyz .*cloud environment's settings/, check);
  }
});

test('health in a cloud session still fails on a hook that never ran and on a disabled or missing plugin', t => {
  const silent = cloudSession(t).rows();
  assert.equal(silent['hooks fired'].status, 'FAIL');
  const disabled = cloudSession(t, { list: [{ id: 'rstaff@synced', enabled: false }] }).rows();
  assert.equal(disabled['plugin installed + enabled'].status, 'FAIL');
  assert.match(disabled['plugin installed + enabled'].note, /claude plugin enable rstaff@synced/);
  const missing = cloudSession(t, { list: [] }).rows();
  assert.equal(missing['plugin installed + enabled'].status, 'FAIL');
});

test('health in a cloud session reports a synced plugin that failed to load, with its error', t => {
  const rows = cloudSession(t, { list: [{ id: 'rstaff@synced', enabled: true },
    { id: 'rstaff-extra@synced', enabled: true, errors: ['Dependency "superpowers" is not installed'] }] }).rows();
  assert.equal(rows['rstaff plugin loads'].status, 'WARN');
  assert.match(rows['rstaff plugin loads'].note, /rstaff-extra@synced.*Dependency "superpowers" is not installed/);
  assert.doesNotMatch(rows['rstaff plugin loads'].note, /marketplace add/);
});

test('a marker older than a day still proves the hook ran in a cloud session', t => {
  const cloud = cloudSession(t);
  cloud.start();
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  fs.utimesSync(path.join(cloud.home, '.rstaff', 'var', 'sessions', '.last-prompt.json'), old, old);
  assert.equal(cloud.rows()['hooks fired'].status, 'PASS');
});

test('a local machine keeps its checks, advice, and marker rule', t => {
  const local = cloudSession(t, {
    list: [],
    registry: core => ({ 'rstaff@rstaff': [{ installPath: core }] }),
    env: { CLAUDE_CODE_REMOTE: '' },
  });
  local.start();
  const rows = local.rows();
  assert.deepEqual(FAILS(rows), ['marketplace registered', 'plugin installed + enabled']);
  assert.equal(rows['hooks fired'].status, 'PASS', 'one prompt is enough, with or without a control repo');
  for (const check of ['control repo layout', 'RSTAFF_HOME']) assert.equal(rows[check].status, 'INFO', check);
  assert.match(rows['marketplace registered'].note, /claude plugin marketplace add/);
  assert.match(rows['plugin installed + enabled'].note, /claude plugin install rstaff@rstaff/);
  assert.match(rows['control repo layout'].note, /create one: mkdir -p ~\/rstaff-home\/profiles && /);
  assert.match(rows.RSTAFF_HOME.note, /optional/);
});

test('a local machine still fails on an RSTAFF_HOME that names no control repo, and on hooks that never ran', t => {
  const rows = cloudSession(t, { env: { CLAUDE_CODE_REMOTE: '', RSTAFF_HOME: '/nonexistent-xyz' } }).rows();
  for (const check of ['control repo layout', 'RSTAFF_HOME', 'hooks fired']) assert.equal(rows[check].status, 'FAIL', check);
});

// A session gets the shell's RSTAFF_HOME, or the settings.json one when the shell has none
// (Claude Code 2.1.358). The desktop app does not start from the shell, so both can occur.
const settingsHome = (local, value) => fs.writeFileSync(path.join(local.home, '.claude', 'settings.json'),
  JSON.stringify({ env: { RSTAFF_HOME: value } }));
const controlRepo = (local, name) => {
  const dir = path.join(local.home, name);
  fs.mkdirSync(path.join(dir, 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'rstaff.json'), '{}\n');
  return dir;
};

test('health from a terminal uses the control repo that only settings.json names', t => {
  const local = cloudSession(t, { env: { CLAUDE_CODE_REMOTE: '' } });
  const ctrl = controlRepo(local, 'control');
  settingsHome(local, ctrl);
  local.env.RSTAFF_HOME = ctrl; // what the session's hooks get
  local.start();
  local.env.RSTAFF_HOME = '';
  const rows = local.rows();
  assert.equal(rows['control repo layout'].status, 'PASS', rows['control repo layout'].note);
  assert.equal(rows['hooks fired'].status, 'PASS', rows['hooks fired'].note);
  assert.equal(rows.RSTAFF_HOME.status, 'WARN');
  assert.match(rows.RSTAFF_HOME.note, /only settings\.json sets it/);
  // A wrong shell value wins over a good settings.json one, so it stays a failure.
  local.env.RSTAFF_HOME = '/nonexistent-xyz';
  const wrong = local.rows();
  assert.equal(wrong['control repo layout'].status, 'FAIL');
  assert.match(wrong.RSTAFF_HOME.note, /the shell names \/nonexistent-xyz, which has no rstaff\.json/);
});

test('health sees that the hooks ran when the shell and settings.json name different places', t => {
  for (const other of ['/nonexistent-xyz', 'second']) {
    const local = cloudSession(t, { env: { CLAUDE_CODE_REMOTE: '' } });
    const ctrl = controlRepo(local, 'control');
    const inSettings = other === 'second' ? controlRepo(local, other) : other;
    settingsHome(local, inSettings);
    local.env.RSTAFF_HOME = inSettings;
    local.start();
    local.env.RSTAFF_HOME = ctrl;
    const rows = local.rows();
    assert.equal(rows['hooks fired'].status, 'PASS', rows['hooks fired'].note);
    assert.equal(rows.RSTAFF_HOME.status, 'WARN');
    assert.match(rows.RSTAFF_HOME.note, other === 'second' ? /disagree/ : /settings\.json names \/nonexistent-xyz, which has no rstaff\.json/);
  }
});

test('health says whether this project has the prep section, and when it is from an older rstaff', t => {
  const local = cloudSession(t, { env: { CLAUDE_CODE_REMOTE: '' } });
  const file = path.join(local.home, 'project', 'CLAUDE.md');
  const row = text => { if (text) fs.writeFileSync(file, text); return local.rows()['project section (cwd)']; };
  const none = row();
  assert.equal(none.status, 'INFO');
  assert.match(none.note, /\/rstaff:prep/);
  const section = v => `# Mine\n<!-- rstaff:prep start v${v} -->\nx\n<!-- rstaff:prep end -->\n`;
  assert.equal(row(section(1)).status, 'PASS');
  const old = row(section(0));
  assert.equal(old.status, 'WARN');
  assert.match(old.note, /CLAUDE\.md.*v0.*\/rstaff:prep/);
  assert.equal(row(section(99)).status, 'INFO', 'a newer rstaff wrote it: nothing to fix here');
  assert.equal(row('# Mine\n<!-- rstaff:prep start v1 -->\n<!-- rstaff:prep end -->\n').status, 'INFO', 'an emptied section is none');
  fs.writeFileSync(file, Buffer.from([0x52, 0xe9, 0x0a]));
  assert.equal(row().status, 'WARN', 'a file it cannot read never stops health');
  const damaged = row('<!-- rstaff:prep start v1 -->\n');
  assert.equal(damaged.status, 'WARN');
  assert.match(damaged.note, /damaged/);
});

test('a local control repo found only from this folder is a WARN, because other folders miss it', t => {
  const local = cloudSession(t, { env: { CLAUDE_CODE_REMOTE: '' } });
  fs.writeFileSync(path.join(local.home, 'project', 'rstaff.json'), '{}\n');
  const row = local.rows().RSTAFF_HOME;
  assert.equal(row.status, 'WARN');
  assert.match(row.note, /this folder only.*shell profile/);
});

test('health in a cloud session recognises a plugin updated while the session was open', t => {
  const cloud = cloudSession(t);
  cloud.start();
  const account = path.join(cloud.home, '.claude', 'plugins', 'synced', 'account');
  fs.cpSync(path.join(account, 'rstaff'), path.join(account, 'rstaff~g2'), { recursive: true });
  fs.rmSync(path.join(account, 'rstaff'), { recursive: true });
  const r = spawnSync(process.execPath, [path.join(account, 'rstaff~g2', 'scripts', 'health.js'), '--json'],
    { cwd: cloud.home, encoding: 'utf8', env: cloud.env });
  const fails = JSON.parse(r.stdout).results.filter(row => row.status === 'FAIL').map(row => row.check);
  assert.deepEqual(fails, []);
});

test('an enabled registry install outranks a synced copy', t => {
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-elsewhere-'));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  const local = cloudSession(t, { list: [],
    registry: () => ({ 'rstaff@rstaff': [{ installPath: elsewhere }] }), env: { CLAUDE_CODE_REMOTE: '' } });
  fs.writeFileSync(path.join(local.home, '.claude', 'settings.json'), '{"enabledPlugins":{"rstaff@rstaff":true}}');
  assert.equal(local.rows()['marketplace registered'].status, 'FAIL');
});

test('health names each retired rstaff plugin that is still installed, with the command that removes it', () => {
  const spawn = plugins => () => ({ status: 0, stdout: JSON.stringify(plugins) });
  assert.equal(checkRetired(spawn([{ id: 'rstaff@rstaff' }, { id: 'rstaff-pm@other' }])).status, 'PASS');
  const found = checkRetired(spawn([{ id: 'rstaff-pm@rstaff' }, { id: 'rstaff-engineer@rstaff', enabled: false }]));
  assert.equal(found.status, 'WARN');
  // engineer depends on pm, so it has to go first.
  assert.match(found.note, /FIX: claude plugin uninstall rstaff-engineer@rstaff; claude plugin uninstall rstaff-pm@rstaff$/);
  // The core and pstack may have arrived as dependencies of a retired plugin. Installing them
  // again marks them as wanted, so `claude plugin prune` does not take the safety hooks away.
  const kept = checkRetired(spawn([{ id: 'rstaff@rstaff' }, { id: 'pstack@cursor-plugins' }, { id: 'rstaff-pm@rstaff' }]));
  assert.match(kept.note, /FIX: claude plugin install rstaff@rstaff; claude plugin install pstack@cursor-plugins; claude plugin uninstall rstaff-pm@rstaff$/);
  // superpowers arrived with rstaff-ai, and the grilling skill names it.
  const later = checkRetired(spawn([{ id: 'superpowers@superpowers-marketplace' }, { id: 'rstaff-ai@rstaff' }, { id: 'rstaff-ds@rstaff' }, { id: 'rstaff@rstaff' }]));
  assert.match(later.note, /FIX: claude plugin install rstaff@rstaff; claude plugin install superpowers@superpowers-marketplace; claude plugin uninstall rstaff-ds@rstaff; claude plugin uninstall rstaff-ai@rstaff$/);
  assert.match(checkRetired(spawn([{ id: 'rstaff-usage@synced' }])).note, /claude\.ai plugins$/);
  assert.equal(checkRetired(() => ({ status: 127, stdout: '' })).status, 'INFO');
  for (const name of RETIRED) assert.equal(fs.existsSync(path.join(ROOT, 'plugins', name)), false, name);
});

test('the command health prints to create a control repo makes one it accepts', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-create-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: home, RSTAFF_HEALTH_OFFLINE: '1', CLAUDE_CONFIG_DIR: path.join(home, 'config') };
  const script = path.join(ROOT, 'plugins/rstaff/scripts/health.js');
  const layout = extra => JSON.parse(spawnSync(process.execPath, [script, '--json'],
    { cwd: home, encoding: 'utf8', env: { ...env, ...extra } }).stdout).results.find(row => row.check === 'control repo layout');
  const before = layout();
  assert.equal(before.status, 'INFO');
  const command = before.note.slice(before.note.indexOf('mkdir -p'));
  const made = spawnSync('bash', ['-c', `${command} && printf %s "$RSTAFF_HOME"`], { encoding: 'utf8', env });
  assert.equal(made.status, 0, made.stderr);
  assert.equal(layout({ RSTAFF_HOME: made.stdout }).status, 'PASS');
});
