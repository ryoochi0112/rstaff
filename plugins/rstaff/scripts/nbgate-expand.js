'use strict';
// Expands profile verify aliases (`rstaff:nbgate`) to the runnable command.
const path = require('node:path');

function shellquote(s) {
  let escaped = String(s);
  escaped = escaped.replace(/'/g, "'\\''");
  return `'${escaped}'`;
}
// Profile aliases for core-owned verify scripts; only an exact whole value expands.
const VERIFY_ALIASES = {
  'rstaff:nbgate': `node ${shellquote(path.join(path.resolve(__dirname, '..'), 'scripts', 'nbgate.js'))}`,
};
function expandVerify(cmd) {
  return Object.hasOwn(VERIFY_ALIASES, cmd) ? VERIFY_ALIASES[cmd] : cmd;
}

module.exports = { expandVerify, shellquote };
