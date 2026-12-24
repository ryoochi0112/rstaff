'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const route = require(path.join(ROOT, 'plugins', 'rstaff-delegation', 'scripts', 'route.js'));
const D = require(path.join(ROOT, 'plugins', 'rstaff-delegation', 'scripts', 'delegate.js'));
const TIER_MODEL = route.CODEX_TIER.medium.model;

// A fake codex on PATH: prints `printed` for --version, and touches `marker`
// only when called with anything else.
function fake(t, printed) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-codex-floor-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(bin);
  const marker = path.join(temp, 'started');
  fs.writeFileSync(path.join(bin, 'codex'), `#!/bin/sh
if [ "$1" = "--version" ]; then echo '${printed}'; exit 0; fi
touch '${marker}'
exit 0
`);
  fs.chmodSync(path.join(bin, 'codex'), 0o755);
  return { temp, bin, marker };
}

function runWith(t, printed, model) {
  const f = fake(t, printed);
  const prev = process.env.RSTAFF_CODEX_HOME;
  process.env.RSTAFF_CODEX_HOME = path.join(f.temp, 'codex-home');
  t.after(() => { if (prev === undefined) delete process.env.RSTAFF_CODEX_HOME; else process.env.RSTAFF_CODEX_HOME = prev; });
  const call = () => D.run({
    adapter: 'codex', mode: 'execute', cwd: f.temp, model, prompt: 'q', timeoutSec: 20,
    env: { ...process.env, PATH: `${f.bin}:/usr/bin:/bin` },
  });
  return { f, call };
}

function health(t, printed) {
  const f = fake(t, printed);
  const result = spawnSync(process.execPath, [path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'health.js'), '--json'], {
    cwd: f.temp, encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '', HOME: f.temp, RSTAFF_HOME: '',
      CLAUDE_CONFIG_DIR: path.join(f.temp, 'config'), PATH: `${f.bin}:/usr/bin:/bin` },
  });
  const rows = JSON.parse(result.stdout).results;
  return rows.find(r => r.check === 'codex tier support');
}

test(`codex floor: parseCodexVersion reads the real codex --version text`, () => {
  assert.deepEqual(route.parseCodexVersion('codex-cli 0.159.0'), { major: 0, minor: 159, patch: 0 });
  assert.equal(route.checkCodexFloor('codex-cli 0.159.0'), 'ok');
  assert.equal(route.checkCodexFloor('codex-cli 0.157.0'), 'below');
  assert.equal(route.checkCodexFloor('garbage'), 'unknown');
  assert.equal(route.CODEX_MIN_VERSION, '0.159.0');
});

test(`codex floor: run() refuses a tier model on codex 0.157.0 before starting codex`, t => {
  const { f, call } = runWith(t, 'codex-cli 0.157.0', TIER_MODEL);
  assert.throws(call, /0\.157\.0.*0\.159\.0/);
  assert.equal(fs.existsSync(f.marker), false);
});

test(`codex floor: run() starts codex on 0.159.0`, t => {
  const { f, call } = runWith(t, 'codex-cli 0.159.0', TIER_MODEL);
  call();
  assert.equal(fs.existsSync(f.marker), true);
});

test(`codex floor: run() proceeds when the version is unreadable`, t => {
  const { f, call } = runWith(t, 'garbage', TIER_MODEL);
  call();
  assert.equal(fs.existsSync(f.marker), true);
});

test(`codex floor: run() never refuses a model outside CODEX_TIER`, t => {
  const { f, call } = runWith(t, 'codex-cli 0.157.0', 'gpt-5.6-sol');
  call();
  assert.equal(fs.existsSync(f.marker), true);
});

test(`codex floor: health FAILs codex tier support below the floor`, t => {
  const row = health(t, 'codex-cli 0.157.0');
  assert.equal(row.status, 'FAIL');
  assert.match(row.note, /0\.157\.0/);
  assert.match(row.note, /0\.159\.0/);
});

test(`codex floor: health adds no FAIL at 0.159.0`, t => {
  assert.notEqual(health(t, 'codex-cli 0.159.0').status, 'FAIL');
});

test(`codex floor: health WARNs on an unreadable version`, t => {
  assert.equal(health(t, 'garbage').status, 'WARN');
});
