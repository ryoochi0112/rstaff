'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const I = require(path.join(__dirname, '..', '..', 'maintainer', 'lib-install.js'));

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function mkVersionFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-versions-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root]);
  for (const file of I.VERSION_LOCATIONS.json.filter(file => file !== 'rstaff.json')) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    const json = file === '.claude-plugin/marketplace.json'
      ? { name: 'rstaff', plugins: [{ name: 'rstaff', source: './plugins/rstaff', version: '1.2.3' }] } : { version: '1.2.3' };
    fs.writeFileSync(path.join(root, file), JSON.stringify(json));
  }
  fs.mkdirSync(path.join(root, 'docs'));
  fs.writeFileSync(path.join(root, I.VERSION_LOCATIONS.heading.file), '## Status (v1.2.3)\n');
  execFileSync('git', ['add', '.'], { cwd: root });
  return root;
}

function fixtureBumpNote(root) {
  const homedir = path.join(root, 'fake-home');
  const cache = path.join(root, 'cache');
  fs.mkdirSync(cache);
  fs.mkdirSync(path.join(homedir, '.claude/plugins'), { recursive: true });
  const configDir = path.join(homedir, '.claude');
  fs.writeFileSync(path.join(configDir, 'plugins/installed_plugins.json'), JSON.stringify({
    plugins: { 'rstaff@rstaff': [{ version: '1.2.3', installPath: cache }] },
  }));
  const verdict = I.checkInstall(root, homedir, { configDir });
  assert.equal(verdict.action, 'bump');
  return verdict.note;
}

function assertKept(v) {
  assert.ok(v.json.includes('rstaff.json'));
  assert.equal(v.count, 11);
  assert.match(v.text, /ELEVEN/);
  assert.match(v.text, /rstaff\.json/);
}

test('a git error keeps rstaff.json in the checked locations', t => {
  const missing = path.join(tmpDir(t, 'rstaff-vl-'), 'nope');
  assertKept(I.versionLocations(missing));

  assertKept(I.versionLocations(tmpDir(t, 'rstaff-vl-nogit-')));

  // A NUL byte in the path makes spawnSync throw, so the git helper returns null.
  assertKept(I.versionLocations('bad\u0000home'));

  const root = mkVersionFixture(t);
  // Installed copy at the same version with differing files, so the verdict is 'bump'.
  const cache = path.join(root, 'cache');
  fs.mkdirSync(path.join(root, 'plugins/rstaff'), { recursive: true });
  fs.writeFileSync(path.join(root, 'plugins/rstaff/a.txt'), 'source');
  const shimDir = tmpDir(t, 'rstaff-vl-shim-');
  fs.writeFileSync(path.join(shimDir, 'git'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const oldPath = process.env.PATH;
  t.after(() => { process.env.PATH = oldPath; });
  // Fixture is built above, before the failing shim goes on PATH.
  const note = (() => {
    const homedir = path.join(root, 'fake-home');
    fs.mkdirSync(cache);
    fs.writeFileSync(path.join(cache, 'a.txt'), 'installed');
    fs.mkdirSync(path.join(homedir, '.claude/plugins'), { recursive: true });
    const configDir = path.join(homedir, '.claude');
    fs.writeFileSync(path.join(configDir, 'plugins/installed_plugins.json'), JSON.stringify({
      plugins: { 'rstaff@rstaff': [{ version: '1.2.3', installPath: cache }] },
    }));
    process.env.PATH = `${shimDir}${path.delimiter}${oldPath}`;
    const verdict = I.checkInstall(root, homedir, { configDir });
    assert.equal(verdict.action, 'bump');
    return verdict.note;
  })();
  assertKept(I.versionLocations(root));
  assert.match(note, /rstaff\.json/);
  assert.match(note, /Run: make release/);
});

test('an untracked rstaff.json is still dropped when git succeeds', t => {
  const root = mkVersionFixture(t);
  const v = I.versionLocations(root);
  assert.equal(v.count, 10);
  assert.match(v.text, /all TEN declared/);
  assert.doesNotMatch(v.text, /rstaff\.json/);
  assert.match(fixtureBumpNote(root), /all TEN declared/);
});

test('the count word follows the list length through the locations parameter', t => {
  const root = mkVersionFixture(t);
  const mk = n => Array.from({ length: n }, (_, i) => `f${i}.json`);
  // n files plus the heading the text always names.
  for (const [n, want] of [[9, 'TEN'], [12, 'THIRTEEN'], [19, '20']]) {
    const v = I.versionLocations(root, undefined, mk(n));
    assert.equal(v.count, n + 1);
    assert.match(v.text, new RegExp(`all ${want} declared`));
    assert.doesNotMatch(v.text, /ELEVEN|TWELVE/);
  }
});

test('a copy of the default list counts the same as the default', t => {
  const root = tmpDir(t, 'rstaff-vl-nogit-');
  const byDefault = I.versionLocations(root);
  const byCopy = I.versionLocations(root, undefined, [...I.VERSION_LOCATIONS.json]);
  assert.equal(byCopy.count, byDefault.count);
  assert.equal(byCopy.text, byDefault.text);
  assert.equal(byDefault.text, I.VERSION_LOCATIONS_TEXT);
});

test('a tracked rstaff.json gives eleven locations', t => {
  const root = mkVersionFixture(t);
  fs.writeFileSync(path.join(root, 'rstaff.json'), JSON.stringify({ version: '1.2.3' }));
  execFileSync('git', ['add', 'rstaff.json'], { cwd: root });
  assertKept(I.versionLocations(root));
});
