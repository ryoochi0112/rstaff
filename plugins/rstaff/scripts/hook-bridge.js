#!/usr/bin/env node
// Runs rstaff's own plugin hooks from settings.json. An organization policy with
// allowManagedHooksOnly stops every plugin hook, guards included. Some of those
// policies ship a managed hook that runs the hooks listed in settings.json; one
// entry per event there, calling this file, brings rstaff's hooks back. Only the
// human adds the entries: this file prints them and never writes settings.
//   node hook-bridge.js            # hook mode: event JSON on stdin
//   node hook-bridge.js settings   # print the "hooks" block for settings.json
//   node hook-bridge.js check      # exit 1, with the fix, while the policy blocks the hooks
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { locate } = require('./locate.js');

const SELF = 'scripts/hook-bridge.js';
// The rstaff plugins that ship hooks. Other plugins' hooks are not rstaff's to run.
const PLUGINS = ['rstaff', 'rstaff-usage', 'rstaff-engineer', 'rstaff-backlog'];
// Resolved at run time through the plugin registry, so a new version needs no new entry.
const COMMAND = 'node "$(jq -r \'.plugins["rstaff@rstaff"][0].installPath\' '
  + `"\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/installed_plugins.json")/${SELF}"`;

// Every hook the installed rstaff plugins declare: { event, matcher, command, timeout, root }.
// Each plugin loads on its own: one that ships no hooks, as older versions did, or a
// broken hooks.json must not turn off the other plugins' guards.
function declared(roots = PLUGINS.map((name) => locate(name)).filter(Boolean)) {
  return roots.flatMap((root) => {
    const file = path.join(root, 'hooks', 'hooks.json');
    if (!fs.existsSync(file)) return [];
    try {
      return Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')).hooks).flatMap(([event, entries]) => entries.flatMap((entry) =>
        entry.hooks.map(({ command, timeout }) => ({ event, matcher: entry.matcher || '*', command, timeout, root }))));
    } catch (e) {
      process.stderr.write(`rstaff hook-bridge: skipped ${file}: ${e.message}\n`);
      return [];
    }
  });
}

function matches(hook, input) {
  if (hook.event !== input.hook_event_name) return false;
  const subject = { PreToolUse: input.tool_name, SessionStart: input.source }[hook.event];
  return hook.matcher === '*' || subject === undefined || hook.matcher.split('|').includes(subject);
}

function runHook(hook, stdin) {
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', `exec ${hook.command}`], {
      env: { ...process.env, CLAUDE_PLUGIN_ROOT: hook.root }, timeout: (hook.timeout || 60) * 1000, killSignal: 'SIGKILL',
    });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.stdin.on('error', () => {}); // a hook may exit without reading its input
    child.on('error', (e) => resolve({ code: 1, out: '', err: e.message }));
    child.on('close', (code) => resolve({ code, out, err }));
    child.stdin.end(stdin);
  });
}

// One JSON document out, because Claude Code reads several as plain text and drops the
// decision. A deny or block goes out alone; else an ask leads, and every context and
// message is kept.
function merge(docs) {
  const rank = (doc) => {
    const decision = (doc.hookSpecificOutput || {}).permissionDecision;
    return decision === 'deny' || doc.decision === 'block' ? 2 : decision === 'ask' ? 1 : 0;
  };
  const [lead, ...rest] = [...docs].sort((a, b) => rank(b) - rank(a));
  if (!rest.length || rank(lead) === 2) return lead;
  const join = (values) => values.filter(Boolean).join('\n') || undefined;
  const contexts = docs.map((doc) => (doc.hookSpecificOutput || {}).additionalContext);
  return { ...lead, systemMessage: join(docs.map((doc) => doc.systemMessage)),
    hookSpecificOutput: { ...rest[0].hookSpecificOutput, ...lead.hookSpecificOutput, additionalContext: join(contexts) } };
}

// Runs the event's hooks side by side, as Claude Code does. Exit 2 blocks and its
// stderr is the reason; a hook that fails, or prints no JSON, is left out.
async function runEvent(stdin, hooks = declared()) {
  const input = JSON.parse(stdin);
  const results = await Promise.all(hooks.filter((hook) => matches(hook, input)).map((hook) => runHook(hook, stdin)));
  const block = results.find((r) => r.code === 2);
  if (block) return { code: 2, out: '', err: block.err };
  let err = results.map((r) => r.err).join('');
  const docs = results.filter((r) => r.code === 0 && r.out.trim()).flatMap((r) => {
    try { return [JSON.parse(r.out)]; } catch (_) { err += `rstaff hook-bridge: left out a hook's output that is not JSON: ${r.out}\n`; return []; }
  });
  return { code: 0, out: docs.length ? `${JSON.stringify(merge(docs))}\n` : '', err };
}

// One entry per event the plugins use, with no matcher: hook-bridge.js matches the tool
// itself, so a new version that guards one more tool needs no new entry.
function settingsHooks(hooks = declared()) {
  const events = [...new Set(hooks.map((hook) => hook.event))];
  return Object.fromEntries(events.map((event) => [event, [{ hooks: [{ type: 'command', command: COMMAND }] }]]));
}

// ---- the policy -----------------------------------------------------------------
function managedFiles(configDir) {
  if (process.env.RSTAFF_MANAGED_SETTINGS) return [process.env.RSTAFF_MANAGED_SETTINGS]; // tests
  const prefs = '/Library/Managed Preferences';
  const dir = process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code';
  let dropIns = [];
  try { dropIns = fs.readdirSync(path.join(dir, 'managed-settings.d')).map((f) => path.join(dir, 'managed-settings.d', f)); } catch (_) {}
  return [path.join(prefs, os.userInfo().username, 'com.anthropic.claudecode.plist'),
    path.join(prefs, 'com.anthropic.claudecode.plist'), path.join(dir, 'managed-settings.json'), ...dropIns,
    path.join(configDir, 'remote-settings.json')];
}
// The managed settings file that blocks plugin hooks, or null.
function blockingPolicy(configDir) {
  return managedFiles(configDir).find((file) => {
    if (!fs.existsSync(file)) return false;
    if (file.endsWith('.plist')) {
      const r = spawnSync('plutil', ['-extract', 'allowManagedHooksOnly', 'raw', '-o', '-', file], { encoding: 'utf8' });
      return r.status === 0 && r.stdout.trim() === 'true';
    }
    try { return JSON.parse(fs.readFileSync(file, 'utf8')).allowManagedHooksOnly === true; } catch (_) { return false; }
  }) || null;
}

// policy: the file that blocks plugin hooks, or null. installed: the copy the entry
// starts has this file. missing: events without the exact entry in settings.json, since a
// narrowed matcher or an edited command can leave a guard off. leftover: any entry at all.
function bridgeState(configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  const read = (...file) => { try { return JSON.parse(fs.readFileSync(path.join(configDir, ...file), 'utf8')); } catch (_) { return null; } };
  const { hooks } = read('settings.json') || {};
  const [copy] = ((read('plugins', 'installed_plugins.json') || {}).plugins || {})['rstaff@rstaff'] || [];
  const bridges = (entry) => entry && !entry.matcher && [].concat(entry.hooks || []).some((h) => h.type === 'command' && h.command === COMMAND);
  return {
    policy: blockingPolicy(configDir),
    installed: Boolean(copy && copy.installPath && fs.existsSync(path.join(copy.installPath, SELF))),
    missing: Object.keys(settingsHooks()).filter((event) => ![].concat((hooks || {})[event] || []).some(bridges)),
    leftover: JSON.stringify(hooks || {}).includes(SELF),
  };
}

async function main([mode]) {
  if (mode === 'settings') {
    process.stdout.write(`${JSON.stringify({ hooks: settingsHooks() }, null, 2)}\n`);
  } else if (mode === 'check') {
    const { policy, installed, missing } = bridgeState();
    if (!policy || (installed && !missing.length)) return;
    process.exitCode = 1;
    const why = `${policy} sets allowManagedHooksOnly, so Claude Code runs no plugin hook: rstaff's guards are off.\n`;
    if (!installed) {
      process.stdout.write(`${why}The installed rstaff plugin has no ${SELF}: update it first, then run this again.\n`);
      return;
    }
    process.stdout.write(`${why}If your organization's managed hooks run the hooks in settings.json, merge this block into\n`
      + '~/.claude/settings.json and open a fresh session. Events they do not forward stay off.\n'
      + `${JSON.stringify({ hooks: settingsHooks() }, null, 2)}\n`);
  } else {
    const r = await runEvent(fs.readFileSync(0, 'utf8'));
    process.stderr.write(r.err);
    process.stdout.write(r.out);
    process.exitCode = r.code;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`rstaff hook-bridge: ${e.message}\n`); process.exitCode = 1; });
}

module.exports = { PLUGINS, declared, runEvent, settingsHooks, bridgeState };
