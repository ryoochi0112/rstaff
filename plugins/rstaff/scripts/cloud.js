'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pluginDir } = require('./plugin-dir.js');

// Claude Code sets CLAUDE_CODE_REMOTE=true in a cloud session, for hooks and Bash alike.
const isCloud = (env = process.env) => env.CLAUDE_CODE_REMOTE === 'true';

// A control repo is optional in a cloud session, so without one there is nothing to fix.
const CLOUD_NO_HOME = 'no control repo in this cloud session, and there is nothing to fix: review rounds are kept in '
  + '~/.rstaff for this session only';

// An RSTAFF_HOME that is set but names no control repo is a mistake, there as anywhere.
const cloudHomeFix = (value) => `RSTAFF_HOME=${value} is invalid: remove it in the cloud environment's settings, `
  + 'or set it to the clone path of a repo that has rstaff.json, then start a new session';

// The control repo is normally absent in a cloud session, so the hook marker
// goes here, whatever folder the session or /health runs in.
const cloudMarkerHome = () => path.join(os.homedir(), '.rstaff');

// The rstaff folder synced from the user's claude.ai account, or null. Such a plugin has
// no marketplace and no registry entry; when the registry lists rstaff, that install rules.
function syncedDir(configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  const root = path.join(configDir, 'plugins', 'synced');
  let accounts = [];
  try { accounts = fs.readdirSync(root); } catch (_) {}
  return accounts.map((account) => pluginDir('rstaff', { configDir, selfRoot: path.join(root, account, 'rstaff') }))
    .find((dir) => dir && dir.startsWith(root + path.sep)) || null;
}

module.exports = { isCloud, CLOUD_NO_HOME, cloudHomeFix, cloudMarkerHome, syncedDir };
