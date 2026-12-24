'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { resolveHome } = require('../../plugins/rstaff/hooks/lib.js');
const { fingerprint } = require('../../plugins/rstaff/scripts/lib-review-rounds.js');
const { loadState, resolveVerify, shellquote, statePath, validSid } = require('../../plugins/rstaff/scripts/lib-gate.js');

const core = path.resolve(__dirname, '../../plugins/rstaff');
const invocation = [process.execPath, __filename].map(shellquote).join(' ');
const [mode, session] = process.argv.slice(2);

function useScratch(sid) {
  if (!validSid(sid)) throw new Error('invalid Codex session ID');
  const base = path.join(os.tmpdir(), `rstaff-codex-${process.getuid?.() ?? 'user'}`);
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const info = fs.lstatSync(base);
  if (!info.isDirectory() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077)))) {
    throw new Error('rstaff scratch directory is not private');
  }
  const dir = path.join(base, sid);
  const objects = path.join(dir, 'objects');
  fs.mkdirSync(objects, { recursive: true, mode: 0o700 });
  process.env.RSTAFF_GATE_STATE_DIR = dir;
  process.env.RSTAFF_GATE_OBJECT_DIR = objects;
  return dir;
}

function projectRoot(cwd) {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, env, encoding: 'utf8' });
  if (git.status !== 0) throw new Error(git.error?.message || git.stderr?.trim() || 'Git repository required');
  return git.stdout.trim();
}

function verify(sid) {
  const root = projectRoot(process.cwd());
  const control = resolveHome(root);
  const command = resolveVerify(root, control);
  if (!command) throw new Error('configure a verify target in Makefile or a Verify (DoD) command in the rstaff profile');

  const run = spawnSync(process.execPath, [path.join(core, 'scripts/verify-run.js'), sid, command], {
    cwd: root,
    stdio: 'inherit',
  });
  if (run.error) throw run.error;
  if (run.status !== 0) return run.status ?? 1;

  const current = fingerprint(root);
  const record = loadState(statePath(control, sid)).repos[root];
  if (!current || !record?.greens.includes(current.wtree)) {
    throw new Error('verify exited successfully but no receipt matches the current working tree');
  }
  console.log(`rstaff verify PASS · ${current.wtree.slice(0, 7)}`);
  return 0;
}

function hook(action) {
  const input = fs.readFileSync(0, 'utf8');
  const event = JSON.parse(input);
  const scratch = useScratch(event?.session_id);
  if (action === 'end') {
    fs.rmSync(scratch, { recursive: true, force: true });
    return {};
  }
  const run = spawnSync(process.execPath, [path.join(core, 'hooks/completion-gate.js'), action], {
    input,
    encoding: 'utf8',
  });
  if (run.stderr) process.stderr.write(run.stderr);
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`completion gate exited ${run.status}`);
  const output = run.stdout.trim() ? JSON.parse(run.stdout) : {};

  if (output.decision === 'block') {
    if (event.stop_hook_active) {
      return { systemMessage: `rstaff verification still pending. ${output.reason.split('\n')[0]}` };
    }
    output.reason = `Run the rstaff verifier from the project: ${invocation} verify ${shellquote(event.session_id)}\n${output.reason}`;
  }
  return output;
}

async function main() {
  if (mode === 'verify') {
    const sid = session ?? randomUUID();
    const scratch = useScratch(sid);
    try { process.exitCode = verify(sid); }
    finally { if (!session) fs.rmSync(scratch, { recursive: true, force: true }); }
  } else if (mode === 'baseline' || mode === 'stop' || mode === 'end') {
    console.log(JSON.stringify(hook(mode)));
  } else if (mode === 'hook-config') {
    const command = (action) => [{ hooks: [{ type: 'command', command: `${invocation} ${action}`, timeout: 15 }] }];
    const hooks = { SessionStart: command('baseline'), Stop: command('stop'), SessionEnd: command('end') };
    console.log(JSON.stringify({ hooks }, null, 2));
  } else if (mode === 'review' || mode === 'dispatch') {
    const shared = { base: { type: 'string' }, run: { type: 'boolean' }, timeout: { type: 'string', default: '600' } };
    const specific = mode === 'review'
      ? { spec: { type: 'string' }, feature: { type: 'string' }, continue: { type: 'boolean' } }
      : { 'codex-review': { type: 'boolean' }, 'resume-edits': { type: 'boolean' } };
    const { values, positionals } = parseArgs({
      args: process.argv.slice(3), options: { ...shared, ...specific }, allowPositionals: mode === 'dispatch',
    });
    values.timeout = Number(values.timeout);
    if (!Number.isInteger(values.timeout) || values.timeout < 1 || values.timeout > 3600) {
      throw new Error('--timeout requires whole seconds from 1 to 3600');
    }
    const result = mode === 'review' ? await require('./review').review(values)
      : await require('./dispatch').dispatch(positionals, values);
    console.log(JSON.stringify(result, null, 2));
    if (result.verdict === 'block' || (Array.isArray(result) && result.some(item =>
      item.state === 'needs_human' || item.state === 'stopped'))) process.exitCode = 2;
  } else {
    throw new Error('usage: node rstaff.js verify [session-id] | hook-config | review --spec FILE [--run] | dispatch SLUG... [--run] [--codex-review]');
  }
}

main().catch(error => {
  console.error(`rstaff Codex: ${error.message}`);
  process.exitCode = 1;
});
