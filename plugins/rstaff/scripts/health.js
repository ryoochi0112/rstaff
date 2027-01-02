#!/usr/bin/env node
// /rstaff:health — are the safety hooks actually wired up and running?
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
const { isCloud, CLOUD_NO_HOME, cloudHomeFix, defaultHome, syncedDir } = require('./cloud.js');
const { pluginDir } = require('./plugin-dir.js');
const CREATE_HOME = "mkdir -p ~/rstaff-home/profiles && echo '{\"rstaff\":\"control-repo\"}' > ~/rstaff-home/rstaff.json && export RSTAFF_HOME=~/rstaff-home";

const exists = (p) => { try { return fs.existsSync(p); } catch (_) { return false; } };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch (_) { return 0; } };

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

// Plugins that left rstaff, in 0.21.0 and 0.22.0. Claude Code stops loading an installed copy once the
// marketplace is refreshed, and lists it as failed to load until it is uninstalled.
const RETIRED = ['rstaff-engineer', 'rstaff-pm', 'rstaff-backlog', 'rstaff-delegation', 'rstaff-usage', 'rstaff-ds', 'rstaff-ai'];
const isRetired = (id) => RETIRED.some((name) => id === `${name}@rstaff` || id === `${name}@synced`);

// Never advise an uninstall here. Health cannot tell whether a reinstall would work, and a
// person who follows the advice while it does not is left without the safety hooks.
function loadFix(p) {
  if ((p.errors || []).some(e => /^Marketplace .* failed to load/.test(e))) {
    // An install fetches a damaged GitHub copy of the marketplace again, and removes nothing.
    return `claude plugin install ${p.id}. If that fails, restore the folder rstaff was added from, or run claude plugin marketplace add <its new path>. Then start a new session`;
  }
  if (p.readFromFolder) return `correct or restore the files in ${p.readFromFolder}, then start a new session`;
  return `repair it by hand, because health cannot tell whether a reinstall would work. The error names the problem, and the installed copy is in ${p.installPath || '~/.claude/plugins/cache/rstaff'}`;
}

function checkPluginLoads(spawn = spawnSync) {
  try {
    const result = spawn('claude', ['plugin', 'list', '--json'], { encoding: 'utf8', timeout: 10000 });
    if (result.status !== 0) return { status: 'INFO', note: 'claude unavailable — skipping plugin load checks' };
    const list = pluginList(result.stdout).filter(p => /^rstaff(?:-[a-z0-9-]+)?@(?:rstaff|synced)$/.test(p.id) && !isRetired(p.id));
    const failed = list.filter(p => p.loaded === false || p.status === 'failed to load'
      || p.status === 'not loaded' || (Array.isArray(p.errors) && p.errors.length > 0));
    if (failed.some(p => p.id.endsWith('@synced'))) return { status: 'WARN', note: `${failed.map(p => `${p.id} failed to load (${(p.errors || []).join('; ') || 'no error given'})`).join(', ')} — FIX: correct it in your claude.ai plugins (add a missing dependency there), then start a new session` };
    if (failed.length) return { status: 'WARN', note: `${failed.map(p => `${p.id} failed to load (${(p.errors || []).join('; ') || 'no error given'})`).join(', ')} — FIX: ${[...new Set(failed.map(loadFix))].join('; ')}` };
    return { status: 'PASS', note: `${list.length} installed rstaff plugin(s); no load failures reported` };
  } catch (_) {
    return { status: 'INFO', note: 'plugin list unavailable or unrecognized — skipping plugin load checks' };
  }
}

// What a retired plugin may have pulled in. Installing it again marks it as wanted, so the
// `claude plugin prune` that the CLI suggests after an uninstall does not remove it.
const KEEP = ['rstaff@rstaff', 'pstack@cursor-plugins', 'superpowers@superpowers-marketplace'];
function checkRetired(spawn = spawnSync) {
  try {
    const result = spawn('claude', ['plugin', 'list', '--json'], { encoding: 'utf8', timeout: 10000 });
    if (result.status !== 0) return { status: 'INFO', note: 'claude unavailable — skipped' };
    const all = [...new Set(pluginList(result.stdout).map((p) => p.id))];
    const ids = all.filter(isRetired);
    if (!ids.length) return { status: 'PASS', note: 'none installed' };
    const local = ids.filter((id) => id.endsWith('@rstaff'));
    const fix = [
      ...(local.length ? KEEP.filter((id) => all.includes(id)).map((id) => `claude plugin install ${id}`) : []),
      ...RETIRED.filter((name) => local.includes(`${name}@rstaff`)).map((name) => `claude plugin uninstall ${name}@rstaff`),
      ...(ids.length > local.length ? ['remove the @synced ones in your claude.ai plugins'] : []),
    ].join('; ');
    return { status: 'WARN', note: `${ids.join(', ')} left rstaff but are still installed — FIX: ${fix}` };
  } catch (_) {
    return { status: 'INFO', note: 'plugin list unavailable or unrecognized — skipped' };
  }
}

function checkNode(version = process.version) {
  const [major, minor] = String(version).replace(/^v/, '').split('.').map(Number);
  const ok = major > 22 || (major === 22 && minor >= 5);
  return ok ? { status: 'PASS', note: version }
    : { status: 'FAIL', note: `found ${version} — upgrade node to 22.5 or newer` };
}

function runHealth() {
const STATIC = process.argv.includes('--static');
const JSON_OUT = process.argv.includes('--json');
const PLUGIN = path.resolve(__dirname, '..');            // works installed or in-repo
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

// Read ~/.claude/settings.json once — it's the structured fallback signal.
// A parse FAILURE on an existing file is itself worth surfacing (a broken
// settings.json means the plugin/env won't load), so track it explicitly.
const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
let settings = null; let settingsBroken = false;
if (!STATIC && !offline() && exists(settingsPath)) {
  try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); }
  catch (_) { settingsBroken = true; }
}

// The control repo. A session gets the shell's RSTAFF_HOME, or the settings.json one when
// the shell has none, so a run from a terminal has to look there too.
const envHome = (process.env.RSTAFF_HOME || '').trim();
const settingsHome = String((settings && settings.env && settings.env.RSTAFF_HOME) || '').trim();
const envOk = Boolean(envHome) && exists(path.join(envHome, 'rstaff.json'));
const settingsOk = Boolean(settingsHome) && exists(path.join(settingsHome, 'rstaff.json'));
const HOME = !envHome && settingsOk && !isCloud() ? settingsHome : lib.resolveHome(process.cwd());

// 1. node version -----------------------------------------------------------
{ const node = checkNode(); add('node >= 22.5', node.status, node.note); }

// 2. manifests parse + hook scripts load -------------------------------------
{
  const manifests = [
    path.join(PLUGIN, '.claude-plugin', 'plugin.json'),
    path.join(PLUGIN, 'hooks', 'hooks.json'),
  ];
  const repoMarketplace = path.resolve(PLUGIN, '..', '..', '.claude-plugin', 'marketplace.json');
  const marketplace = exists(repoMarketplace) ? repoMarketplace
    : path.join(HOME, '.claude-plugin', 'marketplace.json');
  if (exists(marketplace)) manifests.push(marketplace);
  const bad = [];
  for (const m of manifests) {
    try { JSON.parse(fs.readFileSync(m, 'utf8')); } catch (_) { bad.push(m); }
  }
  const hooks = fs.readdirSync(path.join(PLUGIN, 'hooks')).filter((file) => file.endsWith('.js'));
  for (const h of hooks) {
    const r = sh(process.execPath, ['--check', path.join(PLUGIN, 'hooks', h)]);
    if (r.status !== 0) bad.push(`hooks/${h}`);
  }
  add('manifests + hook syntax', bad.length ? 'FAIL' : 'PASS', bad.length ? `broken: ${bad.join(', ')}` : `${manifests.length} manifests, ${hooks.length} hooks OK`);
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
  // Without one, review rounds and the hook marker go to ~/.rstaff.
  const optional = !envHome;
  add('control repo layout', markerOk ? (profilesOk ? 'PASS' : 'WARN') : (STATIC || optional ? 'INFO' : 'FAIL'),
    !markerOk ? (STATIC ? 'control repo absent — skipping control repo layout checks' : optional ? (isCloud() ? CLOUD_NO_HOME : `none, which is fine: review results go to ${HOME}. For profiles, create one: ${CREATE_HOME}`)
      : `RSTAFF_HOME=${envHome} has no rstaff.json — ${isCloud() ? cloudHomeFix(envHome) : `point it at your control repo, or create one: ${CREATE_HOME}`}`)
      : (profilesOk ? 'rstaff.json + profiles/' : 'no profiles/ dir yet — add profiles/<repo>.md to manage a repo'));
}

if (!STATIC) {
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
  //     "installed + enabled" is not "up to date": for a fetched marketplace the cache is keyed by
  //     version, so a stale copy is never re-copied and every session keeps
  //     running the hooks from whenever it was last installed. Two failure modes
  //     — versions differ (fixable with `claude plugin update`), or versions
  //     agree while plugin/ has moved (needs a release bump; nothing else can
  //     pick it up). Only meaningful with a source checkout, which owns plugin/.
  const SOURCE = require('./source-root.js').sourceRoot(HOME);
  const installCheck = path.join(SOURCE, 'maintainer', 'lib-install.js');
  const bridge = require('./hook-bridge.js').bridgeState(path.dirname(settingsPath));
  // A plugin from a local-folder marketplace runs from that folder, not from the cache. Under a
  // policy that blocks plugin hooks, hook-bridge.js runs the core hooks, and it uses the cache.
  const inPlace = {};
  try {
    for (const p of pluginList(sh('claude', ['plugin', 'list', '--json']).stdout)) if (p.readFromFolder && !(bridge.policy && p.id === 'rstaff@rstaff')) inPlace[p.id] = p.readFromFolder;
  } catch (_) {}
  if (exists(installCheck)) {
    const v = require(installCheck).checkInstall(SOURCE, undefined, { inPlace });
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
        const folder = inPlace['rstaff@rstaff'];
        const r = checkGuardPayloads({ pluginRoot: folder || (installed && installed.path), payloads, spawn,
          ...(folder && { fix: 'the hooks run from this folder, so correct or restore them there, then start a new session' }) });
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
      // (secret-scan on prompts and on tool calls), so
      // report both or the number reads as a module count and looks wrong.
      const modules = new Set(commands.map((c) => (c.match(/\/hooks\/([\w.-]+\.js)/) || [])[1]).filter(Boolean));
      add('guard delivery: plugin', 'PASS',
        `${modules.size} module(s) / ${commands.length} invocation(s) via hooks.json`
        + (exists(installCheck) ? " — whether the newest ones run: 'installed copy current'" : ''));
    } catch (_) {
      add('guard delivery: plugin', 'FAIL', 'hooks.json unreadable — no plugin-delivered guard is running');
    }

  }

  // 7d. a managed policy that blocks every plugin hook ----------------------------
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
    const setBoth = 'export RSTAFF_HOME=<control repo path> in your shell profile and set env.RSTAFF_HOME in ~/.claude/settings.json';
    // One environment variable reaches every process of a cloud session, hooks included.
    if (isCloud() && envOk) add('RSTAFF_HOME', 'PASS', envHome);
    else if (isCloud() && exists(path.join(HOME, 'rstaff.json'))) add('RSTAFF_HOME', 'WARN', `unset/invalid; ${HOME} was found from this folder only — set RSTAFF_HOME=${HOME} as an environment variable in the cloud environment's settings, then start a new session`);
    else if (isCloud()) add('RSTAFF_HOME', envHome ? 'FAIL' : 'INFO', envHome ? cloudHomeFix(envHome) : 'unset — optional in a cloud session');
    else if (envOk && settingsOk && envHome !== settingsHome) add('RSTAFF_HOME', 'WARN', `shell (${envHome}) and settings.json (${settingsHome}) disagree`);
    else if (envOk !== settingsOk && envHome && settingsHome) add('RSTAFF_HOME', 'WARN', `${envOk ? 'settings.json' : 'the shell'} names ${envOk ? settingsHome : envHome}, which has no rstaff.json — ${setBoth}`);
    else if (envOk || settingsOk) add('RSTAFF_HOME', envOk && settingsOk ? 'PASS' : 'WARN', envOk && settingsOk ? envHome : `only ${envOk ? 'shell env' : 'settings.json'} sets it — ${setBoth}`);
    else if (envHome || settingsHome) add('RSTAFF_HOME', 'FAIL', `${envHome || settingsHome} has no rstaff.json — ${setBoth}, or unset it`);
    else if (exists(path.join(HOME, 'rstaff.json')) && HOME !== defaultHome()) add('RSTAFF_HOME', 'WARN', `unset; ${HOME} was found from this folder only — ${setBoth}`);
    else add('RSTAFF_HOME', 'INFO', `unset, so rstaff uses ${HOME} — optional`);
  }

  // 9. hooks live: the marker guard-context.js writes on every prompt --------------
  {
    // A cloud session starts on a fresh disk, so there a marker of any age is its own.
    // Elsewhere a session may have resolved another control repo than this run did, so the
    // newest marker in any of those places is the proof.
    const marker = [...new Set(isCloud() ? [defaultHome()] : [HOME, envHome, settingsHome, defaultHome()])].filter(Boolean)
      .map((dir) => path.join(dir, 'var', 'sessions', '.last-prompt.json'))
      .sort((a, b) => mtime(b) - mtime(a))[0];
    const age = Date.now() - mtime(marker);
    const fresh = isCloud() || age < DAY;
    if (!exists(marker)) add('hooks fired', 'FAIL', 'no liveness marker yet — open a fresh Claude session, send one prompt, then re-run /rstaff:health');
    else add('hooks fired', fresh ? 'PASS' : 'FAIL', fresh ? `last fired ${Math.round(age / 60000)}m ago` : `marker is ${Math.round(age / DAY)}d old — ${bridge.policy ? "see 'hook policy'" : 'plugin may not be loading'}`);
  }

  // 11. product profile for cwd ---------------------------------------------------
  {
    const profile = path.join(HOME, 'profiles', `${lib.slug(process.cwd())}.md`);
    const how = exists(path.join(HOME, 'rstaff.json'))
      ? `; to name another command, copy ${path.join(PLUGIN, 'templates', 'profile.sample.md')} to ${profile}` : '';
    add('product profile (cwd)', exists(profile) ? 'PASS' : 'INFO', exists(profile) ? profile
      : `none for this folder, so /rstaff:review uses the check command in the project's instructions, or \`make verify\`${how}`);
  }

  // 11b. the section /rstaff:prep writes into a project ----------------------------
  {
    const prep = require('./prep.js');
    let row;
    try {
      const { file, version, current } = prep.status(process.cwd());
      if (version === null) row = ['INFO', 'none — type /rstaff:prep in a project to write down how work runs there'];
      else if (version < current) row = ['WARN', `${file} has v${version}, and this rstaff writes v${current} — type /rstaff:prep to update it; your own text stays`];
      else if (version > current) row = ['INFO', `${file} has v${version}, written by a newer rstaff than this one (v${current})`];
      else row = ['PASS', `${file}, v${version}`];
    } catch (e) {
      if (!(e instanceof prep.Refusal)) throw e;
      row = [process.cwd() === os.homedir() ? 'INFO' : 'WARN', e.message];
    }
    add('project section (cwd)', ...row);
  }

  // 12. /rstaff:review needs pstack, /rstaff:land needs gh -----------------------
  if (!offline()) {
    const pstack = pluginDir('pstack');
    add('pstack', pstack ? 'PASS' : 'WARN', pstack
      || `not installed — /rstaff:review stops without it: ${isCloud() ? 'add pstack in your claude.ai plugins' : 'claude plugin marketplace add cursor/plugins && claude plugin install pstack@cursor-plugins'}`);
  }
  {
    const r = sh('gh', ['auth', 'status']);
    add('gh auth', r.status === 0 ? 'PASS' : 'WARN', r.status === 0 ? 'authenticated' : 'gh unavailable/unauthenticated — /rstaff:land cannot merge (gh auth login)');
  }

  // A plugin that is installed and enabled can still fail to load.
  const loads = checkPluginLoads(sh);
  add('rstaff plugin loads', loads.status, loads.note);
  const retired = checkRetired(sh);
  add('retired rstaff plugins', retired.status, retired.note);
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

module.exports = { RETIRED, checkNode, checkPluginLoads, checkRetired };
