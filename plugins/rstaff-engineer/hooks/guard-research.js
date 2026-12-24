#!/usr/bin/env node
// /research write guard. While a /rstaff-engineer:research run is armed for a
// session, every file write outside its run directory $CTRL/var/research/<repo>/
// is denied. One script, three modes (argv[2]):
//   prompt  UserPromptSubmit: a /research prompt arms. No prompt disarms.
//   skill   PreToolUse(Skill): rstaff-engineer:research (or bare research) arms.
//   tool    PreToolUse(Write|Edit|MultiEdit|NotebookEdit|Bash): while armed, a
//           write tool must target the run dir, and Bash must be one of the
//           exact commands /research step 2 runs.
// Once armed, the session stays guarded until it ends. Every event of the
// session carries its session_id, subagents (nested or resumed) included, so
// one marker in the OS tmp dir guards them all, and a `cd` cannot hide it.
// Arming again overwrites the marker: the newest run's directory wins.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const MODE = process.argv[2];
const RESEARCH = /^\s*\/(?:rstaff-engineer:)?research(?:\s|$)/;
const REMINDERS = /^(?:\s*<system-reminder>[\s\S]*?<\/system-reminder>)+/;
const SESSION = /^[A-Za-z0-9_-]{1,128}$/;
const SKILLS = new Set(['rstaff-engineer:research', 'research']);

const promptText = (prompt) => String(prompt || '').replace(REMINDERS, '').trim();
const isResearch = (prompt) => RESEARCH.test(promptText(prompt));
let researchPrompt; // set once the prompt is classified

// Fail closed on an error thrown at run time, including a failure to load ./lib.
// Written without ./lib so it works when ./lib is the failure.
process.on('uncaughtException', (e) => {
  const reason = `rstaff guard-research internal error (${e && e.message})`;
  if (MODE === 'prompt') {
    if (researchPrompt === undefined) {
      try { researchPrompt = isResearch(JSON.parse(fs.readFileSync(0, 'utf8')).prompt); } catch (_) { researchPrompt = false; }
    }
    if (researchPrompt) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: `${reason}; the /research write guard could not arm, so the run does not start.` }));
    } else {
      try { process.stderr.write(`${reason}; prompt passed.\n`); } catch (_) {}
    }
    process.exit(0);
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'ask',
    permissionDecisionReason: `${reason}; confirm the tool request before continuing.`,
  } }));
  process.exit(0);
});

const { spawnSync } = require('child_process');
const { readEventStrict, resolveHome, warn, denyTool, askTool, blockPrompt, pass } = require('./lib');

// ---------------------------------------------------------------------------
// Marker: { runDir, armedAt, via } at <tmp>/rstaff-research-guard/<session>.json

function markerFile(sessionId) {
  return typeof sessionId === 'string' && SESSION.test(sessionId)
    ? path.join(os.tmpdir(), 'rstaff-research-guard', `${sessionId}.json`) : null;
}

// Writes JSON to file through a rename, in a dir only this user can change.
// Returns null on success, or why it failed.
function writePrivate(file, value) {
  try {
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(dir);
    if (!st.isDirectory()) return `${dir} is not a directory`;
    // Another user who owns or can write the dir could delete the file.
    if (typeof process.getuid === 'function' && (st.uid !== process.getuid() || (st.mode & 0o022))) {
      return `${dir} is not private to this user`;
    }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
    return null;
  } catch (e) {
    return e.code || e.message;
  }
}

// { runDir } from the marker, { missing } when it is absent, or { error }.
function readMarker(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { missing: true } : { error: `cannot read ${file} (${e.code || e.message})` };
  }
  try {
    const state = JSON.parse(raw);
    if (state && typeof state.runDir === 'string' && path.isAbsolute(state.runDir)) return { runDir: state.runDir };
  } catch (_) {}
  return { error: `${file} is corrupt` };
}

// $CTRL as /research step 2 finds it: RSTAFF_HOME as-is when set, else the
// walk-up to rstaff.json (resolveHome, with its fallback when nothing resolves).
function runDirFor(cwd) {
  const base = typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : process.cwd();
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: base, encoding: 'utf8', timeout: 2000 });
  const root = top.status === 0 && top.stdout.trim() ? top.stdout.trim() : base;
  const env = (process.env.RSTAFF_HOME || '').trim();
  const ctrl = env ? path.resolve(base, env) : resolveHome(base);
  return path.join(ctrl, 'var', 'research', path.basename(root));
}

// Returns null on success, or why arming failed.
function arm(event, via) {
  const file = markerFile(event.session_id);
  if (!file) return 'the event has no valid session_id';
  return writePrivate(file, { runDir: runDirFor(event.cwd), armedAt: new Date().toISOString(), via });
}

// ---------------------------------------------------------------------------
// Write tools. A path with a `..` segment is refused as given. Otherwise the
// deepest existing ancestor is realpath-ed (macOS /var -> /private/var; a
// symlink inside the run dir that points out) and the missing rest, which the
// tool creates as plain folders and a file, is appended. A dangling symlink on
// the way is refused: the write would land wherever it points.

function canonical(abs) {
  const rest = [];
  let cur = abs;
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest); } catch (e) {
      if (e.code !== 'ENOENT') return null;
    }
    try { fs.lstatSync(cur); return null; } catch (_) {} // exists but does not resolve: a dangling link
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    rest.unshift(path.basename(cur));
    cur = parent;
  }
}

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

const PATH_FIELD = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };

// Returns null when the write may run, else what was refused.
function checkWrite(event, runDir) {
  const field = PATH_FIELD[event.tool_name];
  if (!field) return `the tool ${event.tool_name}`;
  const file = (event.tool_input || {})[field];
  if (typeof file !== 'string' || !file) return `a ${event.tool_name} call with no ${field}`;
  if (file.split(/[\\/]/).includes('..')) return `a ${event.tool_name} to ${file}, a path with a .. segment`;
  const abs = path.isAbsolute(file) ? path.resolve(file)
    : typeof event.cwd === 'string' && path.isAbsolute(event.cwd) ? path.resolve(event.cwd, file) : null;
  const target = abs && canonical(abs);
  const root = canonical(runDir);
  return target && root && inside(root, target) ? null : `a ${event.tool_name} to ${target || file}`;
}

// ---------------------------------------------------------------------------
// Bash: only the exact commands /research step 2 runs. No parsing: a shell
// lexer cannot tell what a zsh command writes.

const SHELL_SAFE = /^[A-Za-z0-9_./@%+,:-]+$/;
function bashAllowed(runDir) {
  const dirs = [runDir, `${runDir}/`];
  const forms = dirs.flatMap((d) => [
    SHELL_SAFE.test(d) && d,
    !/["$`\\]/.test(d) && `"${d}"`,
    !d.includes("'") && `'${d}'`,
  ]).filter(Boolean);
  return new Set(['printenv RSTAFF_HOME', 'git rev-parse --show-toplevel', 'pwd', ...forms.map((f) => `mkdir -p ${f}`)]);
}

const STAYS_ON = 'The guard stays on until this session ends; start a new session to write elsewhere.';
const guidance = (runDir) => `Write notes with the Write tool under ${runDir} (it creates folders); `
  + `read with Read, Grep, Glob, WebFetch. ${STAYS_ON}`;
const bashRefusal = (runDir) => `rstaff: /research is read-only outside ${runDir}. Bash is limited to: `
  + `printenv RSTAFF_HOME, git rev-parse --show-toplevel, pwd, mkdir -p "${runDir}". ${guidance(runDir)}`;
const writeRefusal = (runDir, what) => `rstaff: /research is read-only outside ${runDir}. Refused: ${what}. ${guidance(runDir)}`;

function promptMode(event) {
  researchPrompt = isResearch(event.prompt);
  if (researchPrompt) {
    const failed = arm(event, 'prompt');
    if (failed) blockPrompt(`rstaff: the /research write guard could not arm (${failed}), so the run does not start.`);
  }
  pass();
}

function skillMode(event) {
  // Claude Code trims the name, drops a leading / and resolves a bare name.
  const name = String((event.tool_input && event.tool_input.skill) || '').trim().replace(/^\//, '');
  if (SKILLS.has(name)) {
    const failed = arm(event, 'skill');
    if (failed) denyTool(`rstaff: the /research write guard could not arm (${failed}), so ${name} does not start.`);
  }
  pass();
}

// The marker guards every event of the session: the coordinator and any agent_id.
function toolMode(event) {
  const file = markerFile(event.session_id);
  if (!file) pass();
  const state = readMarker(file);
  if (state.missing) pass();
  if (state.error) denyTool(`rstaff: the /research write guard ${state.error}; every write is refused. ${STAYS_ON}`);
  const { runDir } = state;
  if (event.tool_name === 'Bash') {
    const command = event.tool_input && event.tool_input.command;
    if (typeof command !== 'string' || !bashAllowed(runDir).has(command.trim())) denyTool(bashRefusal(runDir));
    pass();
  }
  const what = checkWrite(event, runDir);
  if (what) denyTool(writeRefusal(runDir, what));
  pass();
}

function main() {
  const { event, malformed } = readEventStrict();
  if (MODE === 'prompt') {
    if (malformed) { researchPrompt = false; warn('guard-research: malformed prompt event; passed without arming'); pass(); }
    promptMode(event);
  }
  if (MODE !== 'skill' && MODE !== 'tool') askTool(`rstaff: guard-research run with unknown mode "${MODE}"; confirm the tool request.`);
  if (malformed) askTool('rstaff: malformed event input; confirm the tool request before continuing.');
  if (MODE === 'skill') skillMode(event);
  toolMode(event);
}

main();
