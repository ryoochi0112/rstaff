'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { VERSION_LOCATIONS_TEXT } = require('./lib-install.js');

const CORPORA = ['bashDeny', 'bashAsk', 'bashPass', 'secretDeny', 'secretClean'];

// A `{control}` or `{plain}` in a row's command stands for that fixture dir's
// path, which changes with every temp dir, so it is filled in as shell text
// that reads back as that path. Bare, it is one word, single-quoted only when
// it needs quoting. Opening a double-quoted string, it is that string's text.
// Elsewhere inside double quotes it is a word of a shell body (bash -c "...").
const shellWord = (dir) => (/^[\w@%+=:,./-]+$/.test(dir) ? dir : `'${dir.replace(/'/g, `'\\''`)}'`);
const doubleQuoted = (text) => text.replace(/["$`\\]/g, '\\$&');
function fillDirs(command, dirs) {
  if (!dirs) return command;
  return command.replace(/\{(control|plain)\}/g, (_, name, offset) => {
    const before = command.slice(0, offset);
    if (before.split('"').length % 2 === 1) return shellWord(dirs[name]);
    return doubleQuoted(before.endsWith('"') ? dirs[name] : shellWord(dirs[name]));
  });
}

function rowEvent(row, dirs) {
  if (!row.command) return { tool_input: { content: row.text } };
  const event = { tool_name: 'Bash', tool_input: { command: fillDirs(row.command, dirs) } };
  if (row.cwd && dirs) event.cwd = dirs[row.cwd];
  return event;
}

// A row's `cwd` names one of these dirs: `control` carries rstaff.json, `plain`
// does not. They live under the OS temp dir because the public tree, where the
// tests also run, is not a control repo.
function makeGuardDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-guard-'));
  const control = path.join(root, 'control');
  const plain = path.join(root, 'plain');
  fs.mkdirSync(control);
  fs.mkdirSync(plain);
  fs.writeFileSync(path.join(control, 'rstaff.json'), '');
  return { control, plain, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function expectedFor(_row, corpusName) {
  if (corpusName === 'bashAsk') return 'ask';
  if (corpusName === 'bashDeny' || corpusName === 'secretDeny') return 'deny';
  if (corpusName === 'bashPass' || corpusName === 'secretClean') return 'pass';
  return undefined;
}

function decodeDecision({ status, stdout }) {
  let output = {};
  try { output = JSON.parse(stdout); } catch (_) {}
  const permission = output.hookSpecificOutput && output.hookSpecificOutput.permissionDecision;
  return permission || (status === 0 && stdout === '' ? 'pass' : undefined);
}

function actualDecision(result) {
  const decision = decodeDecision(result);
  if (decision) return decision;
  if (result.signal) return `killed(${result.signal})`;
  if (result.status !== 0) return `exit ${result.status}`;
  if (result.stdout) return 'unparsable stdout';
  return `exit ${result.status}`;
}

const RELEASE_FIX = `run make release (it bumps the version in ${VERSION_LOCATIONS_TEXT} through a PR; run it again after the merge to reinstall)`;

function checkGuardPayloads({ pluginRoot, payloads, spawn, dirs, fix = RELEASE_FIX }) {
  const mismatches = [];
  if (!pluginRoot) {
    return {
      status: 'INFO',
      note: 'no installed rstaff plugin recorded in ~/.claude/plugins/installed_plugins.json — run install/install-apply.sh --install',
      mismatches,
    };
  }

  const ownDirs = dirs ? null : makeGuardDirs();
  let total = 0;
  try {
    for (const corpusName of CORPORA) {
      for (const row of payloads[corpusName]) {
        total += 1;
        const secret = corpusName === 'secretDeny' || corpusName === 'secretClean';
        const script = `${pluginRoot}/hooks/${secret ? 'secret-scan.js' : 'guard-bash.js'}`;
        const args = secret ? ['file'] : [];
        const result = spawn(script, args, JSON.stringify(rowEvent(row, dirs || ownDirs)));
        const expected = expectedFor(row, corpusName);
        const actual = actualDecision(result);
        if (actual !== expected) mismatches.push({ id: row.id, expected, actual });
      }
    }
  } finally {
    if (ownDirs) ownDirs.cleanup();
  }

  if (!mismatches.length) {
    return {
      status: 'PASS',
      note: `${total} guard payload rows replayed against ${pluginRoot}`,
      mismatches,
    };
  }

  const first = mismatches[0];
  return {
    status: 'FAIL',
    note: `${mismatches.length} of ${total} rows answer differently in the installed copy (${pluginRoot}) — first: ${first.id} expected ${first.expected} got ${first.actual}; fix: ${fix}`,
    mismatches,
  };
}

module.exports = { checkGuardPayloads, rowEvent, fillDirs, makeGuardDirs, expectedFor, decodeDecision };
