// docs/naming.md holds the naming rules. This pins the ones a machine can check.
// Built-in names are covered by builtin-names.test.js.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ROOT = path.resolve(__dirname, '../..');
const PLUGIN = path.join(ROOT, 'plugins/rstaff');
const page = fs.readFileSync(path.join(ROOT, 'docs/naming.md'), 'utf8');

const OLDER_THAN_THE_RULES = new Set(['grilling']);
const shipped = [
  ...fs.readdirSync(path.join(PLUGIN, 'commands')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)),
  ...fs.readdirSync(path.join(PLUGIN, 'skills')),
].sort();
const names = (heading) => {
  const section = page.split(`## ${heading}\n`)[1].split('\n## ')[0];
  return section.split('\n').filter((line) => line.startsWith('| `')).flatMap((line) => [...line.split('|')[1].matchAll(/`([^`]+)`/g)].map((m) => m[1])).sort();
};

test('a command or skill name is one short word', () => {
  for (const name of [...shipped, ...names('Reserved')]) {
    if (!OLDER_THAN_THE_RULES.has(name)) assert.match(name, /^[a-z]{2,6}$/, name);
  }
});

test('the naming page lists every shipped name, and reserves none that is shipped or built in', () => {
  assert.deepEqual(names('In use'), shipped);
  const builtin = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'maintainer/builtin-names.json'), 'utf8')).names);
  for (const name of names('Reserved')) {
    assert.ok(!shipped.includes(name), `${name} is shipped: move its row to "In use"`);
    assert.ok(!builtin.has(name), `${name} is a built-in name`);
  }
});
