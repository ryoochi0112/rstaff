'use strict';
// What a cloud session can learn about a repo from the repo itself, when the control
// repo has no profile for it. Local sessions never call this.
const fs = require('fs');
const path = require('path');

const REPO_PROFILE = path.join('.rstaff', 'profile.md');
const isRepo = (dir) => fs.existsSync(path.join(dir, '.git'));

// The repos a cloud session works on: the one cwd is in, else the clones directly under
// cwd (a cloud session starts in their parent folder), without the control repo.
function cloudRepos(cwd, home) {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (isRepo(dir)) return [dir];
    if (dir === path.dirname(dir)) break;
  }
  let entries = [];
  try { entries = fs.readdirSync(cwd, { withFileTypes: true }); } catch (_) {}
  return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(cwd, entry.name))
    .filter((dir) => isRepo(dir) && path.resolve(dir) !== path.resolve(home)).sort();
}

// { profile } from a filled .rstaff/profile.md, else { verify, verifySource } from the
// repo's Makefile, package.json or notebooks, else {}.
function repoSource(dir) {
  const { profileState, detectVerify } = require('./setup.js');
  try {
    // A symlink could point at any file on this machine, so neither part may be one.
    const file = path.join(dir, REPO_PROFILE);
    if (fs.lstatSync(path.dirname(file)).isDirectory() && fs.lstatSync(file).isFile()) {
      const { untouched, body } = profileState(fs.readFileSync(file, 'utf8'));
      if (!untouched && body) return { profile: body };
    }
  } catch (_) {}
  try {
    const { verify, verifySource } = detectVerify(dir);
    if (verify) return { verify, verifySource };
  } catch (_) {}
  return {};
}

module.exports = { REPO_PROFILE, cloudRepos, repoSource };
