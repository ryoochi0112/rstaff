'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { enabledSetting, siblingDir } = require('./locate.js');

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
  return installs('rstaff').length ? null : siblingDir(path.join(selfRoot, '..'), name);
}

module.exports = { pluginDir };
