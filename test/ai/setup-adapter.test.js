'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const repo = path.resolve(__dirname, '../..');
const script = path.join(repo, 'plugins/rstaff-ai/scripts/adapter.js');
const { readAdapters, declare } = require(script);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-declare-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { product: path.join(root, 'acme-api'), profile: path.join(root, 'control home', 'profiles', 'acme-api.md') };
}

test('declare on a sample copy creates a profile the reader selects, with a resolved cwd', t => {
  const f = fixture(t);
  fs.cpSync(path.join(repo, 'plugins/rstaff-ai/samples/label-task'), f.product, { recursive: true });
  const declared = JSON.parse(fs.readFileSync(path.join(f.product, 'rstaff-adapter.json'), 'utf8'));
  const cli = spawnSync(process.execPath, [script, 'declare', `${f.product}/../acme-api`, f.profile], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  const read = spawnSync(process.execPath, [script, f.profile], { encoding: 'utf8' });
  assert.equal(read.status, 0, read.stderr);
  assert.deepEqual(JSON.parse(read.stdout),
    { name: 'label-exact-match', ...declared['label-exact-match'], cwd: f.product });
});

test('declare keeps an existing profile, replaces a stale cwd, and refuses a second section', t => {
  const f = fixture(t);
  fs.mkdirSync(f.product);
  fs.mkdirSync(path.dirname(f.profile), { recursive: true });
  fs.writeFileSync(f.profile, '**Verify (DoD):** `make check`\n');
  const declared = { first: { run: 'node first.js', cwd: 'old-path' }, second: { run: 'node second.js' } };
  fs.writeFileSync(path.join(f.product, 'rstaff-adapter.json'), JSON.stringify(declared));
  declare(f.product, f.profile);
  const text = fs.readFileSync(f.profile, 'utf8');
  assert.ok(text.startsWith('**Verify (DoD):** `make check`\n'));
  assert.deepEqual(readAdapters(text), {
    first: { ...declared.first, cwd: f.product }, second: { ...declared.second, cwd: f.product },
  });
  assert.throws(() => declare(f.product, f.profile), /already has an experiment\.adapters section/);
  assert.equal(fs.readFileSync(f.profile, 'utf8'), text);
});
