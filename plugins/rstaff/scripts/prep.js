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

// Raise the version when the template in commands/prep.md changes: /rstaff:health then tells
// people with an older section to run prep again. Any version is replaced.
const VERSION = 1;
const START = `<!-- rstaff:prep start v${VERSION} -->`;
const END = '<!-- rstaff:prep end -->';
// A marker counts only alone on its line and at the start of it. Nothing here parses Markdown:
// a wrong guess about a code block would hide the section or write a second one.
const START_LINE = /^<!-- rstaff:prep start(?: v(\d+))? -->\s*$/;
const END_LINE = /^<!-- rstaff:prep end -->\s*$/;
const FENCE = /^( {0,3})(?:`{3,}([^`]*)|~{3,}(.*))$/;
const ANY_MARKER = /<!-- rstaff:prep\b/;
const MAX_LINES = 25; // every session reads the section, so it stays short

class Refusal extends Error {}
// The text of a file in the project, or null when there is no such file. A file that does
// not survive decoding is refused, because writing it back would damage the person's text.
function read(root, name) {
  const file = path.join(root, name);
  let raw;
  try { raw = fs.readFileSync(file); } catch (e) {
    if (e.code !== 'ENOENT') throw new Refusal(`cannot read ${name}: ${e.code}`);
    if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Refusal(`${name} is a link to a missing file: fix or remove it first`);
    return null;
  }
  const text = raw.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(raw)) throw new Refusal(`${name} is not UTF-8: convert it first, because writing it would damage your text`);
  return text;
}

// Replaces the file in one step, so a full disk or a crash leaves the old one whole.
function replaceFile(root, name, text) {
  const target = path.join(root, name);
  let temp;
  try {
    const old = fs.statSync(target, { throwIfNoEntry: false });
    const real = old ? fs.realpathSync(target) : target;
    if (old && old.nlink > 1) throw new Refusal(`${name} has a hard link to another file, which a safe write would break: replace it with a symbolic link first`);
    // A rename would also replace a read-only file, so ask first.
    if (old) fs.accessSync(real, fs.constants.W_OK);
    const draft = path.join(path.dirname(real), `.${path.basename(real)}.rstaff-${process.pid}`);
    const fd = fs.openSync(draft, 'wx', old ? old.mode & 0o777 : 0o666);
    temp = draft;
    try {
      fs.writeFileSync(fd, text);
      if (old) fs.fchmodSync(fd, old.mode & 0o777);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(draft, real);
    temp = null;
  } catch (e) {
    if (temp) fs.rmSync(temp, { force: true });
    if (e instanceof Refusal) throw e;
    throw new Refusal(`cannot write ${name}: ${e.code || e.message}. Nothing in it was changed`);
  }
}

function projectRoot(cwd) {
  const git = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  let root = git.status === 0 ? git.stdout.replace(/\r?\n$/, '') : cwd;
  try { root = fs.realpathSync(root); } catch (e) { throw new Refusal(`cannot open ${root}: ${e.code}`); }
  let home = os.homedir();
  try { home = fs.realpathSync(home); } catch (_) {}
  if (root === home) throw new Refusal('this is your home folder, not a project: open Claude Code in the project and run it again');
  return root;
}

// Claude Code reads CLAUDE.md and other tools read AGENTS.md. Keep the layout that is there;
// with neither file, put the text in AGENTS.md and let CLAUDE.md point to it.
function layout(root) {
  const real = (name) => fs.realpathSync(path.join(root, name));
  const held = ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md'].filter((name) => locateSection(read(root, name) || '', name))
    .filter((name, i, all) => all.findIndex((other) => real(other) === real(name)) === i);
  if (held.length > 1) throw new Refusal(`the rstaff:prep section is in more than one file: ${held.join(', ')}. Remove all but one, then run it again`);
  const fresh = freshLayout(root);
  if (!held.length || (read(root, fresh.file) !== null && real(held[0]) === real(fresh.file))) return fresh;
  // The section is somewhere else than a new one would go. It stays, if Claude Code reads it.
  if (held[0] === 'AGENTS.md' && !/(^|\s)@(?:\.\.?\/)?AGENTS\.md\b/.test(read(root, fresh.file))) {
    throw new Refusal(`the rstaff:prep section is in AGENTS.md, but ${fresh.file} does not import that file, so Claude Code does not read it. Remove the section, then run it again`);
  }
  return { file: held[0], creates: [] };
}

function freshLayout(root) {
  const claude = ['CLAUDE.md', '.claude/CLAUDE.md'].find((name) => read(root, name) !== null);
  const hasAgents = read(root, 'AGENTS.md') !== null;
  const pointer = claude === 'CLAUDE.md' && /^\uFEFF?\s*@(?:\.\/)?AGENTS\.md\s*$/.test(read(root, claude));
  if (claude && !pointer) return { file: claude, creates: [] };
  return { file: 'AGENTS.md', creates: [...(hasAgents ? [] : ['AGENTS.md']), ...(claude ? [] : ['CLAUDE.md'])] };
}

// Is the pair that starts at this offset an example in a code block? Only the line directly
// above says so. A plain fence there may also close an earlier block, so unless it is the first
// fence in the file the answer is unknown, and a guess could write a second section.
function isExample(text, from, file) {
  const above = text.slice(0, from).split('\n').slice(-2)[0].replace(/^\uFEFF/, '').trimEnd();
  const fence = from > 0 && FENCE.exec(above);
  if (!fence) return false;
  const [, indent, ticks, tildes] = fence;
  if (!indent && ((ticks || tildes || '').trim() || text.slice(0, from).match(/`{3,}|~{3,}/g).length === 1)) return true;
  throw new Refusal(`cannot tell whether the rstaff:prep markers in ${file} are the section or an example in a code block. For the section, put an empty line above it. For an example, start its code block with \`\`\`html, not indented. Then run it again`);
}

// Where the section is in the text: { from, to, body, version }, or null when there is none.
function locateSection(text, file) {
  const all = [];
  let at = 0;
  for (const whole of text.split('\n')) {
    const line = whole.replace(/^\uFEFF/, '');
    const from = at + whole.length - line.length;
    const start = START_LINE.exec(line);
    at += whole.length + 1;
    if (start) all.push({ start: true, from, body: at, version: Number(start[1] || 0) });
    else if (END_LINE.test(line)) all.push({ start: false, from, to: from + END.length });
  }
  const marks = [];
  for (let i = 0; i < all.length; i += 1) {
    const pair = all[i].start && all[i + 1] && !all[i + 1].start;
    if (pair && isExample(text, all[i].from, file)) i += 1;
    else marks.push(all[i]);
  }
  if (!marks.length) return null;
  if (marks.length !== 2 || !marks[0].start || marks[1].start) {
    throw new Refusal(`the rstaff:prep markers in ${file} are damaged or doubled: fix or remove them by hand, then run it again`);
  }
  const [start, end] = marks;
  return { from: start.from, to: end.to, body: text.slice(start.body, end.from).replace(/\r\n/g, '\n'), version: start.version };
}

function state(cwd) {
  const root = projectRoot(cwd);
  const { file, creates } = layout(root);
  const text = read(root, file) || '';
  const found = locateSection(text, file);
  const real = creates.includes(file) ? null : fs.realpathSync(path.join(root, file));
  const outside = real && path.relative(root, real).split(path.sep)[0] === '..' ? real : null;
  return { root, file, creates, text, found, outside, hash: crypto.createHash('sha256').update(`${file}\0${text}`).digest('hex').slice(0, 16) };
}

// For /rstaff:health: { file, version, current }, with version null when there is no section.
function status(cwd) {
  const { file, found } = state(cwd);
  return { file, version: found && found.body.trim() ? found.version : null, current: VERSION };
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
  replaceFile(now.root, now.file, next);
  if (now.creates.includes('CLAUDE.md')) {
    try { fs.writeFileSync(path.join(now.root, 'CLAUDE.md'), '@AGENTS.md\n', { flag: 'wx' }); } catch (e) {
      throw new Refusal(`the section is in ${now.file}, but CLAUDE.md could not be created (${e.code}): create it with the line @AGENTS.md`);
    }
  }
  return now;
}

function main(argv) {
  const [command] = argv;
  const flag = argv.indexOf('--expect');
  try {
    if (command === 'show') {
      const { root, file, creates, found, outside, hash } = state(process.cwd());
      console.log(JSON.stringify({ project: root, file, outside, creates, section: found ? found.body : null, hash }, null, 2));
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

module.exports = { START, END, MAX_LINES, Refusal, status };
