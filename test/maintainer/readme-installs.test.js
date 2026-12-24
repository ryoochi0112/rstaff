// Every plugin whose slash command README tells the user to run must be installed
// by a README install line, directly or as a dependency of one.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const dependencies = (name) => {
  const file = path.join(ROOT, 'plugins', name, '.claude-plugin', 'plugin.json');
  return (JSON.parse(fs.readFileSync(file, 'utf8')).dependencies || []).filter((dep) => !dep.includes('@'));
};

test('README installs every plugin whose command it tells the user to run', () => {
  const installed = new Set();
  const stack = [...readme.matchAll(/claude plugin install ([a-z-]+)@rstaff\b/g)].map((m) => m[1]);
  while (stack.length) {
    const name = stack.pop();
    if (installed.has(name)) continue;
    installed.add(name);
    stack.push(...dependencies(name));
  }
  const used = new Set([...readme.matchAll(/\/(rstaff(?:-[a-z]+)*):[a-z]/g)].map((m) => m[1]));
  assert.ok(used.has('rstaff-backlog'), 'README names an rstaff-backlog command');
  assert.deepEqual([...used].filter((name) => !installed.has(name)).sort(), []);
});
