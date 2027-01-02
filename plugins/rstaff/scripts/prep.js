#!/usr/bin/env node
// The file work behind /rstaff:prep. It keeps one marked section in a project's instruction
// file and never changes a byte outside it.
//   prep.js show                     # JSON: which file, the section there now, a hash
//   prep.js write --expect <hash>    # replaces or adds the section, read from stdin
'use strict';
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

// The version lets a later release tell its own older section apart. Any version is replaced.
const START = '<!-- rstaff:prep start v1 -->';
const END = '<!-- rstaff:prep end -->';
const ANY_START = /<!-- rstaff:prep start\b[^\n]*?-->/g;
const ANY_MARKER = /<!-- rstaff:prep\b/;
const MAX_LINES = 25; // every session reads the section, so it stays short

class Refusal extends Error {}
// The text of a file in the project, or null when there is no such file.
function read(root, name) {
  const file = path.join(root, name);
  try { return fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw new Refusal(`cannot read ${name}: ${e.code}`);
    if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Refusal(`${name} is a link to a missing file: fix or remove it first`);
    return null;
  }
}

function projectRoot(cwd) {
  const git = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const root = fs.realpathSync(git.status === 0 ? git.stdout.trim() : cwd);
  let home = os.homedir();
  try { home = fs.realpathSync(home); } catch (_) {}
  if (root === home) throw new Refusal('this is your home folder, not a project: open Claude Code in the project and run it again');
  return root;
}

// Claude Code reads CLAUDE.md and other tools read AGENTS.md. Keep the layout that is there;
// with neither file, put the text in AGENTS.md and let CLAUDE.md point to it.
function layout(root) {
  const claude = ['CLAUDE.md', '.claude/CLAUDE.md'].find((name) => read(root, name) !== null);
  const hasAgents = read(root, 'AGENTS.md') !== null;
  const pointer = claude === 'CLAUDE.md' && /^\uFEFF?\s*@(?:\.\/)?AGENTS\.md\s*$/.test(read(root, claude));
  if (claude && !pointer) return { file: claude, creates: [] };
  return { file: 'AGENTS.md', creates: [...(hasAgents ? [] : ['AGENTS.md']), ...(claude ? [] : ['CLAUDE.md'])] };
}

// Where the section is in the text: { from, to, body }, or null when there is none.
function locateSection(text, file) {
  const starts = [...text.matchAll(ANY_START)];
  const ends = text.split(END).length - 1;
  if (!starts.length && !ends) return null;
  const from = starts.length ? starts[0].index : -1;
  const end = text.indexOf(END);
  if (starts.length !== 1 || ends !== 1 || end < from) {
    throw new Refusal(`the rstaff:prep markers in ${file} are damaged or doubled: fix or remove them by hand, then run it again`);
  }
  const body = text.slice(from + starts[0][0].length, end).replace(/^\r?\n/, '').replace(/\r\n/g, '\n');
  return { from, to: end + END.length, body };
}

function state(cwd) {
  const root = projectRoot(cwd);
  const { file, creates } = layout(root);
  const text = read(root, file) || '';
  const found = locateSection(text, file);
  return { root, file, creates, text, found, hash: crypto.createHash('sha256').update(`${file}\0${text}`).digest('hex').slice(0, 16) };
}

function write(cwd, body, expect) {
  const now = state(cwd);
  if (!expect) throw new Refusal('write needs --expect <hash> from show');
  const section = body.replace(/\r\n/g, '\n').trim();
  if (!section) throw new Refusal('the section is empty');
  if (ANY_MARKER.test(section)) throw new Refusal('the section must not contain a marker');
  if (section.split('\n').length > MAX_LINES) throw new Refusal(`the section is over ${MAX_LINES} lines, and every session reads it: shorten it`);
  if (expect !== now.hash) throw new Refusal(`${now.file} changed since it was shown: run show again`);

  const eol = now.text.includes('\r\n') ? '\r\n' : '\n';
  const block = [START, ...section.split('\n'), END].join(eol);
  let next;
  if (now.found) next = now.text.slice(0, now.found.from) + block + now.text.slice(now.found.to);
  else if (!now.text) next = block + eol;
  else next = now.text + (now.text.endsWith('\n') ? '' : eol) + eol + block + eol;
  fs.writeFileSync(path.join(now.root, now.file), next);
  if (now.creates.includes('CLAUDE.md')) fs.writeFileSync(path.join(now.root, 'CLAUDE.md'), '@AGENTS.md\n', { flag: 'wx' });
  return now;
}

function main(argv) {
  const [command] = argv;
  const flag = argv.indexOf('--expect');
  try {
    if (command === 'show') {
      const { root, file, creates, found, hash } = state(process.cwd());
      console.log(JSON.stringify({ project: root, file, creates, section: found ? found.body : null, hash }, null, 2));
    } else if (command === 'write') {
      const { file, creates, found } = write(process.cwd(), fs.readFileSync(0, 'utf8'), flag > 0 ? argv[flag + 1] : '');
      console.log(`${found ? 'Updated' : 'Added'} the rstaff section in ${file}${creates.length ? ` (created ${creates.join(' and ')})` : ''}. Nothing was committed.`);
    } else throw new Refusal('usage: prep.js show | prep.js write --expect <hash> < section');
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    process.stderr.write(`prep: ${e.message}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { START, END, MAX_LINES };
