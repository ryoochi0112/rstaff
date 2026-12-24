'use strict';
// The bridge that runs rstaff's plugin hooks from settings.json while an
// organization policy (allowManagedHooksOnly) blocks every plugin hook.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const BRIDGE = path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'hook-bridge.js');
const { PLUGINS, declared, runEvent, settingsHooks } = require(BRIDGE);
const TREE = declared(PLUGINS.map((name) => path.join(ROOT, 'plugins', name)));
const { bashDeny } = require('../maintainer/lib-guard-payloads.js');

function tmp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-bridge-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// A user's home whose registry installs core from this tree, with a managed policy file.
function machine(t, { managedOnly = true, settings = {}, installPath = path.join(ROOT, 'plugins', 'rstaff') } = {}) {
  const home = tmp(t);
  const config = path.join(home, '.claude');
  fs.mkdirSync(path.join(config, 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ plugins: { 'rstaff@rstaff': [{ installPath }] } }));
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify(settings));
  const policy = path.join(home, 'managed.json');
  fs.writeFileSync(policy, JSON.stringify({ allowManagedHooksOnly: managedOnly }));
  fs.mkdirSync(path.join(home, 'control', 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(home, 'control', 'rstaff.json'), '{"rstaff":"control-repo"}');
  return { home, policy, env: { PATH: process.env.PATH, HOME: home, RSTAFF_HOME: path.join(home, 'control'), RSTAFF_MANAGED_SETTINGS: policy } };
}
const cli = (m, ...args) => spawnSync(process.execPath, [BRIDGE, ...args], { encoding: 'utf8', env: m.env, cwd: m.home });
function health(m) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'health.js'), '--json'],
    { encoding: 'utf8', env: m.env, cwd: m.home });
  return JSON.parse(r.stdout).results.find((row) => row.check === 'hook policy');
}
// Hooks of a stub plugin: each is a node one-liner.
const stub = (event, matcher, code, timeout = 10) => ({ event, matcher, timeout, root: '/stub', command: `node -e '${code}'` });
const pre = (tool) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool });

test('the bridge covers every plugin that ships hooks', () => {
  const shipping = fs.readdirSync(path.join(ROOT, 'plugins')).filter((p) => fs.existsSync(path.join(ROOT, 'plugins', p, 'hooks', 'hooks.json')));
  assert.deepEqual([...PLUGINS].sort(), shipping.sort());
});

test('the settings block runs the real guards: a denied command is denied, a harmless one passes', (t) => {
  const m = machine(t);
  const { hooks } = JSON.parse(cli(m, 'settings').stdout);
  const run = (command) => spawnSync('/bin/sh', ['-c', hooks.PreToolUse[0].hooks[0].command], {
    encoding: 'utf8', env: m.env, cwd: m.home,
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 's', cwd: m.home, tool_input: { command } }),
  });
  const denied = run(bashDeny[0].command);
  assert.equal(denied.status, 0, denied.stderr);
  assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(run('ls').stdout, '');
});

test('the settings block has one entry per event the hooks use, and no tool list that a new version could outgrow', () => {
  const block = settingsHooks(TREE);
  assert.deepEqual(Object.keys(block).sort(), [...new Set(TREE.map((h) => h.event))].sort());
  for (const entries of Object.values(block)) assert.deepEqual(entries.map((entry) => entry.matcher), [undefined]);
});

test('a plugin with no hooks.json, or a broken one, never turns off another plugin\'s guard', (t) => {
  const old = tmp(t);
  const broken = tmp(t);
  fs.mkdirSync(path.join(broken, 'hooks'));
  fs.writeFileSync(path.join(broken, 'hooks', 'hooks.json'), '{');
  const core = path.join(ROOT, 'plugins', 'rstaff');
  assert.deepEqual(declared([old, broken, core]), declared([core]));
  assert.ok(declared([core]).some((h) => h.command.includes('guard-bash.js')));
});

test('several hooks that answer give one JSON document: deny or block wins, then ask, and context is kept', async () => {
  const says = (doc) => stub('PreToolUse', '*', `console.log(JSON.stringify(${JSON.stringify(doc)}))`);
  const context = (text) => ({ systemMessage: `m-${text}`, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } });
  const decides = (d) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d, permissionDecisionReason: d } });
  const run = async (...docs) => JSON.parse((await runEvent(pre('Bash'), docs.map(says))).out);
  assert.deepEqual(await run(context('a'), decides('ask'), decides('deny')), decides('deny'));
  assert.deepEqual(await run(context('a'), { decision: 'block', reason: 'r' }), { decision: 'block', reason: 'r' });
  assert.deepEqual(await run(context('a'), decides('ask'), context('b')),
    { systemMessage: 'm-a\nm-b', hookSpecificOutput: { ...decides('ask').hookSpecificOutput, additionalContext: 'a\nb' } });
  assert.deepEqual(await run(context('a'), context('b')),
    { systemMessage: 'm-a\nm-b', hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'a\nb' } });
});

test('only hooks whose matcher fits the tool or the session source run, with their plugin root set', async () => {
  const hooks = [stub('PreToolUse', 'Bash|Write', 'console.log(JSON.stringify(process.env.CLAUDE_PLUGIN_ROOT))'), stub('PreToolUse', 'Skill', 'console.log("1")'),
    stub('SessionStart', 'startup|resume', 'console.log("2")'), stub('SessionStart', '*', 'console.log("3")')];
  assert.equal((await runEvent(pre('Write'), hooks)).out, '"/stub"\n');
  assert.equal((await runEvent(pre('Read'), hooks)).out, '');
  assert.equal((await runEvent(JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact' }), hooks)).out, '3\n');
});

test('a hook that exits 2 blocks with its reason; one that fails or hangs hides no other hook', async () => {
  const says = stub('PreToolUse', '*', 'console.log("1")');
  const blocked = await runEvent(pre('Bash'), [says, stub('PreToolUse', '*', 'console.error("why"); process.exit(2)')]);
  assert.deepEqual([blocked.code, blocked.out, blocked.err], [2, '', 'why\n']);
  const rest = await runEvent(pre('Bash'), [stub('PreToolUse', '*', 'console.log("9"); process.exit(1)'), stub('PreToolUse', '*', 'setInterval(() => {}, 1000)', 1), says]);
  assert.deepEqual([rest.code, rest.out], [0, '1\n']);
});

test('health and check name the policy while it blocks the hooks, and are content once settings.json bridges them', (t) => {
  const bare = machine(t);
  const row = health(bare);
  assert.equal(row.status, 'FAIL');
  assert.ok(row.note.includes(bare.policy) && row.note.includes('hook-bridge.js" check'), row.note);
  const check = cli(bare, 'check');
  assert.equal(check.status, 1);
  assert.ok(check.stdout.includes('"PreToolUse"'));

  const bridged = machine(t, { settings: { hooks: settingsHooks(TREE) } });
  assert.equal(health(bridged).status, 'PASS');
  assert.deepEqual([cli(bridged, 'check').status, cli(bridged, 'check').stdout], [0, '']);

  const { PreToolUse, ...partial } = settingsHooks(TREE);
  assert.match(health(machine(t, { settings: { hooks: partial } })).note, /PreToolUse not bridged/);
});

test('health never passes when an entry cannot run every guard: a narrowed matcher, an edited command, an installed copy without the bridge', (t) => {
  const hooks = settingsHooks(TREE);
  const [entry] = hooks.PreToolUse;
  for (const bad of [{ ...entry, matcher: 'Skill' }, { hooks: [{ type: 'command', command: 'node /gone/scripts/hook-bridge.js' }] }]) {
    assert.match(health(machine(t, { settings: { hooks: { ...hooks, PreToolUse: [bad] } } })).note, /PreToolUse not bridged/);
  }
  const old = machine(t, { settings: { hooks }, installPath: tmp(t) });
  assert.equal(health(old).status, 'FAIL');
  assert.match(health(old).note, /update the rstaff plugin/);
  assert.equal(cli(old, 'check').status, 1);
  assert.doesNotMatch(cli(old, 'check').stdout, /"PreToolUse"/, 'no entry is offered that would point at a missing file');
});

test('without the policy health is silent, and warns when leftover bridge entries run every hook twice', (t) => {
  assert.equal(health(machine(t, { managedOnly: false })), undefined);
  assert.equal(cli(machine(t, { managedOnly: false }), 'check').status, 0);
  const leftover = health(machine(t, { managedOnly: false, settings: { hooks: settingsHooks(TREE) } }));
  assert.equal(leftover.status, 'WARN');
  assert.match(leftover.note, /twice/);
});
