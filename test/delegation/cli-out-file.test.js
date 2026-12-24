'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const route = require('../../plugins/rstaff-delegation/scripts/route.js');

const delegate = path.join(__dirname, '../..', 'plugins', 'rstaff-delegation', 'scripts', 'delegate.js');
const THREAD = '01a0f0ae-7afe-7a12-bc7b-f22b7762fa67';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-out-file-'));
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'codex-home');
  fs.mkdirSync(bin);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(bin, 'gemini'), ['#!/bin/sh', "printf '%s\\n' 'gemini text'", ''].join('\n'));
  fs.writeFileSync(path.join(bin, 'codex'), [
    `#!${process.execPath}`,
    `if (process.argv[2] === '--version') { console.log('codex-cli ${route.CODEX_MIN_VERSION}'); process.exit(0); }`,
    `console.log(JSON.stringify({ type: 'thread.started', thread_id: '${THREAD}' }));`,
    "console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'codex text' } }));",
    "console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }));",
    '',
  ].join('\n'));
  fs.chmodSync(path.join(bin, 'gemini'), 0o755);
  fs.chmodSync(path.join(bin, 'codex'), 0o755);
  fs.writeFileSync(path.join(dir, 'brief.md'), 'facts');
  const cli = (args) => spawnSync(process.execPath, [delegate, ...args, '--usage-log', path.join(dir, 'usage.jsonl')], {
    encoding: 'utf8', timeout: 20000,
    env: { ...process.env, PATH: `${bin}:${path.dirname(process.execPath)}`, CODEX_HOME: home, RSTAFF_CODEX_HOME: home, RSTAFF_GEMINI_PROJECT: 'project-from-test' },
  });
  return { dir, cli };
}

test('cli -o: writes the file for codex execute as well as gemini draft', () => {
  const { dir, cli } = setup();
  try {
    const g = path.join(dir, 'g', 'out.md');
    const rg = cli(['gemini', 'draft', '--brief', path.join(dir, 'brief.md'), '-o', g]);
    assert.equal(rg.status, 0, rg.stderr);
    assert.equal(fs.readFileSync(g, 'utf8'), 'gemini text\n');
    assert.equal(JSON.parse(rg.stdout).ok, true);

    const c = path.join(dir, 'c', 'out.md');
    const rc = cli(['codex', 'execute', '--cwd', dir, '--prompt', 'go', '-o', c]);
    assert.equal(rc.status, 0, rc.stderr);
    assert.equal(fs.readFileSync(c, 'utf8'), 'codex text');
    const env = JSON.parse(rc.stdout);
    assert.equal(env.ok, true);
    assert.equal(env.text, 'codex text');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cli -o: an unwritable output path gives ok:false, exit 1, and an "output file:" stderrTail', () => {
  const { dir, cli } = setup();
  try {
    fs.writeFileSync(path.join(dir, 'blocker'), 'i am a file');
    const out = path.join(dir, 'blocker', 'out.md');
    const r = cli(['codex', 'execute', '--cwd', dir, '--prompt', 'go', '-o', out]);
    assert.equal(r.status, 1, r.stderr);
    const env = JSON.parse(r.stdout);
    assert.equal(env.ok, false);
    assert.match(env.stderrTail, /output file:/);
    assert.equal(fs.existsSync(out), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cli envelope: a run that throws has the same keys as a run that succeeds', () => {
  const { dir, cli } = setup();
  try {
    const ok = cli(['codex', 'execute', '--cwd', dir, '--prompt', 'go']);
    assert.equal(ok.status, 0, ok.stderr);
    const bad = cli(['codex', 'execute', '--reasoning-effort', 'maxx', '--cwd', dir, '--prompt', 'go']);
    assert.equal(bad.status, 1, bad.stderr);
    const badEnv = JSON.parse(bad.stdout);
    assert.equal(badEnv.ok, false);
    assert.match(badEnv.stderrTail, /unknown codex reasoning effort "maxx"/);
    const okKeys = Object.keys(JSON.parse(ok.stdout)).sort();
    assert.deepEqual(Object.keys(badEnv).sort(), okKeys);
    assert.ok(okKeys.includes('timeoutMs'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cli header: the usage comment lists draft and says -o covers every adapter', () => {
  const head = fs.readFileSync(delegate, 'utf8').split('\n').slice(0, 25).join('\n');
  assert.match(head, /<codex execute\|gemini draft>/);
  assert.match(head, /-o[^\n]*every adapter/i);
});
