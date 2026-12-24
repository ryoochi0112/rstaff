'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../../plugins/rstaff-delegation/scripts/delegate.js');

const ROOT = path.join(__dirname, '../..');
const STOP = /gemini unavailable/i;
const COMMANDS = ['write.md', 'doc.md'].map((f) => path.join('plugins', 'rstaff-delegation', 'commands', f));

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

test('/write and /doc name neither the Gemini model id nor the stop string', () => {
  for (const file of COMMANDS) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.ok(!text.includes(D.GEMINI_DEFAULT_MODEL), `${file} names ${D.GEMINI_DEFAULT_MODEL}; read the envelope's model field`);
    assert.doesNotMatch(text, STOP, `${file} spells the stop string; print the delegate's stderrTail line`);
  }
});

test('delegate.js is the only file under plugins/ that spells the gemini stop string', () => {
  const hits = files(path.join(ROOT, 'plugins'))
    .filter((f) => STOP.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(ROOT, f));
  assert.deepEqual(hits, [path.join('plugins', 'rstaff-delegation', 'scripts', 'delegate.js')]);
});
