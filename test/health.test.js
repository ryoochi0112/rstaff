'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// The suite also runs inside a cloud session; only the cloud tests below set this.
delete process.env.CLAUDE_CODE_REMOTE;
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-config-'));
const D = require('../plugins/rstaff-delegation/scripts/delegate.js');
const {
  checkNode,
  checkGeminiProject,
  checkGeminiCli,
  checkGeminiAdc,
  checkPluginLoads,
  PRE_0_18_GEMINI_FIX,
} = require('../plugins/rstaff/scripts/health.js');

test('the pre-0.18 fallback fixes match the shared GEMINI_FIX', () => {
  assert.deepEqual(PRE_0_18_GEMINI_FIX, { ...D.GEMINI_FIX });
});

test('gemini project check warns with the project setup fix when unset', () => {
  const result = checkGeminiProject({});
  assert.equal(result.status, 'WARN');
  assert.equal(result.note, D.geminiUnavailable(D.GEMINI_FIX.project));
});

test('gemini project check accepts either configured project variable', () => {
  assert.equal(checkGeminiProject({ RSTAFF_GEMINI_PROJECT: 'rstaff-project' }).status, 'PASS');
  assert.equal(checkGeminiProject({ GOOGLE_CLOUD_PROJECT: 'inherited-project' }).status, 'PASS');
});

test('gemini CLI check PASSes and reports the installed version', () => {
  const calls = [];
  const spawn = (cmd, args) => {
    calls.push([cmd, args]);
    return calls.length === 1
      ? { status: 0, stdout: '/opt/homebrew/bin/gemini\n', stderr: '' }
      : { status: 0, stdout: '0.58.0\n', stderr: '' };
  };
  const result = checkGeminiCli(spawn);
  assert.equal(result.status, 'PASS');
  assert.match(result.note, /0\.58\.0/);
  assert.ok(result.note.includes(D.GEMINI_DEFAULT_MODEL));
  assert.deepEqual(calls, [
    ['sh', ['-c', 'command -v gemini']],
    ['gemini', ['--version']],
  ]);
});

test('gemini CLI check WARNs with the exact install fix when absent', () => {
  const result = checkGeminiCli(() => ({ status: 1, stdout: '', stderr: '' }));
  assert.equal(result.status, 'WARN');
  assert.equal(result.note, D.geminiUnavailable(D.GEMINI_FIX.install));
});

test('gemini ADC check PASSes using CLOUDSDK_CONFIG and canonical gcloud first', () => {
  const calls = [];
  const home = path.join(os.tmpdir(), 'rstaff-health-test-home');
  const env = { CLOUDSDK_CONFIG: '/tmp/operator-gcloud' };
  const result = withHome(home, () => checkGeminiAdc((cmd, args, options) => {
    calls.push([cmd, args, options.env]);
    return { status: 0, stdout: 'token\n', stderr: '' };
  }, env));
  assert.equal(result.status, 'PASS');
  assert.deepEqual(calls, [[
    path.join(home, 'google-cloud-sdk', 'bin', 'gcloud'),
    ['auth', 'application-default', 'print-access-token'],
    env,
  ]]);
});

test('gemini ADC check falls back to PATH and WARNs with the exact login fix', () => {
  const calls = [];
  const home = path.join(os.tmpdir(), 'rstaff-health-test-home');
  const result = withHome(home, () => checkGeminiAdc((cmd) => {
    calls.push(cmd);
    if (calls.length === 1) return { status: 1, stdout: '', stderr: 'canonical auth failed' };
    return { status: 1, stdout: '', stderr: 'not logged in' };
  }, { CLOUDSDK_CONFIG: '/tmp/operator-gcloud' }));
  assert.deepEqual(calls, [path.join(home, 'google-cloud-sdk', 'bin', 'gcloud'), 'gcloud']);
  assert.equal(result.status, 'WARN');
  assert.equal(result.note, `${D.geminiUnavailable(D.GEMINI_FIX.adc)} (via gcloud)`);
});

const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');

function withHome(home, fn) {
  const previous = process.env.HOME;
  process.env.HOME = home;
  try { return fn(); }
  finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  }
}

test('health plugin loads PASS for loaded plugins and ignore other marketplaces', () => {
  const result = checkPluginLoads((cmd, args) => {
    assert.equal(cmd, 'claude');
    assert.deepEqual(args, ['plugin', 'list', '--json']);
    return { status: 0, stdout: JSON.stringify([
      { id: 'rstaff@rstaff', enabled: true },
      { id: 'rstaff-engineer@rstaff', loaded: true },
      { id: 'rstaff-ai@other', errors: ['broken'] },
      { id: 'other@rstaff', loaded: false },
      { id: 'rstaff-backlog@rstaff', enabled: false },
    ]) };
  });
  assert.equal(result.status, 'PASS');
  assert.match(result.note, /3 installed rstaff plugin/);
});

test('health plugin loads WARN with the failed plugin and marketplace fix', () => {
  for (const failure of [{ errors: ['Dependency not installed'] }, { loaded: false },
    { status: 'failed to load' }, { status: 'not loaded' }]) {
    for (const wrapped of [false, true]) {
      const plugins = [{ id: 'rstaff@rstaff', enabled: true },
        { id: 'rstaff-engineer@rstaff', enabled: true, ...failure }];
      const result = checkPluginLoads(() => ({ status: 0,
        stdout: JSON.stringify(wrapped ? { plugins } : plugins) }));
      assert.equal(result.status, 'WARN', JSON.stringify(failure));
      assert.equal(result.note, 'rstaff-engineer@rstaff failed to load — FIX: claude plugin marketplace add obra/superpowers-marketplace');
    }
  }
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
  for (const check of ['delegation', 'backlog', 'usage', 'control repo layout']) {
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
  for (const plugin of ['rstaff', 'rstaff-usage']) {
    fs.cpSync(path.join(ROOT, 'plugins', plugin), path.join(repo, 'plugins', plugin), { recursive: true });
  }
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
  assert.match(manifests(standalone).note, /^5 manifests, /);

  const fallback = path.join(temp, 'control');
  fs.mkdirSync(path.join(fallback, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(fallback, 'rstaff.json'), '{}');
  const fallbackMarketplace = path.join(fallback, '.claude-plugin', 'marketplace.json');
  fs.writeFileSync(fallbackMarketplace, 'invalid JSON');
  env.RSTAFF_HOME = fallback;
  const preferred = health();
  assert.equal(preferred.status, 0, preferred.stdout + preferred.stderr);
  assert.match(manifests(preferred).note, /^5 manifests, /);

  fs.renameSync(marketplace, fallbackMarketplace);
  const installed = health();
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  assert.equal(manifests(installed).status, 'PASS');
  assert.match(manifests(installed).note, /^5 manifests, /);
});

test('health names the backlog store state of the configured RSTAFF_HOME only', t => {
  const ctrl = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-store-'));
  t.after(() => fs.rmSync(ctrl, { recursive: true, force: true }));
  fs.writeFileSync(path.join(ctrl, 'rstaff.json'), '{}\n');
  fs.mkdirSync(path.join(ctrl, 'profiles'));
  const store = (home = ctrl) => {
    const env = { ...process.env, NODE_OPTIONS: '', CLAUDE_CONFIG_DIR: path.join(ctrl, 'config') };
    if (home) env.RSTAFF_HOME = home; else delete env.RSTAFF_HOME;
    const r = spawnSync(process.execPath, [path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'health.js'), '--static', '--json'], {
      cwd: ctrl, encoding: 'utf8', env,
    });
    const row = JSON.parse(r.stdout).results.find(entry => entry.check === 'backlog store');
    return row ? [row.status, row.note] : null;
  };
  assert.equal(store(), null, 'no store and no legacy copy: nothing to say');
  fs.mkdirSync(path.join(ctrl, 'backlog'));
  const [status, note] = store();
  assert.equal(status, 'WARN');
  assert.match(note, /^the backlog is not migrated to var\/store\/ yet: in the control repo, on its default branch and pulled, run node ".*lib-backlog\.js" migrate-store$/);
  assert.equal(store(null), null, 'a checkout found by walking up (a clone, a worktree, CI) is not checked');
  fs.mkdirSync(path.join(ctrl, 'var', 'store', 'backlog'), { recursive: true });
  assert.deepEqual(store(), ['WARN', 'var/store/ exists without var/store/.migrated (a cut-off migrate-store, or a write before it): move it aside with mv var/store var/store.aside-$(date +%s), then rerun migrate-store']);
  fs.writeFileSync(path.join(ctrl, 'var', 'store', '.migrated'), '{"from":"0123456789abcdef0123","at":"2026-11-25T00:00:00Z"}\n');
  assert.deepEqual(store(), ['PASS', 'var/store/backlog/, migrated from 0123456789ab; the root backlog/ is a frozen legacy copy, never edit it']);
  fs.rmdirSync(path.join(ctrl, 'backlog'));
  fs.rmSync(path.join(ctrl, 'var', 'store', '.migrated'));
  assert.deepEqual(store(), ['PASS', 'var/store/backlog/']);
});

test('health full reports plugin load failures and omits the superpowers presence check', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-full-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const core = path.join(temp, 'plugins', 'rstaff');
  fs.cpSync(path.join(ROOT, 'plugins', 'rstaff'), core, { recursive: true });
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(bin);
  const cli = path.join(bin, 'claude');
  fs.writeFileSync(cli, `#!${process.execPath}
console.log(JSON.stringify([{ id: 'rstaff@rstaff', enabled: true },
  { id: 'rstaff-ai@rstaff', enabled: true, errors: ['Dependency not installed'] }]));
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
  assert.match(loads.note, /rstaff-ai@rstaff.*claude plugin marketplace add obra\/superpowers-marketplace/);
  assert.ok(report.results.every(row => !row.check.includes('superpowers')));
  assert.ok(report.results.every(row => !['gh auth', 'codex CLI'].includes(row.check)));
});

test('node check: floor is 22.5 (nbgate .rstaff-nbignore matcher)', () => {
  assert.equal(checkNode('v22.4.0').status, 'FAIL');
  assert.equal(checkNode('v22.5.0').status, 'PASS');
  assert.equal(checkNode('v18.20.0').status, 'FAIL');
  assert.equal(checkNode('v26.7.0').status, 'PASS');
  assert.equal(checkNode('v23.0.0').status, 'PASS');
  assert.equal(checkNode('v22.4.0').note, "found v22.4.0 — upgrade node (nbgate's .rstaff-nbignore matcher needs 22.5)");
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

test('health --static survives an installed delegate older than the shared stop string', () => {
  const { spawnSync } = require('node:child_process');
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-health-old-delegate-'));
  const old = path.join(config, 'old-delegation');
  fs.mkdirSync(path.join(old, '.claude-plugin'), { recursive: true });
  fs.mkdirSync(path.join(old, 'scripts'));
  fs.writeFileSync(path.join(old, '.claude-plugin', 'plugin.json'), '{"name":"rstaff-delegation"}');
  fs.writeFileSync(path.join(old, 'scripts', 'delegate.js'), "module.exports = { GEMINI_DEFAULT_MODEL: 'old-model' };\n");
  fs.mkdirSync(path.join(config, 'plugins'));
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ plugins: { 'rstaff-delegation@rstaff': [{ installPath: old }] } }));
  const repo = path.join(__dirname, '..');
  const result = spawnSync(process.execPath, [path.join(repo, 'plugins/rstaff/scripts/health.js'), '--static'], {
    cwd: repo, encoding: 'utf8',
    env: { PATH: process.env.PATH, RSTAFF_HOME: repo, CLAUDE_CONFIG_DIR: config },
  });
  assert.doesNotMatch(result.stderr, /TypeError/, result.stderr);
  assert.match(result.stdout, /gemini project +WARN +unavailable — FIX: set RSTAFF_GEMINI_PROJECT \(or export GOOGLE_CLOUD_PROJECT\)/);
  assert.match(result.stdout, /^health: /m, result.stdout);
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
    start: () => run('hooks/session-start.js', [], JSON.stringify({ cwd })),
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
  assert.equal(rows['hooks fired (session-start)'].status, 'PASS');
  assert.match(rows['rstaff plugin loads'].note, /^1 installed/);
  assert.match(rows['control repo layout'].note, /memory is OFF in this cloud session/);
  for (const [check, { note }] of Object.entries(rows)) {
    assert.doesNotMatch(note, /private|shell profile|settings\.json|marketplace add|plugin install /, check);
  }
  assert.match(rows['product profile (cwd)'].note, /no git repo in this folder/);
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
  assert.equal(silent['hooks fired (session-start)'].status, 'FAIL');
  const disabled = cloudSession(t, { list: [{ id: 'rstaff@synced', enabled: false }] }).rows();
  assert.equal(disabled['plugin installed + enabled'].status, 'FAIL');
  assert.match(disabled['plugin installed + enabled'].note, /claude plugin enable rstaff@synced/);
  const missing = cloudSession(t, { list: [] }).rows();
  assert.equal(missing['plugin installed + enabled'].status, 'FAIL');
});

test('health in a cloud session reports a synced plugin that failed to load, with its error', t => {
  const rows = cloudSession(t, { list: [{ id: 'rstaff@synced', enabled: true },
    { id: 'rstaff-pm@synced', enabled: true, errors: ['Dependency "superpowers" is not installed'] }] }).rows();
  assert.equal(rows['rstaff plugin loads'].status, 'WARN');
  assert.match(rows['rstaff plugin loads'].note, /rstaff-pm@synced.*Dependency "superpowers" is not installed/);
  assert.doesNotMatch(rows['rstaff plugin loads'].note, /marketplace add/);
});

test('a marker older than a day still proves the hook ran in a cloud session', t => {
  const cloud = cloudSession(t);
  cloud.start();
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  fs.utimesSync(path.join(cloud.home, '.rstaff', 'var', 'sessions', '.last-session-start.json'), old, old);
  assert.equal(cloud.rows()['hooks fired (session-start)'].status, 'PASS');
});

test('a local machine keeps its checks, advice, and marker rule', t => {
  const local = cloudSession(t, {
    list: [],
    registry: core => ({ 'rstaff@rstaff': [{ installPath: core }] }),
    env: { CLAUDE_CODE_REMOTE: '' },
  });
  local.start();
  assert.equal(fs.existsSync(path.join(local.home, '.rstaff')), false, 'no marker outside a control repo');
  const rows = local.rows();
  assert.deepEqual(FAILS(rows), ['control repo layout', 'marketplace registered', 'plugin installed + enabled',
    'RSTAFF_HOME', 'hooks fired (session-start)']);
  assert.match(rows['marketplace registered'].note, /claude plugin marketplace add/);
  assert.match(rows['plugin installed + enabled'].note, /claude plugin install rstaff@rstaff/);
  assert.match(rows['control repo layout'].note, /or create one with \/rstaff:setup$/);
  assert.match(rows.RSTAFF_HOME.note, /shell profile/);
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
