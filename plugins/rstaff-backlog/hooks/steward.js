#!/usr/bin/env node
// The backlog steward, always on. SessionStart (`session-start`) and a prompt
// that says "merged" (`prompt`) run scripts/lib-steward-pass.js. Its summary
// goes to the user as systemMessage (additionalContext alone reaches only the
// model) and to the model as additionalContext. Never blocks: every failure exits 0.
// Silent (no output at all) when cwd is in no managed repo (a profile's **Repo:**
// path or the control repo) with a backlog file, and when there is nothing to
// say: no change, no note, no roadmap offer and no ready ticket, which in
// practice means a parked or retired repo. Otherwise the first line always shows,
// so the user learns the steward ran even when it changed nothing.
'use strict';
const path = require('path');
const { readEvent, resolveHome, warn } = require('./lib');

const mode = process.argv[2];
const MERGED = /\bmerged\b/i;
// A short chat line, not a pasted log that happens to contain the word.
const MAX_PROMPT = 80;

async function main() {
  const ev = readEvent();
  const prompt = String(ev.prompt || '');
  if (mode === 'prompt' && (prompt.length > MAX_PROMPT || !MERGED.test(prompt))) return;
  const cwd = ev.cwd || process.cwd();
  const { runPass } = require(path.join(__dirname, '..', 'scripts', 'lib-steward-pass.js'));
  const { lines, undo } = await runPass({ cwd, home: resolveHome(cwd) });
  if (!lines.length) return;
  const summary = lines.join('\n');
  // The user sees only the journal id; the model gets the command that reverts it.
  const { undoCommand } = require(path.join(__dirname, '..', 'scripts', 'lib-journal.js'));
  const revert = undo ? `\nTo revert this pass's backlog edits: ${undoCommand(undo)}` : '';
  process.stdout.write(JSON.stringify({
    systemMessage: summary,
    hookSpecificOutput: {
      hookEventName: mode === 'prompt' ? 'UserPromptSubmit' : 'SessionStart',
      additionalContext: `rstaff backlog steward (already shown to the user; its plan is the next action):\n${summary}${revert}`,
    },
  }));
}

main().then(() => process.exit(0), (e) => { warn(`steward: ${e.message}`); process.exit(0); });
