#!/usr/bin/env node
// The recipe map: one task-to-skill table in recipes.md. SessionStart injects it
// and README mirrors it under `## Recipes`. `sync-readme` rewrites that mirror.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { enabledSetting } = require('./locate.js');

const FILE = path.join(__dirname, '..', 'recipes.md');
const HEADING = '## Recipes';

const read = () => fs.readFileSync(FILE, 'utf8').trim();

// Line range [start, end) of the `## Recipes` section, heading included, or null.
function span(lines) {
  const start = lines.indexOf(HEADING);
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return [start, end < 0 ? lines.length : end];
}

// The README text between `## Recipes` and the next `## ` heading, or null.
function section(readme) {
  const lines = readme.split('\n');
  const at = span(lines);
  return at && lines.slice(at[0] + 1, at[1]).join('\n').trim();
}

// README with the section set to `recipes`: replaced in place, else inserted before `## More`.
function syncReadme(readme, recipes) {
  const lines = readme.split('\n');
  const more = lines.indexOf('## More');
  const [start, end] = span(lines) || [more, more];
  if (start < 0) throw new Error('README has neither `## Recipes` nor `## More`');
  return [...lines.slice(0, start), `${HEADING}\n\n${recipes.trim()}\n`, ...lines.slice(end)].join('\n');
}

// Table rows as { task, cell, skills }, header and separator dropped. `skills` are
// the skill names in the Skill cell, leading `/` stripped, in cell order.
function rows(recipes) {
  return recipes.split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').map((c) => c.trim()))
    .filter(([, task]) => task && task !== 'Task' && !/^:?-+:?$/.test(task))
    .map(([, task, cell = '']) => ({
      task, cell, skills: [...cell.matchAll(/`\/?([a-z0-9-]+:[a-z0-9-]+)`/g)].map((m) => m[1]),
    }));
}

// Skill names in the table's Skill column.
const skills = (recipes) => rows(recipes).flatMap((row) => row.skills);

// The folder of a plugin this session loads, or null. When Claude Code's plugin registry
// lists the plugin, it loads only if settings enable it: an install for another project
// is listed too, with no setting here. A cloud session has no registry and keeps the
// account's plugins side by side, so there a folder beside this plugin counts. When
// the registry lists rstaff itself, such a folder is only source, not an install.
function pluginDir(name, {
  configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
  projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd(),
  selfRoot = path.resolve(__dirname, '..'),
} = {}) {
  let plugins = {};
  try {
    plugins = JSON.parse(fs.readFileSync(path.join(configDir, 'plugins', 'installed_plugins.json'), 'utf8')).plugins || {};
  } catch (_) {}
  const installs = (plugin) => Object.entries(plugins)
    .filter(([id, entries]) => id.startsWith(`${plugin}@`) && Array.isArray(entries))
    .flatMap(([id, entries]) => entries
      .filter((e) => e && typeof e.installPath === 'string' && fs.existsSync(e.installPath))
      .map((e) => ({ id, dir: e.installPath })));
  const found = installs(name);
  if (found.length) return (found.find(({ id }) => enabledSetting(configDir, projectDir, id)) || { dir: null }).dir;
  const beside = path.join(selfRoot, '..', name);
  return !installs('rstaff').length && fs.existsSync(path.join(beside, '.claude-plugin', 'plugin.json')) ? beside : null;
}

// The map without the rows whose plugin this session cannot load, and without the
// pstack note when pstack is one of them. '' when no row is left.
function installed(recipes, opts) {
  const missing = new Set(skills(recipes).map((s) => s.split(':')[0]).filter((plugin) => !pluginDir(plugin, opts)));
  const lines = recipes.split('\n').filter((line) => !skills(line).some((s) => missing.has(s.split(':')[0]))
    && !(missing.has('pstack') && line.includes('`pstack:`')));
  return lines.some((line) => skills(line).length) ? lines.join('\n').trim() : '';
}

// The map as SessionStart prints it: the pstack wildcard replaced by the installed
// folder, so the model can Read the SKILL.md without resolving a glob first.
// Unchanged when pstack is not found. README keeps the wildcard (it is per machine).
function render(recipes, opts) {
  const dir = pluginDir('pstack', opts);
  return dir ? recipes.split('~/.claude/plugins/cache/*/pstack/*/').join(`${dir}/`) : recipes;
}

module.exports = { read, section, syncReadme, rows, skills, pluginDir, installed, render };

if (require.main === module) {
  const [cmd, readmePath = path.join(__dirname, '..', '..', '..', 'README.md')] = process.argv.slice(2);
  if (cmd !== 'sync-readme') {
    process.stderr.write('usage: lib-recipes.js sync-readme [readmePath]\n');
    process.exit(2);
  }
  fs.writeFileSync(readmePath, syncReadme(fs.readFileSync(readmePath, 'utf8'), read()));
}
