#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { slug } = require('../hooks/lib.js');
// One marker per body placeholder in templates/profile.sample.md. A profile that still
// holds any of them is unfilled: SessionStart then leaves those lines out and says so.
// The template's header comment is an instruction, not a placeholder: a filled profile keeps it.
const PROFILE_PLACEHOLDERS = [
  '/absolute/path/to/repo',
  'name the repository and its purpose',
  'describe the product, stack, and focus',
  'list the real typecheck/lint/test gate',
  '<real local development command>',
  '<real QA command>',
  'state one verified deployment or configuration fact',
];
const usage = 'usage: setup.js --home <dir> (--product <path> [--verify "<cmd>"] | --name <token>)';

function detectVerify(product, override) {
  if (override !== undefined) return { verify: override, verifySource: '--verify', needsVerify: false };
  const makefile = path.join(product, 'Makefile');
  if (fs.existsSync(makefile) && /^[ \t]*verify[ \t]*:(?!=)/m.test(fs.readFileSync(makefile, 'utf8'))) {
    return { verify: 'make verify', verifySource: 'Makefile', needsVerify: false };
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(product, 'package.json'), 'utf8'));
    if (typeof pkg?.scripts?.verify === 'string' && pkg.scripts.verify.trim()) {
      return { verify: 'npm run verify', verifySource: 'package.json', needsVerify: false };
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const { notebooks, root, prefix } = countNotebooks(product);
  if (notebooks > 0) {
    const found = { verify: 'rstaff:nbgate', verifySource: 'notebooks', needsVerify: false, notebooks };
    if (prefix !== '') {
      found.verifyNote = `nbgate runs every notebook from the git top-level ${root}; rstaff reads profiles/${slug(root)}.md`;
    }
    return found;
  }
  return { verify: null, verifySource: null, needsVerify: true };
}

// Notebooks under `product` (git-listed, ignore file not applied); count 0 when product is not in a git repo.
function countNotebooks(product) {
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  const top = spawnSync('git', ['-C', product, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', env });
  if (top.error || top.status !== 0 || !top.stdout.trim()) return { notebooks: 0 };
  const root = top.stdout.trim();
  const under = path.relative(fs.realpathSync(root), fs.realpathSync(product));
  const prefix = under ? under.split(path.sep).join('/') + '/' : '';
  const notebooks = require('./nbgate.js').listNotebooks(root, { ignoreFile: false })
    .filter(file => file.startsWith(prefix)).length;
  return { notebooks, root, prefix };
}

function renderProfile(product, verify, adapters) {
  const template = fs.readFileSync(path.join(__dirname, '../templates/profile.sample.md'), 'utf8');
  const profile = template.replaceAll('/absolute/path/to/repo', () => product)
    .replace(/^\*\*Verify \(DoD\):\*\*.*$/m, () => `**Verify (DoD):** \`${verify}\``);
  return adapters === undefined ? profile
    : profile + '\n## experiment.adapters\n```json\n' + JSON.stringify(adapters, null, 2) + '\n```\n';
}

// What a profile text still lacks, and what is left of it without its placeholder lines.
function profileState(text) {
  const holds = (marker) => text.includes(marker);
  // Untouched: every placeholder that setup leaves for the operator is still there.
  const fresh = renderProfile('', '');
  return {
    unfilled: PROFILE_PLACEHOLDERS.some(holds),
    untouched: PROFILE_PLACEHOLDERS.filter((marker) => fresh.includes(marker)).every(holds),
    body: text.split('\n').filter((line) => !PROFILE_PLACEHOLDERS.some((marker) => line.includes(marker))).join('\n').trim(),
  };
}

function setup({ home, product, verify: override, name }) {
  const pm = name !== undefined;
  if (typeof home !== 'string' || !home.trim() || (pm && (product !== undefined || override !== undefined))
      || (!pm && (typeof product !== 'string' || !product.trim()))) {
    throw new Error(usage);
  }
  if (pm && (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name) || slug(name) !== name)) {
    throw new Error('--name must match ^[a-z0-9][a-z0-9-]*$ and satisfy slug(token) === token');
  }
  if (override !== undefined && (typeof override !== 'string' || !override.trim())) {
    throw new Error('--verify must be a non-empty command');
  }
  home = path.resolve(home);
  if (!pm) {
    product = path.resolve(product);
    name = path.basename(product);
    if (!name || !fs.statSync(product).isDirectory()) throw new Error('--product must name a directory');
  }
  const marker = path.join(home, 'rstaff.json');
  if (fs.existsSync(marker)) {
    let existing;
    try { existing = JSON.parse(fs.readFileSync(marker, 'utf8')); } catch (_) { /* foreign marker */ }
    if (existing?.rstaff !== 'control-repo') throw new Error('refusing foreign rstaff.json in --home');
  }
  // A home whose tickets still sit in the legacy backlog/ must be migrated first:
  // creating var/store/backlog/ here would make migrate-store skip the copy.
  const storeProblem = require('./lib-backlog.js').storeProblem(home);
  if (storeProblem) throw new Error(`refusing: ${storeProblem}`);
  const detection = pm ? null : detectVerify(product, override);
  let adapters;
  if (!pm && fs.existsSync(path.join(product, 'rstaff-adapter.json'))) {
    try {
      adapters = JSON.parse(fs.readFileSync(path.join(product, 'rstaff-adapter.json'), 'utf8'));
    } catch (error) {
      throw new Error(`rstaff-adapter.json: ${error.message}`);
    }
    for (const entry of Object.values(adapters)) entry.cwd = product;
  }
  const profile = path.join(home, 'profiles', `${name}.md`);
  const result = pm ? { created: [], unchanged: [], mode: 'pm', backlog: `var/store/backlog/${name}.md` }
    : { created: [], unchanged: [], profile, ...detection };
  if (adapters !== undefined) result.adapters = Object.keys(adapters);
  fs.mkdirSync(home, { recursive: true });
  function directory(relative) {
    const target = path.join(home, relative);
    if (fs.existsSync(target)) {
      if (!fs.statSync(target).isDirectory()) throw new Error(`${relative} must be a directory`);
      result.unchanged.push(relative + '/');
    } else {
      fs.mkdirSync(target, { recursive: true });
      result.created.push(relative + '/');
    }
  }
  function file(relative, content) {
    try {
      fs.writeFileSync(path.join(home, relative), content, { flag: 'wx' });
      result.created.push(relative);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      result.unchanged.push(relative);
    }
  }
  const { version } = require('../.claude-plugin/plugin.json');
  file('rstaff.json', JSON.stringify({ rstaff: 'control-repo', version,
    layout: { profiles: './profiles', backlog: './var/store/backlog', var: './var' } }, null, 2) + '\n');
  directory('profiles');
  directory('var/store/backlog');
  if (pm) {
    file(result.backlog, `# Backlog — ${name}\n`);
  } else {
    if (!detection.needsVerify) file(`profiles/${name}.md`, renderProfile(product, detection.verify, adapters));
    if (result.created.includes(`profiles/${name}.md`)) {
      result.editProfile = `Edit profiles/${name}.md: replace its template placeholders with what the repo is, `
        + 'its run and QA commands, and its configuration facts. Until then sessions get only the verify line.';
    }
  }
  // var/ is working state; var/store/ holds the backlog and roadmaps, never committed.
  const IGNORED = ['var/'];
  const ignore = path.join(home, '.gitignore');
  if (!fs.existsSync(ignore)) {
    file('.gitignore', IGNORED.join('\n') + '\n');
  } else {
    const content = fs.readFileSync(ignore, 'utf8');
    const missing = IGNORED.filter((line) => !new RegExp(`^${line.replace(/\//g, '\\/')}\\r?$`, 'm').test(content));
    if (missing.length) {
      fs.appendFileSync(ignore, (content && !content.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n');
      result.created.push('.gitignore (var/)');
    } else {
      result.unchanged.push('.gitignore');
    }
  }
  if (!fs.existsSync(path.join(home, '.git'))) {
    const git = spawnSync('git', ['init', home], { encoding: 'utf8' });
    if (git.error || git.status !== 0) throw new Error('git init failed: ' + (git.error?.message || git.stderr.trim()));
    result.created.push('git init');
  } else {
    result.unchanged.push('git init');
  }
  return result;
}

function parseArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    if (!['--home', '--product', '--verify', '--name'].includes(key) || args[i + 1] === undefined
        || args[i + 1].startsWith('--') || Object.hasOwn(options, key.slice(2))) {
      throw new Error(usage);
    }
    options[key.slice(2)] = args[i + 1];
  }
  return options;
}

module.exports = { PROFILE_PLACEHOLDERS, detectVerify, renderProfile, profileState, setup, parseArgs };
if (require.main === module) {
  try {
    process.stdout.write(JSON.stringify(setup(parseArgs(process.argv.slice(2)))) + '\n');
  } catch (error) {
    process.stderr.write(error.message.replace(/[\r\n]+/g, ' ') + '\n');
    process.exitCode = 1;
  }
}
