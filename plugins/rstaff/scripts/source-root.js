'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// The folder to look for the rstaff source checkout in: the one the "rstaff" marketplace
// is registered from, since installs come from there and code and data can live apart.
// Only a "directory" source is a local checkout: a path in any other kind points inside
// a fetched repo, and callers load code from here. Falls back to the control repo;
// callers check that what they load exists.
function sourceRoot(home, configDir) {
  try {
    const dir = configDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const { source } = JSON.parse(fs.readFileSync(path.join(dir, 'plugins', 'known_marketplaces.json'), 'utf8')).rstaff;
    if (source.source === 'directory' && path.isAbsolute(source.path) && fs.existsSync(source.path)) return source.path;
  } catch (_) {}
  return home;
}

module.exports = { sourceRoot };
