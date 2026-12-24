#!/usr/bin/env node
// The recipe map: one task-to-skill table in recipes.md. SessionStart injects it
// and README mirrors it under `## Recipes`. `sync-readme` rewrites that mirror.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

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

// The installed pstack folder from Claude Code's plugin registry, or null.
function pstackDir(configDir) {
  try {
    const { plugins } = JSON.parse(fs.readFileSync(path.join(configDir, 'plugins', 'installed_plugins.json'), 'utf8'));
    for (const [key, entries] of Object.entries(plugins || {})) {
      if (!key.startsWith('pstack@') || !Array.isArray(entries)) continue;
      const hit = entries.find((e) => e && typeof e.installPath === 'string' && fs.existsSync(e.installPath));
      if (hit) return hit.installPath;
    }
  } catch (_) {}
  return null;
}

// The map as SessionStart prints it: the pstack wildcard replaced by the installed
// folder, so the model can Read the SKILL.md without resolving a glob first.
// Unchanged when pstack is not found. README keeps the wildcard (it is per machine).
function render(recipes, { configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude') } = {}) {
  const dir = pstackDir(configDir);
  return dir ? recipes.split('~/.claude/plugins/cache/*/pstack/*/').join(`${dir}/`) : recipes;
}

module.exports = { read, section, syncReadme, rows, skills, render };

if (require.main === module) {
  const [cmd, readmePath = path.join(__dirname, '..', '..', '..', 'README.md')] = process.argv.slice(2);
  if (cmd !== 'sync-readme') {
    process.stderr.write('usage: lib-recipes.js sync-readme [readmePath]\n');
    process.exit(2);
  }
  fs.writeFileSync(readmePath, syncReadme(fs.readFileSync(readmePath, 'utf8'), read()));
}
