#!/usr/bin/env node
// rstaff /health — is the cockpit actually wired up and healthy?
// v1's failure mode was "designed but never activated": hooks silent, plugin
// uninstalled, nobody noticed. This script makes wiring state loud + checkable.
//
//   node plugins/rstaff/scripts/health.js            # full machine diagnosis
//   node plugins/rstaff/scripts/health.js --static   # repo-only checks (CI-safe)
//   node plugins/rstaff/scripts/health.js --json     # machine-readable output
//
// Exit 1 if any FAIL. WARN/INFO never fail the run.
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const lib = require(path.join(__dirname, '..', 'hooks', 'lib.js'));
const { isCloud, CLOUD_MEMORY_OFF, cloudHomeFix, cloudMarkerHome, syncedDir } = require('./cloud.js');
const backlogRoot = require('./locate.js').locate('rstaff-backlog');
const state = backlogRoot ? require(path.join(backlogRoot, 'scripts', 'lib-state.js')) : null;
const delegationRoot = require('./locate.js').locate('rstaff-delegation');
const delegate = delegationRoot ? require(path.join(delegationRoot, 'scripts', 'delegate.js')) : null;
// An installed delegate.js from 0.17.0 or older has no shared stop string, and the
// installed copy only changes at a version bump. Delete this copy after the next release.
const PRE_0_18_GEMINI_FIX = {
  install: 'npm i -g @google/gemini-cli',
  project: 'set RSTAFF_GEMINI_PROJECT (or export GOOGLE_CLOUD_PROJECT)',
  adc: 'gcloud auth application-default login',
};
function geminiStop(fix) {
  return delegate && typeof delegate.geminiUnavailable === 'function'
    ? delegate.geminiUnavailable(delegate.GEMINI_FIX[fix])
    : `unavailable — FIX: ${PRE_0_18_GEMINI_FIX[fix]}`;
}

const exists = (p) => { try { return fs.existsSync(p); } catch (_) { return false; } };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch (_) { return 0; } };

function checkGeminiProject(env = process.env) {
  const configured = [env.RSTAFF_GEMINI_PROJECT, env.GOOGLE_CLOUD_PROJECT]
    .some((project) => typeof project === 'string' && project.trim().length > 0);
  return configured
    ? { status: 'PASS', note: 'Vertex project configured' }
    : { status: 'WARN', note: geminiStop('project') };
}

function checkGeminiCli(spawn = spawnSync) {
  const found = spawn('sh', ['-c', 'command -v gemini'], { encoding: 'utf8', timeout: 10000 });
  if (found.status !== 0) {
    return { status: 'WARN', note: geminiStop('install') };
  }
  const version = spawn('gemini', ['--version'], { encoding: 'utf8', timeout: 10000 });
  if (version.status !== 0) {
    return { status: 'WARN', note: `found at ${(found.stdout || '').trim()}, but --version failed — ${geminiStop('install')}` };
  }
  return { status: 'PASS', note: `${(version.stdout || version.stderr || '').trim()} · model ${delegate.GEMINI_DEFAULT_MODEL}` };
}

function checkGeminiAdc(spawn = spawnSync, env = process.env) {
  const options = { encoding: 'utf8', timeout: 10000, env };
  let bin = path.join(os.homedir(), 'google-cloud-sdk', 'bin', 'gcloud');
  let result = spawn(bin, ['auth', 'application-default', 'print-access-token'], options);
  if (result.status !== 0) {
    bin = 'gcloud';
    result = spawn(bin, ['auth', 'application-default', 'print-access-token'], options);
  }
  if (result.status !== 0) {
    return { status: 'WARN', note: `${geminiStop('adc')} (via ${bin})` };
  }
  return { status: 'PASS', note: `application-default credentials valid via ${bin}` };
}

// The CLI reports dependency/load failures in errors; older/future shapes may
// also expose a loaded flag or a status. Disabled alone is not a load failure.
function pluginList(text) {
  const value = JSON.parse(text);
  const list = Array.isArray(value) ? value : value && value.plugins;
  if (!Array.isArray(list) || list.some(p => !p || typeof p.id !== 'string')) {
    throw new Error('unknown plugin list shape');
  }
  return list;
}

function checkPluginLoads(spawn = spawnSync) {
  try {
    const result = spawn('claude', ['plugin', 'list', '--json'], { encoding: 'utf8', timeout: 10000 });
    if (result.status !== 0) return { status: 'INFO', note: 'claude unavailable — skipping plugin load checks' };
    const list = pluginList(result.stdout).filter(p => /^rstaff(?:-[a-z0-9-]+)?@(?:rstaff|synced)$/.test(p.id));
    const failed = list.filter(p => p.loaded === false || p.status === 'failed to load'
      || p.status === 'not loaded' || (Array.isArray(p.errors) && p.errors.length > 0));
    if (failed.some(p => p.id.endsWith('@synced'))) return { status: 'WARN', note: `${failed.map(p => `${p.id} failed to load (${(p.errors || []).join('; ') || 'no error given'})`).join(', ')} — FIX: correct it in your claude.ai plugins (add a missing dependency there), then start a new session` };
    if (failed.length) return { status: 'WARN', note: `${failed.map(p => p.id).join(', ')} failed to load — FIX: claude plugin marketplace add obra/superpowers-marketplace` };
    return { status: 'PASS', note: `${list.length} installed rstaff plugin(s); no load failures reported` };
  } catch (_) {
    return { status: 'INFO', note: 'plugin list unavailable or unrecognized — skipping plugin load checks' };
  }
}

function findStatelessDispatchFiles(home) {
  let rows;
  try { rows = state.collectDispatch(home, { refsFor: null }); } catch (_) { return []; }
  const parsed = new Set(rows.map((row) => path.join(row.repo, `${row.slug}.md`)));
  const root = path.join(home, 'var', 'dispatch');
  let repos;
  try { repos = fs.readdirSync(root); } catch (_) { return []; }

  const bad = [];
  for (const repo of repos) {
    const dir = path.join(root, repo);
    let files;
    try { files = fs.readdirSync(dir); } catch (_) { continue; }
    for (const file of files) {
      if (!file.endsWith('.md')) continue;
      const full = path.join(dir, file);
      try { if (!fs.statSync(full).isFile()) continue; } catch (_) { continue; }
      if (!parsed.has(path.join(repo, file))) bad.push(full);
    }
  }
  return bad;
}

function checkNode(version = process.version) {
  const [major, minor] = String(version).replace(/^v/, '').split('.').map(Number);
  const ok = major > 22 || (major === 22 && minor >= 5);
  return ok ? { status: 'PASS', note: version }
    : { status: 'FAIL', note: `found ${version} — upgrade node (nbgate's .rstaff-nbignore matcher needs 22.5)` };
}

function runHealth() {
const STATIC = process.argv.includes('--static');
const JSON_OUT = process.argv.includes('--json');
const PLUGIN = path.resolve(__dirname, '..');            // works installed or in-repo
const HOME = lib.resolveHome(process.cwd());              // control repo (rstaff.json)
const DAY = 24 * 60 * 60 * 1000;

const results = [];
function add(check, status, note) { results.push({ check, status, note: note || '' }); }
// Test seam: RSTAFF_HEALTH_OFFLINE=1 keeps a full run off the machine's tools and
// home files. Read at call time, not once at load.
const offline = () => process.env.RSTAFF_HEALTH_OFFLINE === '1';
function sh(cmd, args) {
  if (offline() && cmd !== process.execPath) return { status: 127, stdout: '', stderr: 'offline' };
  try { return spawnSync(cmd, args, { encoding: 'utf8', timeout: 10000 }); }
  catch (e) { return { status: 127, stdout: '', stderr: String(e) }; }
}

// 1. node version -----------------------------------------------------------
{ const node = checkNode(); add('node >= 22.5', node.status, node.note); }

// 2. manifests parse + hook scripts load -------------------------------------
{
  const usageRoot = require('./locate.js').locate('rstaff-usage');
  if (!usageRoot) add('usage', 'INFO', 'usage is not installed; skipping usage hook checks');
  // rstaff-engineer ships the /research write guard; a copy installed before it has no hooks/.
  const engineerRoot = require('./locate.js').locate('rstaff-engineer');
  const roots = [PLUGIN, ...(usageRoot ? [usageRoot] : []),
    ...(engineerRoot && exists(path.join(engineerRoot, 'hooks', 'hooks.json')) ? [engineerRoot] : [])];
  const manifests = roots.flatMap(root => [
    path.join(root, '.claude-plugin', 'plugin.json'),
    path.join(root, 'hooks', 'hooks.json'),
  ]);
  const repoMarketplace = path.resolve(PLUGIN, '..', '..', '.claude-plugin', 'marketplace.json');
  const marketplace = exists(repoMarketplace) ? repoMarketplace
    : path.join(HOME, '.claude-plugin', 'marketplace.json');
  if (exists(marketplace)) manifests.push(marketplace);
  const bad = [];
  for (const m of manifests) {
    try { JSON.parse(fs.readFileSync(m, 'utf8')); } catch (_) { bad.push(m); }
  }
  let hookCount = 0;
  for (const root of roots) {
    for (const h of fs.readdirSync(path.join(root, 'hooks')).filter(file => file.endsWith('.js'))) {
      hookCount++;
      const r = sh(process.execPath, ['--check', path.join(root, 'hooks', h)]);
      if (r.status !== 0) bad.push(`${root}/hooks/${h}`);
    }
  }
  add('manifests + hook syntax', bad.length ? 'FAIL' : 'PASS', bad.length ? `broken: ${bad.join(', ')}` : `${manifests.length} manifests, ${hookCount} hooks OK`);
}

// 3. command frontmatter completeness ----------------------------------------
{
  const dir = path.join(PLUGIN, 'commands');
  const bad = [];
  for (const f of (exists(dir) ? fs.readdirSync(dir) : []).filter((f) => f.endsWith('.md'))) {
    const head = lib.safeRead(path.join(dir, f), 2000);
    const fm = head.startsWith('---') ? head.slice(3, head.indexOf('---', 3)) : '';
    if (!/^description:/m.test(fm)) bad.push(`${f} (description)`);
    if (!/^allowed-tools:/m.test(fm)) bad.push(`${f} (allowed-tools)`);
  }
  add('command frontmatter', bad.length ? 'FAIL' : 'PASS', bad.length ? `missing: ${bad.join(', ')}` : 'all commands declare description + allowed-tools');
}

// 4. control-repo layout (rstaff.json marker + profiles/) --------------------
{
  const markerOk = exists(path.join(HOME, 'rstaff.json'));
  const profilesOk = exists(path.join(HOME, 'profiles'));
  const configured = (process.env.RSTAFF_HOME || '').trim();
  const optional = isCloud() && !configured;
  add('control repo layout', markerOk ? (profilesOk ? 'PASS' : 'WARN') : (STATIC || optional ? 'INFO' : 'FAIL'),
    !markerOk ? (STATIC ? 'control repo absent — skipping control repo layout checks' : optional ? CLOUD_MEMORY_OFF : `no rstaff.json at ${HOME} — ${isCloud() ? cloudHomeFix(configured) : 'is this the control repo? export RSTAFF_HOME=<control repo path>, or create one with /rstaff:setup'}`)
      : (profilesOk ? 'rstaff.json + profiles/' : 'no profiles/ dir yet — add profiles/<repo>.md to manage a repo'));
  // 4a. var/store/backlog/ is the live store; a root backlog/ is the frozen legacy copy.
  // Only for the configured RSTAFF_HOME: a checkout found by walking up (a clone
  // or worktree of a control repo, CI) is not where the operator migrates.
  if (markerOk && configured && path.resolve(configured) === path.resolve(HOME)) {
    const B = require('./lib-backlog.js');
    const problem = B.storeProblem(HOME);
    const marker = B.readMarker(HOME);
    if (problem) add('backlog store', 'WARN', problem);
    else if (marker) add('backlog store', 'PASS', `var/store/backlog/, migrated from ${marker.from ? marker.from.slice(0, 12) : 'untracked files'}; the root backlog/ is a frozen legacy copy, never edit it`);
    else if (exists(B.backlogDir(HOME))) add('backlog store', 'PASS', 'var/store/backlog/');
    // 4b. The memory store session start reads; it never creates it.
    const M = require('./lib-memory.js');
    const memory = M.readStore(HOME);
    const memoryCli = `node "${path.join(__dirname, 'lib-memory.js')}"`;
    if (memory.status === 'missing' && !M.wasSetUp(HOME)) add('memory store', 'PASS', `not set up yet (optional) — create it once with ${memoryCli} backfill`);
    else if (memory.status === 'missing') add('memory store', 'WARN', `memory store missing: var/store/memory/ — FIX: put it back if a copy exists, else accept the loss with ${M.acceptCommand()}`);
    else if (memory.status === 'unreadable') add('memory store', 'WARN', `memory store unreadable: var/store/memory/memory.md (${memory.why}) — FIX: restore it from the journal (${memoryCli} undo <id>) or a copy`);
    else {
      if (memory.entries.length) M.markSetUp(HOME);
      add('memory store', 'PASS', `var/store/memory/, ${memory.entries.length} memories`);
    }
  }
}

// 5b. top-level dispatch files must be parseable runs ------------------------
if (state) {
  const bad = findStatelessDispatchFiles(HOME);
  const verb = bad.length === 1 ? 'has' : 'have';
  add('dispatch state coverage', bad.length ? (STATIC ? 'WARN' : 'FAIL') : 'PASS', bad.length
    ? `${bad.join(', ')} ${verb} no parseable state: — add a state: line, or move it to briefs/`
    : 'all top-level dispatch files have a parseable state:');
} else {
  add('backlog', 'INFO', 'backlog is not installed; skipping backlog checks');
}

if (!STATIC) {
  // Read ~/.claude/settings.json once — it's the structured fallback signal.
  // A parse FAILURE on an existing file is itself worth surfacing (a broken
  // settings.json means the plugin/env won't load), so track it explicitly.
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
  let settings = null; let settingsBroken = false;
  if (!offline() && exists(settingsPath)) {
    try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); }
    catch (_) { settingsBroken = true; }
  }

  // A plugin synced from the claude.ai account needs neither a marketplace nor an install.
  const synced = offline() ? null : syncedDir();

  // 6. marketplace registered — a marketplace named "rstaff" from any source.
  //    The control repo need not be the marketplace: a marketplace install
  //    registers a GitHub/remote source while RSTAFF_HOME points elsewhere.
  //    Trust the CLI when it answers; only read files if the CLI itself failed.
  if (synced) add('marketplace registered', 'PASS', 'not needed: rstaff is synced from your claude.ai account');
  else {
    const fix = 'claude plugin marketplace add <rstaff repo or path>';
    const r = sh('claude', ['plugin', 'marketplace', 'list', '--json']);
    let list = null;
    if (r.status === 0) { try { list = JSON.parse(r.stdout); } catch (_) {} }
    if (Array.isArray(list)) {
      const seen = list.some((m) => m && m.name === 'rstaff');
      add('marketplace registered', seen ? 'PASS' : 'FAIL', seen ? 'claude CLI' : `no "rstaff" marketplace registered — run ${fix}`);
    } else {
      const mk = settings && settings.extraKnownMarketplaces;
      const seen = !!(mk && mk.rstaff);
      add('marketplace registered', seen ? 'PASS' : 'FAIL', seen ? 'settings.json (claude CLI unavailable)' : `run ${fix}`);
    }
  }

  // 7. plugin installed + enabled — exact id "rstaff@rstaff", enabled === true.
  {
    const r = sh('claude', ['plugin', 'list', '--json']);
    if (r.status === 0) {
      let on = false; let listed = false;
      const id = synced ? 'rstaff@synced' : 'rstaff@rstaff';
      try {
        const entries = pluginList(r.stdout).filter((p) => p.id === id);
        listed = entries.length > 0;
        on = entries.some((p) => p.enabled === true);
      } catch (_) {}
      if (synced) add('plugin installed + enabled', on ? 'PASS' : 'FAIL', on ? 'claude CLI (synced from your claude.ai account)'
        : listed ? 'synced but disabled — run claude plugin enable rstaff@synced, then start a new session'
          : `${synced} exists but Claude Code does not list it — check rstaff in your claude.ai plugins, then start a new session`);
      else add('plugin installed + enabled', on ? 'PASS' : 'FAIL', on ? 'claude CLI' : 'not installed/enabled — run claude plugin install rstaff@rstaff (or: claude plugin enable rstaff@rstaff)');
    } else {
      const enabled = (settings && settings.enabledPlugins) || {};
      const on = enabled['rstaff@rstaff'] === true;
      if (synced) add('plugin installed + enabled', enabled['rstaff@synced'] === false ? 'FAIL' : 'PASS', enabled['rstaff@synced'] === false
        ? 'synced but disabled — run claude plugin enable rstaff@synced, then start a new session' : 'synced plugin folder (claude CLI unavailable)');
      else add('plugin installed + enabled', on ? 'PASS' : 'FAIL', on ? 'settings.json (claude CLI unavailable)' : 'run claude plugin install rstaff@rstaff');
    }
  }

  // 7b. installed copy is CURRENT ------------------------------------------------
  //     "installed + enabled" is not "up to date": the plugin cache is keyed by
  //     version, so a stale copy is never re-copied and every session keeps
  //     running the hooks from whenever it was last installed. Two failure modes
  //     — versions differ (fixable with `claude plugin update`), or versions
  //     agree while plugin/ has moved (needs a release bump; nothing else can
  //     pick it up). Only meaningful with a source checkout, which owns plugin/.
  const SOURCE = require('./source-root.js').sourceRoot(HOME);
  const installCheck = path.join(SOURCE, 'maintainer', 'lib-install.js');
  if (exists(installCheck)) {
    const v = require(installCheck).checkInstall(SOURCE);
    add('installed copy current', v.status, v.note);

    // 7d. replay the source corpus through the INSTALLED hooks. A FAIL means the
    //      running guards are stale even when the working-tree tests pass (E14/E17).
    const selfTest = path.join(SOURCE, 'maintainer', 'lib-guard-selftest.js');
    const corpus = path.join(SOURCE, 'maintainer', 'lib-guard-payloads.js');
    if (exists(selfTest) && exists(corpus)) {
      try {
        const installed = require(installCheck).readInstalled(os.homedir());
        const payloads = require(corpus);
        const { checkGuardPayloads } = require(selfTest);
        const spawn = (script, args, input) => spawnSync(process.execPath, [script, ...args],
          { input, encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 5000 });
        const r = checkGuardPayloads({ pluginRoot: installed && installed.path, payloads, spawn });
        add('guard self-test (installed copy)', r.status, r.note);
      } catch (error) {
        const code = error && error.code ? error.code : 'unknown';
        add('guard self-test (installed copy)', 'INFO',
          `guard payload corpus unavailable at ${corpus} (source=${SOURCE}, code=${code}) — run install/install-apply.sh --install from a 0.8.13+ checkout`);
      }
    } else {
      add('guard self-test (installed copy)', 'INFO',
        `maintainer guard tooling unavailable (self-test=${selfTest}, corpus=${corpus}, source=${SOURCE}) — skipped; run install/install-apply.sh --install from a 0.8.13+ checkout`);
    }
  } else {
    add('maintainer install checks', 'INFO', 'maintainer install/guard tooling absent — skipped');
  }

  // 7c. plugin guard delivery ---------------------------------------------------
  {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));
      const commands = Object.values(manifest.hooks)
        .flatMap((entries) => entries.flatMap((e) => e.hooks.map((h) => h.command)));
      // Invocations != modules: several modules are wired to more than one event
      // (usage-capture on SessionEnd + SubagentStop, secret-scan on two, …), so
      // report both or the number reads as a module count and looks wrong.
      const modules = new Set(commands.map((c) => (c.match(/\/hooks\/([\w.-]+\.js)/) || [])[1]).filter(Boolean));
      add('guard delivery: plugin', 'PASS',
        `${modules.size} module(s) / ${commands.length} invocation(s) via hooks.json`
        + " — version-keyed, currency is 'installed copy current' above");
    } catch (_) {
      add('guard delivery: plugin', 'FAIL', 'hooks.json unreadable — no plugin-delivered guard is running');
    }

  }

  // 7d. a managed policy that blocks every plugin hook ----------------------------
  const bridge = require('./hook-bridge.js').bridgeState(path.dirname(settingsPath));
  const bridgeFix = `run: node "${path.join(__dirname, 'hook-bridge.js')}" check`;
  if (bridge.policy && !bridge.installed) {
    add('hook policy', 'FAIL', `${bridge.policy} sets allowManagedHooksOnly: no plugin hook runs, guards included, and the installed rstaff has no hook-bridge.js — update the rstaff plugin, then ${bridgeFix}`);
  } else if (bridge.policy && bridge.missing.length) {
    add('hook policy', 'FAIL', `${bridge.policy} sets allowManagedHooksOnly: no plugin hook runs, guards included (${bridge.missing.join(', ')} not bridged) — ${bridgeFix}`);
  } else if (bridge.policy) {
    add('hook policy', 'PASS', "allowManagedHooksOnly blocks plugin hooks; settings.json has the bridge entries (an event your managed hooks do not forward stays off; 'hooks fired' shows whether they run)");
  } else if (bridge.leftover) {
    add('hook policy', 'WARN', 'no policy blocks plugin hooks any more, so rstaff hooks run twice — remove the hook-bridge.js entries from ~/.claude/settings.json');
  }

  // 8. RSTAFF_HOME resolution ---------------------------------------------------
  {
    if (settingsBroken) add('settings.json parses', 'FAIL', `${settingsPath} is not valid JSON — Claude Code will ignore it (fix it by hand)`);
    const envHome = (process.env.RSTAFF_HOME || '').trim();
    const envOk = envHome && exists(path.join(envHome, 'rstaff.json'));
    const settingsHome = (settings && settings.env && settings.env.RSTAFF_HOME) || '';
    const settingsOk = settingsHome && exists(path.join(settingsHome, 'rstaff.json'));
    // One environment variable reaches every process of a cloud session, hooks included.
    if (isCloud() && envOk) add('RSTAFF_HOME', 'PASS', envHome);
    else if (isCloud() && exists(path.join(HOME, 'rstaff.json'))) add('RSTAFF_HOME', 'WARN', `unset/invalid; ${HOME} was found from this folder only — set RSTAFF_HOME=${HOME} as an environment variable in the cloud environment's settings, then start a new session`);
    else if (isCloud()) add('RSTAFF_HOME', envHome ? 'FAIL' : 'INFO', envHome ? cloudHomeFix(envHome) : 'unset — optional in a cloud session');
    else if (envOk && settingsOk && envHome !== settingsHome) add('RSTAFF_HOME', 'WARN', `shell (${envHome}) and settings.json (${settingsHome}) disagree`);
    else if (envOk || settingsOk) add('RSTAFF_HOME', envOk && settingsOk ? 'PASS' : 'WARN', envOk && settingsOk ? envHome : `only ${envOk ? 'shell env' : 'settings.json'} sets it — set both: export RSTAFF_HOME in your shell profile and env.RSTAFF_HOME in ~/.claude/settings.json`);
    else add('RSTAFF_HOME', 'FAIL', 'unset/invalid in both shell and ~/.claude/settings.json — export RSTAFF_HOME=<control repo path> in your shell profile and set env.RSTAFF_HOME in ~/.claude/settings.json');
  }

  // 9. hooks live: SessionStart marker ------------------------------------------
  {
    // A cloud session starts on a fresh disk, so there a marker of any age is its own.
    const marker = path.join(isCloud() ? cloudMarkerHome() : HOME, 'var', 'sessions', '.last-session-start.json');
    const age = Date.now() - mtime(marker);
    const fresh = isCloud() || age < DAY;
    if (!exists(marker)) add('hooks fired (session-start)', 'FAIL', 'no liveness marker yet — open a fresh Claude session, then re-run /health');
    else add('hooks fired (session-start)', fresh ? 'PASS' : 'FAIL', fresh ? `last fired ${Math.round(age / 60000)}m ago` : `marker is ${Math.round(age / DAY)}d old — ${bridge.policy ? "see 'hook policy'" : 'plugin may not be loading'}`);
  }

  // 11. product profile for cwd ---------------------------------------------------
  {
    const cwd = process.cwd();
    const profileOf = (dir) => path.join(HOME, 'profiles', `${lib.slug(dir)}.md`);
    const { REPO_PROFILE, cloudRepos, repoSource } = require('./repo-profile.js');
    const repos = isCloud() ? cloudRepos(cwd, HOME) : [];
    if (path.resolve(cwd) === path.resolve(HOME)) add('product profile (cwd)', 'PASS', 'in the control repo itself');
    else if (repos.length) {
      // The same order session start uses: control repo, the repo's own file, detection.
      const found = repos.map((dir) => {
        if (exists(profileOf(dir))) return { ok: true, from: profileOf(dir) };
        const source = repoSource(dir);
        return source.profile ? { ok: true, from: `its own ${REPO_PROFILE}` }
          : { ok: false, from: source.verify ? 'verify command only' : 'nothing found' };
      });
      const ok = found.every((entry) => entry.ok);
      add('product profile (cwd)', ok ? 'PASS' : 'WARN', repos.map((dir, i) => `${lib.slug(dir)}: ${found[i].from}`).join('; ')
        + (ok ? '' : ` — to add run/QA commands and facts, commit a filled ${REPO_PROFILE} to the repo (format: ${path.join(PLUGIN, 'templates', 'profile.sample.md')}; whoever can read the repo can read it)`));
    } else {
      const prof = profileOf(cwd);
      add('product profile (cwd)', exists(prof) ? 'PASS' : 'WARN', exists(prof) ? prof : isCloud() && !exists(path.join(HOME, 'rstaff.json')) ? 'no git repo in this folder or directly below it' : `no profiles/${lib.slug(cwd)}.md — create one so the loop knows this repo's verify/run commands`);
    }
  }

  // 12. cockpit GitHub prerequisites (backlog layer only) ---------------------
  if (backlogRoot) {
    const r = sh('gh', ['auth', 'status']);
    add('gh auth', r.status === 0 ? 'PASS' : 'WARN', r.status === 0 ? 'authenticated' : 'gh unavailable/unauthenticated — /cockpit GitHub sections will be skipped (gh auth login)');
  }

  // 13. external backend prerequisites (delegation layer only) ----------------
  if (delegationRoot) {
    const r = sh('sh', ['-c', 'command -v codex']);
    add('codex CLI', r.status === 0 ? 'PASS' : 'WARN', r.status === 0 ? r.stdout.trim()
      : 'not found — optional: only a hand-run `delegate.js codex execute` needs it; no rstaff command calls it (install codex, then codex login)');
  }

  // Installed role plugins can be disabled by a missing dependency marketplace.
  const loads = checkPluginLoads(sh);
  add('rstaff plugin loads', loads.status, loads.note);
}

// Delegation diagnostics are offline/report-only and also run under --static.
if (!delegationRoot) {
  add('delegation', 'INFO', 'delegation is not installed; skipping delegation checks');
} else {
  // 13b. Gemini document-drafting prerequisites. These are report-only: Gemini
  //       being unavailable must not take down the rest of /health or make CI fail.
  {
    const project = checkGeminiProject();
    add('gemini project', project.status, project.note);
    const cli = STATIC ? { status: 'PASS', note: `configured model ${delegate.GEMINI_DEFAULT_MODEL}; CLI probe skipped in static mode` } : checkGeminiCli();
    add('gemini CLI', cli.status, cli.note);
    const adc = STATIC ? { status: 'PASS', note: 'authentication probe skipped in static mode' } : checkGeminiAdc();
    add('gemini ADC', adc.status, adc.note);
  }

  // The one phrasing of "refresh the cache in the home rstaff actually spawns into".
  // Both codex checks hand it to the operator, and two copies is exactly how one of
  // them drifts back to naming the shared ~/.codex — the home the spawned CLI no
  // longer reads, so the fix silently never takes.
  const codexSeedHint = (home) => `any codex route through rstaff, or `
    + `\`CODEX_HOME=${home} codex exec -s read-only --skip-git-repo-check ping\``;

  // 14. codex tier support — does the INSTALLED codex accept each risk band's
  //     (model, effort) pair? `command -v codex` above only proves a binary exists.
  //     A pair the local CLI rejects dies inside a dispatched worker at spawn time,
  //     after the bad route is already persisted — so check it here, offline,
  //     against the catalog the CLI itself caches.
  {
    let route = null;
    let loadError = '';
    try { route = require(path.join(delegationRoot, 'scripts', 'route.js')); } catch (e) { loadError = e.message; }
    if (!route) {
      add('codex tier support', 'FAIL', `route.js did not load: ${loadError}`);
    } else if (offline()) {
      add('codex tier support', 'PASS', 'skipped (RSTAFF_HEALTH_OFFLINE=1)');
    } else {
      // rstaff's codex runs have their OWN CODEX_HOME, so the cache to
      // report on is that one — and the fix has to populate THAT home. "Run any codex
      // command" refreshes the operator's shared ~/.codex, which the spawned CLI no
      // longer reads, so it would look like a fix that never takes.
      const home = route.codexHome();
      const cache = path.join(home, 'models_cache.json');
      const seed = codexSeedHint(home);
      const bands = Object.entries(route.CODEX_TIER).map(([b, t]) => `${b}=${t.model}@${t.effort}`).join('  ');
      // route.loadCodexCatalog(), not a second copy of the same path + parse:
      // a diagnostic that reads a different file than the router is a diagnostic that
      // can pass while the thing it certifies is broken.
      let verdict;
      const r = route.checkTierSupport(route.loadCodexCatalog());
      if (!r.verified) {
        verdict = [STATIC ? 'PASS' : 'WARN', `no readable model catalog at ${cache} — cannot confirm ${bands} (populate it with ${seed})`];
      } else if (r.unsupported.length) {
        verdict = ['FAIL', `${r.unsupported.join('; ')} — either the tier table is wrong (fix CODEX_TIER in plugin/scripts/route.js) or this cache predates the level (codex update, then refresh ${cache} with ${seed})`];
      } else if (r.unknown.length) {
        verdict = [STATIC ? 'PASS' : 'WARN', `not in the local catalog: ${r.unknown.join(', ')} — effort unconfirmed (codex update, or refresh ${cache} with ${seed})`];
      } else {
        verdict = ['PASS', bands];
      }
      // An older installed route.js has no floor helper; skip rather than crash.
      if (!STATIC && typeof route.checkCodexFloor === 'function') {
        const v = sh('codex', ['--version']);
        const text = (v.stdout || '') + ' ' + (v.stderr || '');
        const floor = route.checkCodexFloor(text);
        if (floor === 'below') {
          verdict = ['FAIL', `installed codex ${(text.match(/\d+\.\d+\.\d+/) || [''])[0]} is below the floor ${route.CODEX_MIN_VERSION} — the tier models fail with HTTP 400 (codex update)`];
        } else if (floor === 'unknown' && verdict[0] !== 'FAIL') {
          verdict = ['WARN', `cannot read \`codex --version\` to compare with the floor ${route.CODEX_MIN_VERSION}; ${verdict[1]}`];
        }
      }
      add('codex tier support', verdict[0], verdict[1]);
    }
  }

  // 14b. codex default model — what an explicit per-task `impl: codex` pin runs.
  //      That pin resolves to the `default` sentinel, so the runner omits `-m` and
  //      the model comes from codex's own config.toml. NEITHER check above sees it:
  //      `codex tier support` walks only the TIER TABLE, and `route.js resolve`
  //      checks only an OVERRIDDEN axis.
  //
  //      REPORT-ONLY on purpose. Measured 2026-09-09: config.toml
  //      named `gpt-6-astra`, which the installed codex-cli 0.146.0 refuses with
  //      HTTP 400 "requires a newer version of Codex", consuming a task attempt and
  //      writing nothing — while `gpt-5.6-sol` from the tier table ran fine on the
  //      same machine. Blocking codex routing on this condition would take the
  //      working paths down with the broken one, so this check never FAILs.
  //
  //      Note a catalog check alone would NOT have caught it: `gpt-6-astra` is
  //      present in models_cache.json offering every reasoning level, so
  //      `pairSupport` answers `ok` on the exact model that fails. The signal that
  //      does discriminate is the cache/CLI version inversion.
  {
    const bin = sh('sh', ['-c', 'command -v codex']);
    let route = null;
    try { route = require(path.join(delegationRoot, 'scripts', 'route.js')); } catch (_) { route = null; }
    // `var/` is gitignored and nothing outside delegate.run() seeds the dedicated
    // home, so a fresh clone's first `/health` reads an EMPTY directory. Reporting
    // that as "no top-level model" is the opposite of the truth: delegate.run()
    // symlinks the operator's config.toml in before it spawns, so their pin is
    // exactly what runs. Report the file codex will actually read, and say which.
    const home = route ? route.codexHome() : null;
    const source = route ? route.sharedCodexHome() : null;
    const cfg = home ? path.join(home, 'config.toml') : '<codex home>/config.toml';
    const seeded = home ? fs.existsSync(cfg) : false;
    const srcCfg = source ? path.join(source, 'config.toml') : '<operator home>/config.toml';
    if (STATIC && route) {
      const model = route.loadCodexDefaultModel(seeded ? home : source);
      add('codex default model', 'PASS', model ? `configured model ${model}; CLI probe skipped in static mode` : 'no configured model; CLI probe skipped in static mode');
    } else if (bin.status !== 0) {
      add('codex default model', 'WARN', 'codex is not installed — nothing to resolve (see `codex CLI` above)');
    } else if (!route) {
      add('codex default model', 'WARN', 'route.js did not load (see `codex tier support` above)');
    } else {
      const model = route.loadCodexDefaultModel(seeded ? home : source);
      const v = sh('codex', ['--version']);
      const parity = route.catalogParity(route.loadCodexCatalog(), (v.stdout || '') + ' ' + (v.stderr || ''));
      const reads = seeded ? cfg : cfg + ' is not seeded yet, so codex reads ' + srcCfg + ' (delegate.js links it in before the spawn), which';
      const named = model
        ? reads + ' names model = "' + model + '"'
        : reads + ' declares no top-level `model =`, so codex picks its own built-in default';
      if (parity.status === 'mismatch') {
        // Both directions are the same defect to codex, but not the same fix, so
        // the note has to say which way the skew runs.
        // The stamp is written BY the client that fetched, so EITHER direction is
        // cleared by one successful online run — measured: a refetch under 0.153.2
        // rewrote a 0.153.4 stamp to 0.153.2. Lead with that, because `codex update`
        // is not always available (a min-release-age npmrc pins the CLI behind latest).
        // Built from `home`, never from `cfg` — `cfg` may name the OPERATOR's file on
        // an unseeded home, which would send the refresh at the very shared ~/.codex
        // this check exists to steer away from.
        const fix = 'Fix: refresh the cache in the home rstaff spawns into — ' + codexSeedHint(home)
          + ' — while it can reach '
          + 'the API; it refetches and re-stamps the cache with this CLI\'s version, clearing this either way. '
          + 'rstaff\'s codex runs use that home alone, so if the WARN comes BACK, something else is '
          + 'writing there — most likely RSTAFF_CODEX_HOME points back at the shared ~/.codex, where the app\'s '
          + 'bundled `~/.codex/plugins/.plugin-appserver/codex` re-stamps the file and every other client then '
          + 'discards it. If it never clears at all, the refetch itself is failing (offline, or logged out)'
          + (parity.direction === 'newer'
            ? '. To keep the models the newer cache advertises instead, `codex update` to ' + parity.cache
              + ', or set a model this CLI accepts in ' + cfg + '.'
            : '.');
        add('codex default model', 'WARN',
          named + ' — but models_cache.json is stamped codex ' + parity.cache + ' while this CLI is ' + parity.cli
          + '. codex matches that stamp EXACTLY: it logs `cache version mismatch` then `no usable cache entry`, '
          + 'discards the whole file — a STALE cache just as readily as a newer one — and falls back to built-in '
          + 'metadata. So the `codex tier support` verdicts above are read from a file codex is ignoring, and a '
          + 'model only this cache advertises may be refused at spawn with HTTP 400 "requires a newer version of '
          + 'Codex", consuming the task attempt and writing nothing. A per-task `- impl: codex` pin is the only '
          + 'route that runs it. ' + fix);
      } else if (parity.status === 'unknown') {
        add('codex default model', 'WARN',
          named + ' — cannot compare the model cache against `codex --version` (cache='
          + (parity.cache || 'unreadable') + ', cli=' + (parity.cli || 'unreadable')
          + '), so an unusable default would not be caught here');
      } else {
        add('codex default model', 'PASS', named + '; model cache agrees with codex ' + parity.cli);
      }
    }
  }

}

// --- report -------------------------------------------------------------------
// The summary must never contradict the lines above it. "all green" printed over
// an install-drift WARN is how 4 commits of guard code sat uninstalled while this
// tool reported success — the exact "behind a success message" failure
// lib-install.js was written to end. WARN still does not fail the run (exit
// semantics unchanged); it just no longer gets to call itself green.
const failed = results.filter((r) => r.status === 'FAIL');
const warned = results.filter((r) => r.status === 'WARN');
const summary = failed.length ? `${failed.length} FAIL — fix the above, then re-run`
  : warned.length ? `no FAIL, ${warned.length} WARN — read the ⚠ line(s) above`
    : 'all green';
if (JSON_OUT) {
  process.stdout.write(JSON.stringify({ mode: STATIC ? 'static' : 'full', home: HOME, results, summary, ok: !failed.length }, null, 2) + '\n');
} else {
  const GLYPH = { PASS: '✓', WARN: '⚠', FAIL: '✗', INFO: '·' };
  const w = Math.max(...results.map((r) => r.check.length));
  console.log(`rstaff health — ${STATIC ? 'static (repo-only)' : 'full'} — control repo: ${HOME}`);
  for (const r of results) console.log(`  ${GLYPH[r.status]} ${r.check.padEnd(w)}  ${r.status.padEnd(4)}  ${r.note}`);
  console.log(`health: ${summary}`);
}
process.exit(failed.length ? 1 : 0);
}

if (require.main === module) runHealth();

module.exports = { checkNode, checkGeminiProject, checkGeminiCli, checkGeminiAdc, checkPluginLoads, PRE_0_18_GEMINI_FIX };
