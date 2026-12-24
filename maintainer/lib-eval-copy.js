'use strict';

const fs = require('node:fs');
const path = require('node:path');

// The manifest lives in .claude-plugin/plugin.json, or at the root for some peer plugins.
function manifestPath(pluginDir) {
  const nested = path.join(pluginDir, '.claude-plugin', 'plugin.json');
  return fs.existsSync(nested) ? nested : path.join(pluginDir, 'plugin.json');
}

// Copy a plugin dir and strip `dependencies` from its manifest, so evals can load it
// without its sibling-plugin deps. withEvals: false leaves the eval suites behind.
function copyPlugin(src, dest, { withEvals = true } = {}) {
  const evalsDir = path.join(src, 'evals');
  fs.cpSync(src, dest, {
    recursive: true, verbatimSymlinks: true,
    filter: (p) => withEvals || p !== evalsDir,
  });
  const file = manifestPath(dest);
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete manifest.dependencies;
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
}

function buildEvalCopy(srcPluginDir, tmpRoot) {
  fs.mkdirSync(tmpRoot, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmpRoot, 'copy-'));
  const pluginDir = path.join(root, path.basename(srcPluginDir));
  copyPlugin(srcPluginDir, pluginDir);
  return { root, pluginDir };
}

function removeEvalCopy(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

module.exports = { buildEvalCopy, removeEvalCopy, copyPlugin, manifestPath };
