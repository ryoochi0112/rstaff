'use strict';
// Shared fixture for the memory-*.test.js suites: a throwaway control repo and a
// throwaway HOME, so no test reads or writes the live store or the operator's files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const CORE = process.env.RSTAFF_CORE_ROOT || path.resolve(__dirname, '../../plugins/rstaff');
const M = require(path.join(CORE, 'scripts', 'lib-memory.js'));
const CLI = path.join(CORE, 'scripts', 'lib-memory.js');
const HOOKS = path.join(CORE, 'hooks');
const FAKE_MODEL = path.join(__dirname, 'fixtures', 'memory-fake-model.js');
const DAY = 864e5;

// { root, home, userHome }: home is the control repo (rstaff.json, profiles/, and an
// empty var/store/memory/ unless store: false); userHome holds an empty CLAUDE.md.
function mkFixture(t, { store = true, profiles = [] } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-memory-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'control');
  const userHome = path.join(root, 'user');
  fs.mkdirSync(path.join(home, 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}\n');
  for (const p of profiles) fs.writeFileSync(path.join(home, 'profiles', `${p}.md`), `# ${p}\n`);
  if (store) fs.mkdirSync(M.storeDir(home), { recursive: true });
  fs.mkdirSync(path.join(userHome, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(userHome, '.claude', 'CLAUDE.md'), '');
  return { root, home, userHome, repo: (name) => mkdirp(path.join(root, 'work', name)) };
}

function mkdirp(dir) { fs.mkdirSync(dir, { recursive: true }); return dir; }

const daysAgo = (n, now = Date.now()) => new Date(now - n * DAY).toISOString().slice(0, 10);

function entry(id, kind, statement, { source = 'repo-x', scope, confirmed = daysAgo(1), cite = ['abcd0000:1'] } = {}) {
  return { id, kind, statement, scope: scope || (kind === 'preference' ? 'global' : `repo:${source}`), source, cite, confirmed };
}

function writeStore(home, entries) {
  fs.mkdirSync(M.storeDir(home), { recursive: true });
  fs.writeFileSync(M.storeFile(home), M.serialize(entries));
}

function env(fx, extra = {}) {
  return {
    PATH: process.env.PATH, HOME: fx.userHome, USERPROFILE: fx.userHome, RSTAFF_HOME: fx.home,
    CLAUDE_CONFIG_DIR: path.join(fx.userHome, '.claude'), RSTAFF_MEMORY_MODEL_CMD: `"${process.execPath}" "${FAKE_MODEL}"`, ...extra,
  };
}

// Runs the session-start hook in cwd; returns { status, context }.
function sessionStart(fx, cwd, extra = {}) {
  const r = spawnSync(process.execPath, [path.join(HOOKS, 'session-start.js')], {
    input: JSON.stringify({ cwd }), cwd, encoding: 'utf8', env: env(fx, extra), timeout: 15000,
  });
  let context = '';
  if (r.stdout.trim()) context = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  return { status: r.status, stderr: r.stderr, context };
}

// AC 1's definition: from the line starting `## rstaff memory (` up to, not
// including, the next line starting `## `, or the end of output.
function memorySection(output) {
  const lines = output.split('\n');
  const start = lines.findIndex((l) => l.startsWith('## rstaff memory ('));
  if (start === -1) return null;
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end === -1) end = lines.length;
  return lines.slice(start, end).join('\n') + (end < lines.length ? '\n' : '');
}

const codePoints = (s) => [...s].length;

// A statement of exactly `n` code points, its words unique to `tag`, with eight
// astral characters so a UTF-16 length would miscount it by eight.
function statement(tag, n = 150) {
  let s = `Fixture ${tag} 𝓍𝓍𝓍𝓍𝓍𝓍𝓍𝓍 rule`;
  for (let k = 0; codePoints(s) < n; k += 1) s += ` ${tag}w${k}`;
  s = [...s].slice(0, n).join('');
  if (s.endsWith(' ')) s = s.slice(0, -1) + 'z';
  assert.equal(codePoints(s), n);
  return s;
}

// AC 1 fixture: 30 preferences + 70 recipes/principles over 3 repos, 40 in repo-x.
// Each statement is exactly 150 code points; dates are all distinct except one tie.
function ac1Entries(now = Date.now()) {
  const out = [];
  for (let i = 0; i < 30; i += 1) out.push(entry(`m-${(0x1000 + i).toString(16)}`, 'preference', statement(`p${i}`), { source: ['repo-x', 'repo-y', 'repo-z'][i % 3], confirmed: daysAgo(i === 29 ? 28 : i, now) }));
  const repos = [...Array(40).fill('repo-x'), ...Array(15).fill('repo-y'), ...Array(15).fill('repo-z')];
  repos.forEach((repo, i) => out.push(entry(`m-${(0x2000 + i).toString(16)}`, i % 2 ? 'principle' : 'recipe', statement(`r${i}`), { source: repo, confirmed: daysAgo(3 + (i % 40) * 2, now) })));
  return out;
}

function cli(fx, args, extra = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: fx.home, encoding: 'utf8', env: env(fx, extra), timeout: 60000 });
}

function journalIds(home) { return [...new Set(M.journalEntries(home).map((e) => e.id))]; }

// Every file under the store dir, path → bytes (base64), for byte-for-byte compares.
function snapshot(home) {
  const dir = M.storeDir(home);
  if (!fs.existsSync(dir)) return null;
  return Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f)).toString('base64')]));
}

// A Claude Code transcript: records in order, written as JSONL. Returns
// { file, session8, line(i) } where line(i) is the 1-based line of record i.
function transcript(dir, sessionId, records) {
  mkdirp(dir);
  const file = path.join(dir, `${sessionId}.jsonl`);
  fs.writeFileSync(file, records.map((r) => JSON.stringify({ sessionId, ...r })).join('\n') + '\n');
  return { file, session8: sessionId.slice(0, 8), line: (i) => i + 1 };
}

const rec = {
  human: (text, cwd) => ({ type: 'user', cwd, message: { role: 'user', content: text } }),
  humanBlocks: (text, cwd) => ({ type: 'user', cwd, message: { role: 'user', content: [{ type: 'text', text }] } }),
  assistant: (text, cwd) => ({ type: 'assistant', cwd, message: { role: 'assistant', content: [{ type: 'text', text }] } }),
  toolResult: (text, cwd) => ({ type: 'user', cwd, toolUseResult: { stdout: text }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: text }] } }),
  compaction: (text, cwd) => ({ type: 'user', cwd, isCompactSummary: true, message: { role: 'user', content: `This session is being continued from a previous conversation. ${text}` } }),
  meta: (text, cwd) => ({ type: 'user', cwd, isMeta: true, message: { role: 'user', content: text } }),
};

// The folder Claude Code keeps a cwd's transcripts in.
function projectDir(userHome, cwd) { return path.join(userHome, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-')); }

// AC 9: UTF-8, no NUL, and grep finds every statement with nothing else running.
function assertReadable(home) {
  const file = M.storeFile(home);
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.includes(0), false);
  new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const { entries } = M.readStore(home);
  assert.ok(entries.length > 0);
  for (const e of entries) {
    const g = spawnSync('grep', ['-rqF', '--', e.statement, M.storeDir(home)]);
    assert.equal(g.status, 0, `grep cannot find: ${e.statement}`);
  }
}


module.exports = {
  assertReadable,
  CORE, CLI, HOOKS, M, FAKE_MODEL, mkFixture, entry, writeStore, env, sessionStart, memorySection, codePoints,
  statement, ac1Entries, daysAgo, cli, journalIds, snapshot, transcript, rec, projectDir,
};
