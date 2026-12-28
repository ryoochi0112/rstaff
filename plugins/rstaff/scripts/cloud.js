'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// Claude Code sets CLAUDE_CODE_REMOTE=true in a cloud session, for hooks and Bash alike.
const isCloud = (env = process.env) => env.CLAUDE_CODE_REMOTE === 'true';

// How to get a control repo where there is no shell profile to edit and the disk goes
// away with the session. var/ is gitignored in a control repo, so only profiles arrive.
const CLOUD_HOME_FIX = 'push your control repo to a private GitHub repo, add it to the session\'s repositories, '
  + 'set RSTAFF_HOME=<its clone path> as an environment variable in the cloud environment\'s settings, then start a new session '
  + '(this brings profiles; memory and backlog live in var/, which git ignores)';

// The control repo is normally absent in a cloud session, so the session-start marker
// goes here, whatever folder the session or /health runs in.
const cloudMarkerHome = () => path.join(os.homedir(), '.rstaff');

// The rstaff folder synced from the user's claude.ai account, or null. Such a plugin has
// no marketplace and no registry entry; when the registry lists rstaff, that install rules.
function syncedDir(configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  // Loaded here: session-start needs this file even when the recipe map is broken.
  const { pluginDir } = require('./lib-recipes.js');
  const root = path.join(configDir, 'plugins', 'synced');
  let accounts = [];
  try { accounts = fs.readdirSync(root); } catch (_) {}
  return accounts.map((account) => pluginDir('rstaff', { configDir, selfRoot: path.join(root, account, 'rstaff') }))
    .find((dir) => dir && dir.startsWith(root + path.sep)) || null;
}

module.exports = { isCloud, CLOUD_HOME_FIX, cloudMarkerHome, syncedDir };
