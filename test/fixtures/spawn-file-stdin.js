'use strict';
// spawnSync, but `input` reaches the child as a file on stdin instead of a pipe.
// Node's pipes are socketpairs, and on macOS a child blocked in read(0) can miss
// the wakeup for end-of-input when spawnSync sends a large input (seen at 70 KiB
// and up): it has every byte, then sleeps until the timeout kills it. Any reader
// hangs this way, not only our hooks. Async spawn did not lose a wakeup in
// 125,000 runs. A file has no such wakeup to lose.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function spawnSyncFileStdin(command, args, { input, stdio = ['pipe', 'pipe', 'pipe'], ...options }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-stdin-'));
  let fd;
  try {
    const file = path.join(dir, 'input');
    fs.writeFileSync(file, input);
    fd = fs.openSync(file, 'r');
    return spawnSync(command, args, { ...options, stdio: [fd, ...stdio.slice(1)] });
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { spawnSyncFileStdin };
