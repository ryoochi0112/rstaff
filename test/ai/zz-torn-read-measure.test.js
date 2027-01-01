'use strict';
// TEMPORARY measurement for CI's Linux host; removed before review. Never fails.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const { test } = require('node:test');
const SECONDS = 100;

if (process.argv[2] === 'w') {
  const end = Date.now() + 10000;
  for (let n = 1; Date.now() < end; n += 1) {
    fs.appendFileSync(process.argv[3], JSON.stringify({ event: 'start', pid: 1, pad: 'x'.repeat(380) }) + '\n');
    if (n % 40 === 0) fs.truncateSync(process.argv[3], 0);
  }
} else if (process.argv[2] === 'r') {
  const end = Date.now() + 10000;
  const at = {};
  let reads = 0;
  let torn = 0;
  while (Date.now() < end) {
    const s = fs.readFileSync(process.argv[3], 'utf8');
    reads += 1;
    if (s && s[0] === '{' && !s.includes('\0') && !s.endsWith('\n')) {
      torn += 1;
      const k = s.length % 4096;
      at[k] = (at[k] || 0) + 1;
    }
  }
  console.log(JSON.stringify({ reads, torn, sizeMod4096: at }));
} else {
  const source = fs.readFileSync(path.join(__dirname, 'sample-run.test.js'), 'utf8');
  const after = eval(source.match(/path\.join\(bin, 'claude'\), (`[\s\S]*?\n`), \{ mode/)[1]);
  const before = after.replace("text.slice(0, text.lastIndexOf('\\n')).split", 'text.trim().split');
  const args = ['-p', '--model', 'm', 'x'.repeat(300)];
  const line = value => JSON.stringify(value) + '\n';
  const own = line({ event: 'start', pid: 10000, argv: args, keyPresent: false }).length;
  const run = (shim, cross, root, end, tally) => (async () => {
    const dir = fs.mkdtempSync(path.join(root, 'p-'));
    const bin = path.join(dir, 'claude');
    const log = path.join(dir, 'log');
    fs.writeFileSync(bin, shim, { mode: 0o755 });
    while (Date.now() < end) {
      const size = (cross ? 4096 - 150 : 1000) - own;
      const done = line({ event: 'end', pid: 1 });
      const pad = p => line({ event: 'start', pid: 1, pad: p });
      fs.writeFileSync(log, pad('p'.repeat(size - done.length - pad('').length)) + done);
      const go = () => new Promise(resolve => {
        const child = cp.spawn(bin, args, { env: { ...process.env, SHIM_LOG: log, SHIM_BARRIER: '2' }, stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('close', code => resolve([code, stderr]));
      });
      for (const [code, stderr] of await Promise.all([go(), go()])) {
        if (code !== 0) {
          tally.failed += 1;
          const key = (stderr.match(/^\w*Error.*$/m) || [stderr.slice(0, 200)])[0];
          tally.errors[key] = (tally.errors[key] || 0) + 1;
        }
      }
      tally.trials += 1;
    }
  })();
  test('temporary torn-read measurement', async t => {
    if (before === after) throw new Error('could not rebuild the old shim');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'measure-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const report = (name, value) => fs.writeSync(2, `MEASURE ${name} ${JSON.stringify(value)}\n`);
    report('host', { cpus: os.cpus().length, release: os.release(), fs: cp.spawnSync('stat', ['-f', '-c', '%T', root], { encoding: 'utf8' }).stdout.trim() });
    const log = path.join(root, 'log');
    fs.writeFileSync(log, '');
    const start = mode => new Promise(resolve => {
      const child = cp.spawn(process.execPath, [__filename, mode, log], { stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.on('close', () => resolve(out.trim()));
    });
    report('raw', (await Promise.all([start('w'), start('r'), start('r')])).filter(Boolean));
    const end = Date.now() + SECONDS * 1000;
    const arms = { 'before-cross': [before, true], 'after-cross': [after, true], 'before-nocross': [before, false] };
    await Promise.all(Object.entries(arms).map(async ([name, [shim, cross]]) => {
      const tally = { trials: 0, failed: 0, errors: {} };
      await Promise.all([1, 2].map(() => run(shim, cross, root, end, tally)));
      report(name, tally);
    }));
  });
}
