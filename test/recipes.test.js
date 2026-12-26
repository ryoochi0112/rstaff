// The recipe map (plugins/rstaff/recipes.md): SessionStart prints it inside the
// hook preview, README mirrors it, and every skill it names resolves.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HOOK = path.join(ROOT, 'plugins', 'rstaff', 'hooks', 'session-start.js');
const R = require(path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'lib-recipes.js'));
const recipes = fs.readFileSync(path.join(ROOT, 'plugins', 'rstaff', 'recipes.md'), 'utf8');
const tableRows = recipes.split('\n').filter((line) => line.startsWith('|'));
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
// Claude Code shows the model only a ~2KB preview of an over-cap hook output.
const PREVIEW = 2000;

const tmp = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), `rstaff-recipes-${tag}-`));
// A config folder whose registry lists `plugins`, each with an existing install folder,
// and whose settings enable them.
function installs(plugins) {
  const dir = tmp('installs');
  const entry = (p) => [`${p}@mkt`, [{ installPath: path.join(dir, p) }]];
  for (const p of plugins) fs.mkdirSync(path.join(dir, p));
  fs.mkdirSync(path.join(dir, 'plugins'));
  fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: Object.fromEntries(plugins.map(entry)) }));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: Object.fromEntries(plugins.map((p) => [`${p}@mkt`, true])) }));
  return dir;
}
const EVERY_PLUGIN = [...new Set(['rstaff', ...R.skills(recipes).map((s) => s.split(':')[0])])];
function sessionStart(cwd, env) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ cwd }), encoding: 'utf8', cwd, env: { PATH: process.env.PATH, ...env },
  });
  assert.equal(r.status, 0, r.stderr);
  return { ctx: JSON.parse(r.stdout).hookSpecificOutput.additionalContext, stdout: r.stdout };
}

test('the table has rows to check', () => {
  assert.ok(tableRows.length > 3, recipes);
});

test('AC1: session-start prints every row, the whole map inside the preview, in a product repo', () => {
  const ctrl = tmp('ctrl');
  const proj = tmp('proj');
  const cfg = installs(EVERY_PLUGIN);
  try {
    fs.writeFileSync(path.join(ctrl, 'rstaff.json'), '{"rstaff":"control-repo"}');
    fs.mkdirSync(path.join(ctrl, 'profiles'));
    // A full-size profile, so a recipe map printed after it would fall out of the preview.
    fs.writeFileSync(path.join(ctrl, 'profiles', `${path.basename(proj).toLowerCase()}.md`),
      `# profile\n**Verify (DoD):** \`make verify\`\n${'- focus line\n'.repeat(400)}`);
    const { ctx, stdout } = sessionStart(proj, { RSTAFF_HOME: ctrl, HOME: proj, CLAUDE_CONFIG_DIR: cfg });
    assert.match(ctx, /Product profile/, 'fixture profile must print, else the order check proves nothing');
    for (const row of tableRows) assert.ok(ctx.includes(row), `row missing: ${row}`);
    // Measured on the raw hook stdout in bytes, through the map's last line (the pstack note).
    const tail = JSON.stringify(R.render(recipes, { configDir: cfg }).trim().split('\n').pop()).slice(1, -1);
    const at = stdout.indexOf(tail);
    assert.ok(at >= 0, 'the map\'s last line is missing from stdout');
    const end = Buffer.byteLength(stdout.slice(0, at + tail.length));
    assert.ok(end <= PREVIEW, `the map ends at byte ${end} of stdout, past the ${PREVIEW}-byte preview`);
  } finally {
    fs.rmSync(cfg, { recursive: true, force: true });
    fs.rmSync(ctrl, { recursive: true, force: true });
    fs.rmSync(proj, { recursive: true, force: true });
  }
});

test('AC1: session-start prints every row when no control repo is found', () => {
  const lonely = tmp('lonely');
  const cfg = installs(EVERY_PLUGIN);
  try {
    const { ctx } = sessionStart(lonely, { HOME: lonely, CLAUDE_CONFIG_DIR: cfg });
    assert.match(ctx, /control repo NOT found/);
    for (const row of tableRows) assert.ok(ctx.includes(row), `row missing: ${row}`);
  } finally {
    fs.rmSync(cfg, { recursive: true, force: true });
    fs.rmSync(lonely, { recursive: true, force: true });
  }
});

test('session-start leaves out rows whose plugin is not installed', () => {
  const lonely = tmp('partial');
  const some = installs(['rstaff', 'superpowers']);
  const none = installs(['rstaff']);
  try {
    const { ctx } = sessionStart(lonely, { HOME: lonely, CLAUDE_CONFIG_DIR: some });
    for (const row of tableRows.slice(2)) {
      assert.equal(ctx.includes(row), R.skills(row)[0].startsWith('superpowers:'), row);
    }
    assert.doesNotMatch(ctx.slice(ctx.indexOf('## Recipes')), /pstack/, 'the pstack note stays only with a pstack row');
    const bare = sessionStart(lonely, { HOME: lonely, CLAUDE_CONFIG_DIR: none }).ctx;
    assert.match(bare, /control repo NOT found/);
    assert.ok(!bare.includes('## Recipes'), 'a map with no rows is left out');
  } finally {
    for (const dir of [lonely, some, none]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an unreadable recipe map is one line, never a broken hook', () => {
  const lonely = tmp('broken');
  try {
    const preload = path.join(lonely, 'throw-recipes.js');
    fs.writeFileSync(preload, "const M = require('node:module'); const load = M._load;\n"
      + "M._load = function (req, ...a) { if (req.endsWith('lib-recipes.js')) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return load.call(this, req, ...a); };\n");
    const { ctx } = sessionStart(lonely, { HOME: lonely, NODE_OPTIONS: `--require=${JSON.stringify(preload)}` });
    assert.match(ctx, /control repo NOT found/);
    assert.match(ctx, /^rstaff recipes: recipes\.md unreadable \(ENOENT\)$/m);
  } finally {
    fs.rmSync(lonely, { recursive: true, force: true });
  }
});

test('AC2: README mirrors recipes.md under ## Recipes', () => {
  assert.equal(R.section(readme), recipes.trim(),
    'README is out of sync: run node plugins/rstaff/scripts/lib-recipes.js sync-readme');
});

test('AC2: a row edited in only one place is a mismatch', () => {
  const row = tableRows[tableRows.length - 1];
  const edited = row.replace('|', '| edited');
  assert.notEqual(R.section(readme.replace(row, edited)), recipes.trim(), 'README edited alone');
  assert.notEqual(R.section(readme), recipes.replace(row, edited).trim(), 'recipes.md edited alone');
  assert.equal(R.section(R.syncReadme(readme.replace(row, edited), recipes)), recipes.trim(), 'sync repairs it');
});

test('AC2: sync-readme inserts the section before ## More when absent, and is idempotent', () => {
  const doc = '# Title\n\nIntro.\n\n## More\n\n- link\n';
  const synced = R.syncReadme(doc, recipes);
  assert.equal(R.section(synced), recipes.trim());
  assert.ok(synced.indexOf('## Recipes') < synced.indexOf('## More'));
  assert.ok(synced.endsWith('## More\n\n- link\n'));
  assert.equal(R.syncReadme(synced, recipes), synced);
});

// AC3: every skill the table names resolves to a skill or command file.
const names = R.skills(recipes);
const byPlugin = (pred) => names.filter((n) => pred(n.split(':')[0]));
const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const cache = path.join(configDir, 'plugins', 'cache');
const ls = (dir) => { try { return fs.readdirSync(dir); } catch (_) { return []; } };
// Installed copies of a peer plugin: <cache>/<marketplace>/<plugin>/<version>.
const peerVersions = (plugin) => ls(cache).flatMap((m) =>
  ls(path.join(cache, m, plugin)).map((v) => path.join(cache, m, plugin, v)));

test('AC3: every row names a skill, and every name has a known source', () => {
  for (const row of tableRows.slice(2)) assert.ok(R.skills(row).length, `no skill parsed from: ${row}`);
  const rstaffPlugins = ls(path.join(ROOT, 'plugins')).filter((p) => p.startsWith('rstaff'));
  const known = new Set([...rstaffPlugins, 'pstack', 'superpowers']);
  for (const name of names) assert.ok(known.has(name.split(':')[0]), `${name}: unknown plugin prefix`);
  for (const plugin of ['rstaff', 'pstack', 'superpowers']) {
    assert.ok(names.some((n) => n.startsWith(plugin)), `no ${plugin} skill named`);
  }
});

test('AC3: every rstaff skill in the table exists in this repo', () => {
  for (const name of byPlugin((p) => p.startsWith('rstaff'))) {
    const [plugin, skill] = name.split(':');
    const dir = path.join(ROOT, 'plugins', plugin);
    assert.ok(fs.existsSync(path.join(dir, 'skills', skill, 'SKILL.md'))
      || fs.existsSync(path.join(dir, 'commands', `${skill}.md`)), `${name} does not resolve`);
  }
});

for (const peer of ['pstack', 'superpowers']) {
  test(`AC3: every ${peer} skill in the table exists in the installed ${peer}`, (t) => {
    const versions = peerVersions(peer);
    if (!versions.length) return t.skip(`${peer} is not installed under ${cache}`);
    for (const name of byPlugin((p) => p === peer)) {
      const skill = name.split(':')[1];
      assert.ok(versions.some((v) => fs.existsSync(path.join(v, 'skills', skill, 'SKILL.md'))),
        `${name} is in no installed ${peer} (${versions.join(', ')})`);
    }
  });
}

// The pstack note names the installed pstack folder, so the model can Read the
// SKILL.md without first resolving a wildcard (the recipe-map falsifier run lost rows
// to an `ls` of the wildcard path that the session refused).
const GLOB = '~/.claude/plugins/cache/*/pstack/*/skills/<name>/SKILL.md';
function fakeConfig(tag, installPath) {
  const dir = tmp(tag);
  fs.mkdirSync(path.join(dir, 'plugins'));
  fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({
    version: 2, plugins: { 'pstack@cursor-plugins': [{ scope: 'user', installPath: installPath || path.join(dir, 'pstack', '0.15.48') }] },
  }));
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"enabledPlugins":{"pstack@cursor-plugins":true}}');
  return dir;
}

test('the source map carries the wildcard the hook resolves', () => {
  assert.ok(recipes.includes(GLOB), 'recipes.md no longer names the wildcard path; update render()');
});

test('render: the pstack wildcard becomes the installed pstack folder', () => {
  const cfg = fakeConfig('cfg');
  const pstack = path.join(cfg, 'pstack', '0.15.48');
  try {
    fs.mkdirSync(pstack, { recursive: true });
    const out = R.render(recipes, { configDir: cfg });
    assert.ok(out.includes(`\`${pstack}/skills/<name>/SKILL.md\``), out);
    assert.ok(!out.includes('*'), 'a wildcard survived');
    for (const row of tableRows) assert.ok(out.includes(row), `row changed: ${row}`);
  } finally {
    fs.rmSync(cfg, { recursive: true, force: true });
  }
});

test('render: no registry, no pstack entry, or a missing folder leaves the map as written', () => {
  const none = tmp('none');
  const gone = fakeConfig('gone', '/nonexistent/pstack/0.0.0');
  try {
    assert.equal(R.render(recipes, { configDir: none }), recipes);
    assert.equal(R.render(recipes, { configDir: gone }), recipes);
    fs.writeFileSync(path.join(gone, 'plugins', 'installed_plugins.json'), '{"plugins":{"other@x":[]}}');
    assert.equal(R.render(recipes, { configDir: gone }), recipes);
    fs.writeFileSync(path.join(gone, 'plugins', 'installed_plugins.json'), 'not json');
    assert.equal(R.render(recipes, { configDir: gone }), recipes);
  } finally {
    fs.rmSync(none, { recursive: true, force: true });
    fs.rmSync(gone, { recursive: true, force: true });
  }
});

test('session-start prints the resolved pstack folder, still inside the preview', () => {
  const ctrl = tmp('ctrl2');
  const proj = tmp('proj2');
  // A long install path: the real one is ~70 characters.
  const pstack = path.join(proj, 'x'.repeat(40), 'pstack', '0.15.48');
  try {
    fs.writeFileSync(path.join(ctrl, 'rstaff.json'), '{"rstaff":"control-repo"}');
    fs.mkdirSync(pstack, { recursive: true });
    const cfg = installs(EVERY_PLUGIN);
    const registry = path.join(cfg, 'plugins', 'installed_plugins.json');
    const parsed = JSON.parse(fs.readFileSync(registry, 'utf8'));
    parsed.plugins['pstack@mkt'][0].installPath = pstack;
    fs.writeFileSync(registry, JSON.stringify(parsed));
    const { ctx, stdout } = sessionStart(proj, { RSTAFF_HOME: ctrl, HOME: proj, CLAUDE_CONFIG_DIR: cfg });
    fs.rmSync(cfg, { recursive: true, force: true });
    const line = `Read \`${pstack}/skills/<name>/SKILL.md\` and follow it.`;
    assert.ok(ctx.includes(line), ctx.slice(0, 2500));
    const tail = JSON.stringify(line).slice(1, -1);
    const end = Buffer.byteLength(stdout.slice(0, stdout.indexOf(tail) + tail.length));
    assert.ok(end <= PREVIEW, `the map ends at byte ${end} of stdout, past the ${PREVIEW}-byte preview`);
  } finally {
    fs.rmSync(ctrl, { recursive: true, force: true });
    fs.rmSync(proj, { recursive: true, force: true });
  }
});
