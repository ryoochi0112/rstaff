#!/usr/bin/env node
// SessionEnd starts the memory reflect pass over this session's transcript in a
// detached process and returns at once. Nothing starts when memory is off, outside
// a control repo, or when the store is not there (reflect never creates it).
'use strict';
const { spawn } = require('child_process');
const { fs, path, readEvent, resolveHome, warn } = require('./lib');

try {
  const ev = readEvent();
  const cwd = ev.cwd || process.cwd();
  const home = resolveHome(cwd);
  const M = require('../scripts/lib-memory.js');
  if (process.env.RSTAFF_MEMORY !== 'off' && ev.transcript_path && fs.existsSync(path.join(home, 'rstaff.json'))
    && M.readStore(home).status === 'ok') {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'scripts', 'lib-memory.js'),
      'reflect', '--transcript', ev.transcript_path, '--cwd', cwd], {
      cwd: home, detached: true, stdio: 'ignore', env: { ...process.env, RSTAFF_HOME: home },
    });
    child.unref();
    const sessions = path.join(home, 'var', 'sessions');
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, 'memory-reflect.pid'),
      JSON.stringify({ pid: child.pid, at: new Date().toISOString(), transcript: ev.transcript_path }) + '\n');
  }
} catch (e) {
  warn(`memory reflect not started: ${e.code || e.message}`);
}
process.exit(0);
