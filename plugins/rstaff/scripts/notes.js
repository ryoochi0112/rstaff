#!/usr/bin/env node
// Experiment notes: what was tried, what happened, what was learned. One Markdown
// file per project, var/store/notes/<project>.md in the control repo, newest last.
//   node notes.js where                   the file notes go to, or why none can be saved
//   node notes.js add < note              lines "title:", "tried:", "happened:", "learned:", "next:" (optional)
//   node notes.js entry [--replaces <id>] < note   checks a note and prints it as one entry of the notes page
//   node notes.js project                 the project name notes are filed under
//   node notes.js find [--all] [words]    notes that hold every word, newest first
// Exit 3 = nothing saved (or nowhere to look), 2 = usage.
'use strict';
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { fs, path, resolveHome, slug } = require('../hooks/lib.js');
const { storeProblem } = require('./lib-backlog.js');
const { isCloud } = require('./cloud.js');
const SECRET_PATTERNS = require('../hooks/secret-patterns.js');

const FIELDS = ['title', 'tried', 'happened', 'learned', 'next'];
const USAGE = 'usage: notes.js where | add < note | entry [--replaces <id>] < note | project | find [--all] [words]';

const notesDir = (home) => path.join(home, 'var', 'store', 'notes');
const git = (dir, args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });

// The project is the main checkout's folder name, so a subfolder or a worktree
// shares its notes.
function project(cwd) {
  const r = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel']);
  if (r.status !== 0) return slug(cwd);
  const [common, top] = r.stdout.trim().split('\n');
  return slug(path.basename(common) === '.git' ? path.dirname(common) : top);
}

function inGit(dir) {
  for (let d = fs.realpathSync(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return true;
    if (d === path.dirname(d)) return false;
  }
}

// RSTAFF_HOME is the operator's word. A home found by walking up from cwd may be a
// product repo with an rstaff.json of its own, so there the marker must say so.
function isControl(home) {
  try {
    const text = fs.readFileSync(path.join(home, 'rstaff.json'), 'utf8');
    return path.resolve((process.env.RSTAFF_HOME || '').trim() || path.sep) === home || JSON.parse(text).rstaff === 'control-repo';
  } catch (_) { return false; }
}

const homeProblem = (home) => (isControl(home) ? null
  : 'there is no control repo; create one with /rstaff:setup and set RSTAFF_HOME to it');

// Why a note cannot be kept private and kept at all, or null.
function saveProblem(home, file) {
  if (isCloud()) return 'this is a cloud session, and its disk goes away with it';
  const missing = homeProblem(home);
  if (missing) return missing;
  // Only a clear "ignored" from git counts; an error in a git repo refuses too.
  if (inGit(home) && git(home, ['check-ignore', '-q', '--', file]).status !== 0) {
    return `git would track ${file}; add var/ to ${path.join(home, '.gitignore')}`;
  }
  // A note in an unmigrated or lost store would make migrate-store refuse to run.
  return storeProblem(home);
}

// A line without a field name continues the field above it.
function parseNote(text) {
  const note = { twice: null };
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^(title|tried|happened|learned|next):(.*)$/i);
    if (m) {
      cur = m[1].toLowerCase();
      if (note[cur] !== undefined) note.twice = cur;
    }
    if (cur) note[cur] = `${note[cur] || ''} ${m ? m[2] : line}`.replace(/\s+/g, ' ').trim();
  }
  return note;
}

function noteProblem(note) {
  if (note.twice) return `the note has ${note.twice} twice; put each field on one line`;
  const missing = FIELDS.filter((f) => f !== 'next' && !note[f]);
  if (missing.length) return `the note has no ${missing.join(', ')}`;
  const text = FIELDS.map((f) => note[f] || '').join('\n');
  const hit = SECRET_PATTERNS.find(([re]) => re.test(text));
  return hit ? `the note holds a possible ${hit[1]}; take it out` : null;
}

function today(now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// The shape templates/notes-page.html reads: the takeaway, then the evidence for it.
function entry(name, note, replaces) {
  const id = `${today()}-${slug(note.title.replace(/[\\/]/g, ' ')).slice(0, 40).replace(/-+$/, '')}-${crypto.randomBytes(2).toString('hex')}`;
  const body = [['Tried', note.tried], ['Happened', note.happened], ['Next', note.next]]
    .filter(([, v]) => v).map(([k, v]) => `**${k}:** ${v}`).join('\n');
  return { path: `entries/${id}`, data: {
    title: note.title, takeaway: note.learned, about: name, kind: 'experiment', date: new Date().toISOString(), body,
    ...(replaces && { replaces }),
  } };
}

function add(file, name, note) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lead = fs.existsSync(file) ? '' : `# Experiment notes: ${name}\n`;
  const body = FIELDS.slice(1).filter((f) => note[f]).map((f) => `- ${f}: ${note[f]}\n`).join('');
  fs.appendFileSync(file, `${lead}\n## ${today()} ${note.title}\n${body}`);
}

function find(files, words) {
  const want = words.map((w) => w.toLowerCase());
  return files.flatMap((file) => fs.readFileSync(file, 'utf8').split(/^(?=## )/m)
    .filter((b) => b.startsWith('## '))
    .filter((b) => want.every((w) => b.toLowerCase().includes(w)))
    .reverse()
    .map((b) => ({ name: path.basename(file, '.md'), text: b.trim() })));
}

function main([cmd, ...args]) {
  const cwd = process.cwd();
  const home = path.resolve(resolveHome(cwd));
  const name = project(cwd);
  const file = path.join(notesDir(home), `${name}.md`);
  const say = (line, code = 0) => { process.stdout.write(`${line}\n`); process.exitCode = code; };

  if (cmd === 'where' || cmd === 'add') {
    const note = cmd === 'add' ? parseNote(fs.readFileSync(0, 'utf8')) : null;
    const why = saveProblem(home, file) || (note && noteProblem(note));
    if (why) return say(`NOT SAVED: ${why}`, 3);
    if (!note) return say(file);
    try { add(file, name, note); } catch (e) { return say(`NOT SAVED: ${e.code || e.message}`, 3); }
    return say(`saved to ${file}`);
  }
  if (cmd === 'project') return say(name);
  if (cmd === 'entry') {
    const at = args.indexOf('--replaces');
    const replaces = at < 0 ? null : args[at + 1] || '';
    const note = parseNote(fs.readFileSync(0, 'utf8'));
    const why = noteProblem(note)
      || (replaces !== null && !/^[\w.~:@+-]+$/.test(replaces) ? '--replaces needs the id of the entry it corrects' : null);
    return why ? say(`NOT SAVED: ${why}`, 3) : say(JSON.stringify(entry(name, note, replaces), null, 2));
  }
  if (cmd === 'find') {
    const all = args.includes('--all');
    const words = args.filter((a) => a !== '--all').flatMap((a) => a.split(/\s+/)).filter(Boolean);
    const missing = homeProblem(home);
    if (missing) return say(`NO NOTES: ${missing}`, 3);
    const dir = notesDir(home);
    const files = all
      ? (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => path.join(dir, f)) : [])
      : [file].filter((f) => fs.existsSync(f));
    const hits = find(files, words);
    const scope = all ? 'any project' : name;
    if (!hits.length) return say(`no note in ${scope} ${words.length ? `matches: ${words.join(' ')}` : 'yet'}`);
    return say(hits.map((h) => (all ? `[${h.name}]\n${h.text}` : h.text)).join('\n\n'));
  }
  process.stderr.write(`${USAGE}\n`);
  process.exitCode = 2;
}

main(process.argv.slice(2));
