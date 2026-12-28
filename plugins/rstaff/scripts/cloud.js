'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// Claude Code sets CLAUDE_CODE_REMOTE=true in a cloud session, for hooks and Bash alike.
const isCloud = (env = process.env) => env.CLAUDE_CODE_REMOTE === 'true';

// A control repo is optional in a cloud session, so without one there is nothing to fix.
// The session may be outside any claude.ai project, so that pointer is conditional.
const CLOUD_MEMORY_OFF = 'rstaff memory is OFF in this cloud session, and there is nothing to fix: verify commands and '
  + 'profiles come from the repos themselves. If this session is in a claude.ai project, that project\'s own memory '
  + 'keeps notes between its sessions';

// An RSTAFF_HOME that is set but names no control repo is a mistake, there as anywhere.
const cloudHomeFix = (value) => `RSTAFF_HOME=${value} is invalid: remove it in the cloud environment's settings, `
  + 'or set it to the clone path of a repo that has rstaff.json, then start a new session';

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

module.exports = { isCloud, CLOUD_MEMORY_OFF, cloudHomeFix, cloudMarkerHome, syncedDir };
