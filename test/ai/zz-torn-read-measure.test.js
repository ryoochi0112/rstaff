'use strict';
// TEMPORARY measurement for CI's Linux host; removed before review. Never fails.
// One writer makes only COMPLETE appends; the old and the fixed shim, otherwise unmodified, poll that same log.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const { test } = require('node:test');
const SECONDS = 110;

if (process.argv[2] === 'w') {
  const end = Date.now() + 3600;
  const record = event => JSON.stringify({ event, pid: 1, pad: 'x'.repeat(360) }) + '\n';
  let next = process.hrtime.bigint();
  while (Date.now() < end) {
    for (const event of ['start', 'end']) {
      fs.appendFileSync(process.argv[3], record(event));
      next += 130000n;
      while (process.hrtime.bigint() < next);
    }
  }
} else {
  const source = fs.readFileSync(path.join(__dirname, 'sample-run.test.js'), 'utf8');
  const after = eval(source.match(/path\.join\(bin, 'claude'\), (`[\s\S]*?\n`), \{ mode/)[1]);
  const before = after.replace("text.slice(0, text.lastIndexOf('\\n')).split", 'text.trim().split');
  test('temporary torn-read measurement', async t => {
    if (before === after) throw new Error('could not rebuild the old shim');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'measure-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const arms = { before, after };
    const tally = {};
    for (const [name, shim] of Object.entries(arms)) {
      fs.writeFileSync(path.join(root, name), shim, { mode: 0o755 });
      tally[name] = { shims: 0, failed: 0, errors: {} };
    }
    const log = path.join(root, 'log');
    const end = Date.now() + SECONDS * 1000;
    while (Date.now() < end) {
      fs.writeFileSync(log, '');
      const writer = cp.spawn(process.execPath, [__filename, 'w', log], { stdio: 'ignore' });
      const written = new Promise(resolve => writer.on('close', resolve));
      await Promise.all(['before', 'after', 'before', 'after', 'before', 'after'].map(name => new Promise(resolve => {
        const child = cp.spawn(path.join(root, name), ['x'], { env: { ...process.env, SHIM_LOG: log, SHIM_BARRIER: '99' }, stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('close', code => {
          tally[name].shims += 1;
          if (code !== 0) {
            tally[name].failed += 1;
            const key = `exit ${code}: ${(stderr.match(/^\w*Error.*$/m) || [stderr.slice(0, 200)])[0].replace(/\d+/g, 'N')}`;
            tally[name].errors[key] = (tally[name].errors[key] || 0) + 1;
          }
          resolve();
        });
      })));
      await written;
    }
    fs.writeSync(2, `MEASURE ${JSON.stringify(tally)}\n`);
  });
}
