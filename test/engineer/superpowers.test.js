'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const PLUGINS = path.join(ROOT, 'plugins');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? files(file) : entry.isFile() ? [file] : [];
  });
}

for (const name of fs.readdirSync(PLUGINS)) {
  test(`${name} declares only its required dependencies`, () => {
    const manifest = JSON.parse(read(`plugins/${name}/.claude-plugin/plugin.json`));
    const expected = name === 'rstaff' ? [] : ['rstaff'];
    if (name === 'rstaff-engineer') expected.push('rstaff-pm');
    if (['rstaff-engineer', 'rstaff-ai'].includes(name)) expected.push('superpowers@superpowers-marketplace');
    if (name === 'rstaff-engineer') expected.push('pstack@cursor-plugins');
    assert.deepEqual(manifest.dependencies || [], expected);
  });
}

test('marketplace allowlists the superpowers and pstack marketplaces', () => {
  const manifest = JSON.parse(read('.claude-plugin/marketplace.json'));
  assert.deepEqual(manifest.allowCrossMarketplaceDependenciesOn, ['superpowers-marketplace', 'cursor-plugins']);
});

test('plugins contain no degraded wording', () => {
  for (const file of files(PLUGINS)) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /degrad/i, file);
});

test('plugins contain no peer-plugins filename or reference', () => {
  for (const file of files(PLUGINS)) {
    assert.notEqual(path.basename(file), 'peer-plugins.md', file);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('peer-plugins.md'), file);
  }
});


test('usage verdicts attribute both historical and current implementer modes', () => {
  const usage = require('../../plugins/rstaff-usage/scripts/usage.js');
  for (const plugin of ['rstaff', 'rstaff-engineer']) {
    const mode = ['subagent', plugin, 'implementer'].join(':');
    const groups = usage.summarizeVerdicts([
      { mode, label: 'r/s/T1/implement', adapter: 'claude', model: 'sonnet', attempt: 1, timestamp: '2026-10-01T00:00:00Z' },
      { mode: 'verdict', label: 'r/s/T1', verdict: 'pass', attempt: 1, timestamp: '2026-10-01T00:01:00Z' },
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].writer, 'claude / sonnet', mode);
    assert.equal(groups[0].pass, 1);
  }
});
