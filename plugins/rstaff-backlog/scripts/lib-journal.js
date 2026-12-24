#!/usr/bin/env node
// The steward's undo journal. The store under var/store/ has no git history, so every
// steward edit is recorded in var/steward/journal.jsonl, one line per changed
// region: a ticket section of var/store/backlog/<repo>.md, or a whole
// var/store/roadmaps/<repo>.md. The lines one pass or one CLI call wrote share an id.
//   node lib-journal.js list [--repo <t>] [--limit <n>]
//   node lib-journal.js undo <id> [--repo <t>]
// undo restores a region only while it still holds what the steward wrote; a
// region someone changed since is named and left alone. An undo is journaled too.
'use strict';
const path = require('path');
const crypto = require('crypto');
const lib = require(path.join(__dirname, '..', 'hooks', 'lib.js'));
const B = require(path.join(require('./locate.js').locate('rstaff'), 'scripts', 'lib-backlog.js'));
if (!['contentHash', 'sectionRange', 'touchLines', 'writeAtomic', 'backlogFile', 'roadmapFile', 'assertMigrated', 'storeProblem']
  .every((name) => typeof B[name] === 'function')) {
  throw new Error('core rstaff too old: reinstall');
}
const fs = lib.fs;

const ID = /^\d{6}-\d{6}-[0-9a-f]{4}$/;
function journalFile(home) { return path.join(home, 'var', 'steward', 'journal.jsonl'); }

function newId(now = Date.now()) {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '');
  return `${stamp.slice(2, 8)}-${stamp.slice(9, 15)}-${crypto.randomBytes(2).toString('hex')}`;
}

// change: { file: B.backlogFile(home, t) | B.roadmapFile(home, t), ticket?, before,
// after }; the entry keeps file relative to home. before is null for a file the
// edit created.
function record(home, journal, change) {
  const file = journalFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const repo = path.basename(change.file, '.md');
  const rel = path.isAbsolute(change.file) ? path.relative(home, change.file) : change.file;
  const entry = { id: journal.id, at: new Date().toISOString(), by: journal.by, repo, ...change, file: rel };
  fs.appendFileSync(file, JSON.stringify(entry) + '\n');
  return entry;
}

function entries(home) {
  let text = '';
  try { text = fs.readFileSync(journalFile(home), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return text.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch (_) { return []; } });
}

function readOrNull(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  B.writeAtomic(file, text);
}

// A whole roadmap file, journaled before it is written: the one writer for
// var/store/roadmaps/<repo>.md.
function writeFileJournaled(home, journal, file, text) {
  B.assertMigrated(home);
  const before = readOrNull(file);
  if (before === text) return null;
  const entry = record(home, journal, { file, before, after: text });
  if (readOrNull(file) !== before) throw Object.assign(new Error(`${entry.file} changed since it was read`), { code: 'ECHANGED' });
  writeAtomic(file, text);
  return entry;
}

// The region an entry covers in the file's current text: its ticket section, or
// the whole file. null when the region is gone.
function region(text, entry) {
  if (!entry.ticket) return { current: text, replace: (next) => next };
  if (text === null) return null;
  const lines = text.split('\n');
  const range = B.sectionRange(lines, entry.ticket);
  if (range.error) return null;
  return {
    current: lines.slice(range.start, range.end).join('\n'),
    replace: (next) => [...lines.slice(0, range.start), ...next.split('\n'), ...lines.slice(range.end)].join('\n'),
  };
}

function undo(home, id, { repo, today = new Date().toISOString().slice(0, 10) } = {}) {
  if (!ID.test(String(id))) throw new Error('undo requires a journal id like 261125-101500-3fa2 (see lib-journal list)');
  const targets = entries(home).filter((entry) => entry.id === id && (!repo || entry.repo === repo));
  if (!targets.length) throw new Error(`no journal entry ${id}${repo ? ` for ${repo}` : ''}`);
  const journal = { id: newId(), by: `undo ${id}` };
  const restored = [];
  const skipped = [];
  for (const entry of targets.reverse()) {
    const file = path.join(home, entry.file);
    const text = readOrNull(file);
    const where = `${entry.file}${entry.ticket ? ` ${entry.ticket}` : ''}`;
    const found = region(text, entry);
    if (!found || found.current !== entry.after) { skipped.push(`${where} (changed since)`); continue; }
    if (entry.before === null) {
      fs.rmSync(file);
      record(home, journal, { file: entry.file, before: text, after: null });
      restored.push(where);
      continue;
    }
    // A person undid a steward edit: the ticket counts as touched today, so the
    // next prune does not close it again for being untouched.
    // A roadmap restore dates each ticket it takes off a step, as a write does.
    // lib-roadmap requires this file, so it loads here, not at the top.
    const next = entry.ticket ? B.touchLines(entry.before.split('\n'), today).join('\n')
      : file === B.roadmapFile(home, entry.repo) ? require('./lib-roadmap.js').markLeft(found.current, entry.before, today)
        : entry.before;
    const restoredText = found.replace(next);
    if (entry.ticket) {
      const parsed = B.parse(restoredText);
      if (parsed.gaps.length || B.validate(parsed.tickets).length) { skipped.push(`${where} (would leave an invalid backlog)`); continue; }
    }
    record(home, journal, { file: entry.file, ...(entry.ticket ? { ticket: entry.ticket } : {}), before: found.current, after: next });
    // Right before writing, the file must still be the one just read.
    if (readOrNull(file) !== text) { skipped.push(`${where} (changed since)`); continue; }
    writeAtomic(file, restoredText);
    restored.push(where);
  }
  return { id: restored.length ? journal.id : null, restored, skipped };
}

function undoCommand(id) {
  return `node "${path.join(__dirname, 'lib-journal.js')}" undo ${id}`;
}

function render(command, result) {
  if (command === 'undo') {
    const lines = [`restored: ${result.restored.length ? result.restored.join(', ') : 'none'}`];
    if (result.skipped.length) lines.push(`left alone: ${result.skipped.join(', ')}`);
    if (result.id) lines.push(`this undo is journal ${result.id}`);
    return lines.join('\n') + '\n';
  }
  if (!result.length) return 'no journal entries\n';
  return result.map((group) => `${group.id}  ${group.at}  ${group.by}  ${group.changes.join(', ')}`).join('\n') + '\n';
}

function list(home, { repo, limit = 20 } = {}) {
  const groups = new Map();
  for (const entry of entries(home)) {
    if (repo && entry.repo !== repo) continue;
    if (!groups.has(entry.id)) groups.set(entry.id, { id: entry.id, at: entry.at, by: entry.by, changes: [] });
    groups.get(entry.id).changes.push(`${entry.file}${entry.ticket ? ` ${entry.ticket}` : ''}`);
  }
  return [...groups.values()].slice(-limit).reverse();
}

const USAGE = 'usage: list [--repo <t>] [--limit <n>] | undo <id> [--repo <t>]';
function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!['list', 'undo'].includes(command)) throw new Error(USAGE);
  const out = { command };
  let i = 0;
  if (command === 'undo') out.id = rest[i++];
  for (; i < rest.length; i += 2) {
    const name = (rest[i].match(/^--(repo|limit)$/) || [])[1];
    if (!name || rest[i + 1] === undefined || (name === 'limit' && command !== 'list')) throw new Error(USAGE);
    out[name] = name === 'limit' ? Number(rest[i + 1]) : rest[i + 1];
  }
  return out;
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const home = lib.resolveHome(process.cwd());
    const result = args.command === 'undo' ? undo(home, args.id, args) : list(home, args);
    process.stdout.write(render(args.command, result));
    if (args.command === 'undo' && !result.restored.length) process.exit(1);
  } catch (e) {
    process.stderr.write(`lib-journal: ${e.message}\n`);
    process.exit(1);
  }
}

module.exports = { newId, record, entries, list, undo, undoCommand, writeFileJournaled };
