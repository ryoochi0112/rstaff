'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

// A registered plugin switched off in settings is treated as absent. Layers, highest
// precedence first: project local, project, user. The first layer that sets the key to a
// boolean decides; missing, unreadable, or oddly shaped settings give no opinion (null).
function enabledSetting(configDir, projectDir, id) {
  const layers = [
    path.join(projectDir, '.claude', 'settings.local.json'),
    path.join(projectDir, '.claude', 'settings.json'),
    path.join(configDir, 'settings.json'),
  ];
  for (const file of layers) {
    try {
      const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
      const enabled = settings && settings.enabledPlugins;
      if (!enabled || typeof enabled !== 'object') continue;
      const value = enabled[id];
      if (typeof value === 'boolean') return value;
    } catch (_) {}
  }
  return null;
}

function locate(name, { configDir, selfRoot, projectDir } = {}) {
  try {
    configDir = configDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    projectDir = projectDir || process.env.CLAUDE_PROJECT_DIR || process.cwd();
    selfRoot = selfRoot || path.resolve(__dirname, '..');
    try {
      const registry = JSON.parse(fs.readFileSync(
        path.join(configDir, 'plugins', 'installed_plugins.json'), 'utf8'));
      const plugins = registry && registry.plugins;
      if (plugins && typeof plugins === 'object' && !Array.isArray(plugins)) {
        let marketplace = 'rstaff';
        for (const [key, entries] of Object.entries(plugins)) {
          if (!Array.isArray(entries)) continue;
          if (entries.some(entry => entry && typeof entry.installPath === 'string'
            && path.resolve(entry.installPath) === path.resolve(selfRoot))) {
            marketplace = key.slice(key.lastIndexOf('@') + 1);
            break;
          }
        }
        const entries = plugins[`${name}@${marketplace}`];
        if (Array.isArray(entries) && enabledSetting(configDir, projectDir, `${name}@${marketplace}`) !== false) {
          for (const entry of entries) {
            if (entry && typeof entry.installPath === 'string' && fs.existsSync(entry.installPath)) {
              return entry.installPath;
            }
          }
        }
      }
    } catch (_) {}
    const sibling = path.join(selfRoot, '..', name);
    if (fs.existsSync(path.join(sibling, '.claude-plugin', 'plugin.json'))) return sibling;
  } catch (_) {}
  return null;
}

module.exports = { locate, enabledSetting };

if (require.main === module) {
  const resolved = locate(process.argv[2]);
  if (resolved) process.stdout.write(resolved + '\n');
  process.exitCode = resolved ? 0 : 1;
}
