'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const PLUGINS = path.join(ROOT, 'plugins');
const CORE = path.join(PLUGINS, 'rstaff');
const ENGINEER = path.join(PLUGINS, 'rstaff-engineer');
// The core manifest carries the release version; rstaff.json is absent from the public tree.
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', 'rstaff', '.claude-plugin', 'plugin.json'), 'utf8')).version;
const MOVED = [
  ...['qa', 'land', 'secaudit', 'research'].map(name => `commands/${name}.md`),
  ...['loop-brakes', 'surgical-changes', 'git-workflow', 'testing', 'session-hygiene', 'review-severity']
    .map(name => `rules/${name}.md`),
];
// The engineering loop was removed in 0.14.1; pstack drives engineering tasks.
const REMOVED = [
  ...['design', 'build', 'dispatch', 'sweep', 'replan'].map(name => `commands/${name}.md`),
  'skills/parallel-build', 'agents', 'schemas', 'scripts/runner', 'evals',
];

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? files(file) : entry.isFile() ? [file] : [];
  });
}

const markdownFiles = dir => files(dir).filter(file => file.endsWith('.md'));

test('rstaff-engineer manifest is at the release version and depends on core, PM, superpowers and pstack', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ENGINEER, '.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'rstaff-engineer');
  assert.equal(manifest.version, VERSION);
  assert.deepEqual(manifest.dependencies, ['rstaff', 'rstaff-pm', 'superpowers@superpowers-marketplace', 'pstack@cursor-plugins']);
});

test('engineer owns every moved unit and core owns none', () => {
  for (const relative of MOVED) {
    assert.equal(fs.existsSync(path.join(ENGINEER, relative)), true, `engineer missing ${relative}`);
    assert.equal(fs.existsSync(path.join(CORE, relative)), false, `core still ships ${relative}`);
  }
});

test('the removed engineering loop ships nowhere and the pstack rule is present', () => {
  for (const relative of REMOVED) {
    assert.equal(fs.existsSync(path.join(ENGINEER, relative)), false, `engineer still ships ${relative}`);
  }
  for (const relative of ['hooks/completion-gate.js', 'hooks/verify-recorder.js', 'scripts/verify-run.js', 'scripts/lib-gate.js']) {
    assert.equal(fs.existsSync(path.join(CORE, relative)), false, `core still ships ${relative}`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'bin/rstaff')), false);
  const rule = fs.readFileSync(path.join(ENGINEER, 'rules/pstack-precedence.md'), 'utf8');
  assert.match(rule, /`\/pstack:poteto-mode`/);
  assert.match(rule, /Never `autopilot-full`/);
  assert.ok(rule.split('\n').length <= 45);
});

test('core commands are exactly health setup prune note repeats and old filenames ship nowhere', () => {
  assert.deepEqual(fs.readdirSync(path.join(CORE, 'commands')).sort(), ['health.md', 'note.md', 'prune.md', 'repeats.md', 'setup.md']);
  assert.equal(fs.existsSync(path.join(CORE, 'agents')), false, 'core ships no agents since the reviewer retired');
  for (const file of files(PLUGINS)) {
    assert.ok(!['plan.md', 'batch.md'].includes(path.basename(file)), `old command filename: ${file}`);
  }
});

test('engineer markdown local and locate paths resolve in their owning plugins', () => {
  let directReferences = 0;
  let locatedReferences = 0;
  for (const file of markdownFiles(ENGINEER)) {
    const text = fs.readFileSync(file, 'utf8');
    const located = /\$\(node\s+["']?\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/locate\.js["']?\s+([a-z][a-z0-9-]*)\)\/([A-Za-z0-9._/-]+)/g;
    for (const match of text.matchAll(located)) {
      locatedReferences++;
      assert.ok(['rstaff', 'rstaff-delegation'].includes(match[1]), `${file}: unexpected plugin ${match[1]}`);
      assert.equal(fs.existsSync(path.join(PLUGINS, match[1], match[2])), true, `${file}: missing located ${match[2]}`);
    }
    for (const match of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([A-Za-z0-9._/-]+)/g)) {
      directReferences++;
      assert.equal(fs.existsSync(path.join(ENGINEER, match[1])), true, `${file}: missing local ${match[1]}`);
    }
  }
  assert.ok(directReferences > 0);
  assert.ok(locatedReferences > 0);
});

test('engineer review-round calls all locate core', () => {
  const callers = [
    'commands/land.md', 'commands/review.md',
  ];
  for (const relative of callers) {
    const text = fs.readFileSync(path.join(ENGINEER, relative), 'utf8');
    assert.ok(text.includes('$(node "${CLAUDE_PLUGIN_ROOT}/scripts/locate.js" rstaff)/scripts/lib-review-rounds.js'), relative);
  }
  for (const file of markdownFiles(ENGINEER)) {
    assert.ok(!fs.readFileSync(file, 'utf8').includes('${CLAUDE_PLUGIN_ROOT}/scripts/lib-review-rounds.js'), file);
  }
});

test('the review command records with the CLI placeholders and never records twice', () => {
  const R = require(path.join(CORE, 'scripts', 'lib-review-rounds.js'));
  const text = fs.readFileSync(path.join(ENGINEER, 'commands/review.md'), 'utf8');
  for (const [field, placeholder] of Object.entries(R.MEMO_PLACEHOLDERS)) {
    assert.ok(text.includes(`--${field} "${placeholder}"`), `review record omits --${field}`);
  }
  assert.match(text, /--mode whole/);
  assert.match(text, /do not\s+record again\. Rerun `status`/);
  assert.match(text, /`pstack:interrogate`/);
  assert.match(text, /`general-purpose` subagent/);
});

test('renamed commands and moved namespaces leave no old references', () => {
  const oldCommands = /\/plan\b(?!\.[A-Za-z]|\/)|\/batch\b(?!\.[A-Za-z]|\/)|\brstaff:(?:plan|batch)\b/g;
  const oldNamespace = /\brstaff:(?:spec|build|dispatch|qa|land|replan|secaudit|research|grilling|parallel-build|implementer|feature-runner|loop-operator)\b/g;
  const scoped = ['plugins', 'maintainer', 'test', 'install'].flatMap(dir => files(path.join(ROOT, dir)))
    .concat(['Makefile', 'CLAUDE.md', 'docs/ROLES.md'].map(file => path.join(ROOT, file)));
  for (const file of scoped) {
    if (file === __filename) continue; // The guard names the forbidden references in its regex.
    // Historical usage mode remains readable after the namespace move.
    const text = fs.readFileSync(file, 'utf8').replace(
      file === path.join(PLUGINS, 'rstaff-usage/scripts/usage.js')
        ? /'subagent:rstaff:implementer'/g : /$^/g, '');
    assert.deepEqual([...text.matchAll(oldCommands)], [], file);
    assert.deepEqual([...text.matchAll(oldNamespace)], [], file);
  }
});

test('engineer is listed in the marketplace and installer validation', () => {
  const marketplace = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin/marketplace.json'), 'utf8'));
  const entry = marketplace.plugins.find(plugin => plugin.name === 'rstaff-engineer');
  assert.ok(entry);
  assert.equal(entry.source, './plugins/rstaff-engineer');
  assert.equal(entry.version, VERSION);
  assert.match(fs.readFileSync(path.join(ROOT, 'install/install-apply.sh'), 'utf8'),
    /"plugins\/rstaff-engineer\/\.claude-plugin\/plugin\.json"/);
});

test('engineer vendors locate.js byte-identically', () => {
  assert.deepEqual(fs.readFileSync(path.join(ENGINEER, 'scripts/locate.js')),
    fs.readFileSync(path.join(CORE, 'scripts/locate.js')));
});
