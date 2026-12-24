'use strict';

// Claude Code expands ${CLAUDE_PLUGIN_ROOT} only in command files. A rules file is
// read as prose, so a `node "${CLAUDE_PLUGIN_ROOT}/scripts/..."` line there runs with
// an empty root and fails with "Cannot find module '/scripts/locate.js'". A runnable
// step needs a command home.

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const PLUGINS = path.resolve(__dirname, '../../plugins');

function ruleFiles() {
  const files = [];
  for (const plugin of fs.readdirSync(PLUGINS)) {
    const dir = path.join(PLUGINS, plugin, 'rules');
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.md')) files.push(path.join(dir, name));
    }
  }
  return files;
}

test('no rules file names ${CLAUDE_PLUGIN_ROOT}, which is empty outside command files', () => {
  const files = ruleFiles();
  assert.ok(files.length > 0, 'expected at least one plugins/*/rules/*.md file');
  const hits = [];
  for (const file of files) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (line.includes('CLAUDE_PLUGIN_ROOT')) {
        hits.push(`${path.relative(path.dirname(PLUGINS), file)}:${i + 1}`);
      }
    });
  }
  assert.deepEqual(hits, [], `move these runnable steps into a command: ${hits.join(', ')}`);
});
