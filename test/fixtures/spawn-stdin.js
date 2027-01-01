// spawnSync whose `input` reaches the child as a regular file on stdin.
// spawnSync sends `input` over a socket, calls shutdown() and keeps its end open.
// On macOS a child already blocked in read() then sometimes never wakes for
// end-of-input (seen with inputs of about 70 KB and up) and sits there until the
// timeout kills it. A file has no such wake-up to lose.
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function spawnWithStdin(command, args, { input = '', stdio = ['pipe', 'pipe', 'pipe'], ...options } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rstaff-stdin-${process.pid}-`));
  let fd;
  try {
    const file = path.join(dir, 'stdin');
    fs.writeFileSync(file, input);
    fd = fs.openSync(file, 'r');
    return spawnSync(command, args, { ...options, stdio: [fd, ...stdio.slice(1)] });
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { spawnWithStdin };
