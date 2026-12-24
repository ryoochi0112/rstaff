'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { extractNames, findClaudeBinary, assessProgram, assessBinary } = require('../../maintainer/lib-builtin-names.js');
const ROOT = path.resolve(__dirname, '../..');
const frozen = JSON.parse(fs.readFileSync(path.join(ROOT, 'maintainer/builtin-names.json'), 'utf8'));

// Bare names a plugins dir ships: commands/<n>.md basenames and skills/<dir> names.
function shippedNames(pluginsDir) {
  const out = [];
  for (const plugin of fs.readdirSync(pluginsDir)) {
    const commands = path.join(pluginsDir, plugin, 'commands');
    if (fs.existsSync(commands)) {
      for (const f of fs.readdirSync(commands)) if (f.endsWith('.md')) out.push({ plugin, kind: 'command', name: f.slice(0, -3) });
    }
    const skills = path.join(pluginsDir, plugin, 'skills');
    if (fs.existsSync(skills)) {
      for (const d of fs.readdirSync(skills, { withFileTypes: true })) if (d.isDirectory()) out.push({ plugin, kind: 'skill', name: d.name });
    }
  }
  return out;
}
const collisions = (pluginsDir, names) => {
  const set = new Set(names);
  return shippedNames(pluginsDir).filter(s => set.has(s.name));
};

test('frozen list records version, source and the full spec 7(b) set', () => {
  assert.equal(frozen.claudeVersion, '2.1.282');
  assert.ok(frozen.source.length > 20);
  for (const n of ['doctor', 'plan', 'batch', 'usage', 'checkup', 'checkpoint', 'undo', 'cost', 'stats', 'verify', 'simplify', 'security-review'])
    assert.ok(frozen.names.includes(n), `${n} missing from frozen names`);
  for (const n of ['health', 'design', 'sweep', 'spend', 'setup']) assert.ok(!frozen.names.includes(n), `${n} must stay free`);
});

test('no shipped command or skill bare name is a frozen built-in name', () => {
  assert.deepEqual(collisions(path.join(ROOT, 'plugins'), frozen.names), []);
});

test('fixture: a plugin shipping `doctor` (command) or `batch` (skill) is caught', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-builtin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'p', 'commands'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'p', 'commands', 'doctor.md'), 'x');
  fs.mkdirSync(path.join(dir, 'p', 'skills', 'batch'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'p', 'skills', 'batch', 'SKILL.md'), 'x');
  assert.deepEqual(collisions(dir, frozen.names).map(c => `${c.kind}:${c.name}`).sort(), ['command:doctor', 'skill:batch']);
});

test('extractor reads command registrations, bundled skills and same-object aliases only', () => {
  const text = 'x{type:"local",name:"alpha",d:1,aliases:["a1","a2"]}y{type:"local-jsx",name:"beta",z:{aliases:["nested"]},y:"aliases:[\\"quoted\\"]"}'
    + 'f=>Zo({name:"gamma",menuDescription:"d"})' + 'hl={aliases:["noise"]}' + 'q{type:"prompt",name:"delta"}'
    + 'g({name:"epsilon",aliases:["eps","e2"],argumentHint:""})'
    + 'v({name:"write",description:"Write a file.",inputSchema:{type:"object"}})';
  assert.deepEqual(extractNames(text), ['a1', 'a2', 'alpha', 'beta', 'delta', 'e2', 'eps', 'epsilon', 'gamma']);
});

const MACHO = '\xcf\xfa\xed\xfe';
const commands = (n) => Array.from({ length: n }, (_, i) => `x{type:"local",name:"cmd-${i}"}`).join('');
const source = (n) => 'a=>{};'.repeat(n);

test('only a compiled native program is exempt; readable source and launchers must yield names', () => {
  const outcome = (text) => Object.keys(assessProgram(text, 'claude')).join();
  // Compiled: 2.1.355 has 44 function bodies and no registrations.
  assert.equal(outcome(MACHO + 'mjslocal-jsx.jsxtsssecurity-review' + source(44)), 'skip');
  assert.equal(outcome('\x7fELF' + source(44)), 'skip');
  // Readable source whose registrations changed shape, or mostly did.
  assert.match(assessProgram(MACHO + source(1000), 'claude').fail, /extractor rot: only 0 names/);
  assert.match(assessProgram(MACHO + source(1000) + commands(49), 'claude').fail, /only 49 names/);
  // Enough names are always checked, whatever else the file holds.
  for (const head of [MACHO, MACHO + source(1000), '#!/usr/bin/env node\n']) {
    assert.equal(assessProgram(head + commands(50), 'claude').names.length, 50);
  }
  assert.match(assessProgram('#!/bin/sh\nexec /opt/claude "$@"\n', 'claude').fail, /is a launcher/);
  assert.match(assessProgram("#!/usr/bin/env node\nrequire('./cli.js')\n", 'claude').fail, /is a launcher/);
  assert.match(assessProgram('', 'claude').fail, /extractor rot/);
});

test('a desktop-app launcher is followed to the newest program; any other launcher is reported', t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-builtin-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const app = path.join(dir, 'Application Support/Claude/claude-code');
  const program = (version) => path.join(app, version, 'build/claude.app/Contents/MacOS/claude');
  fs.mkdirSync(bin);
  const launch = (folder) => fs.writeFileSync(path.join(bin, 'claude'),
    `#!/bin/sh\nbin=$(find "${folder}" -name claude | sort -V | tail -1)\nexec "$bin" "$@"\n`, { mode: 0o755 });
  const find = () => findClaudeBinary({ PATH: bin, HOME: dir });

  launch(app);
  assert.equal(find(), path.join(bin, 'claude'), 'no program installed');
  assert.match(assessBinary(find()).fail, /is a launcher/);
  for (const version of ['2.1.9', '2.1.10']) {
    fs.mkdirSync(path.dirname(program(version)), { recursive: true });
    fs.writeFileSync(program(version), Buffer.from(MACHO + commands(50), 'latin1'));
  }
  for (const folder of [app, '$HOME/Application Support/Claude/claude-code']) {
    launch(folder);
    assert.equal(find(), program('2.1.10'));
    assert.equal(assessBinary(find()).names.length, 50);
  }
  launch('/opt/elsewhere');
  assert.equal(find(), path.join(bin, 'claude'));
});

test('installed claude binary: no built-in name equals a shipped name (skips without claude or when compiled)', t => {
  const bin = findClaudeBinary();
  if (!bin) return t.skip('claude not on PATH');
  const { names, skip, fail } = assessBinary(bin);
  if (skip) return t.skip(skip);
  assert.ok(!fail, fail);
  assert.deepEqual(collisions(path.join(ROOT, 'plugins'), names), []);
});
