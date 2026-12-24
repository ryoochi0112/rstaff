'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const CORE = process.env.RSTAFF_CORE_ROOT || path.resolve(__dirname, '../../plugins/rstaff');
const { expandVerify, shellquote } = require(path.join(CORE, 'scripts/nbgate-expand.js'));

test('expandVerify: rstaff:nbgate expands to a runnable node command on the shipped nbgate.js', () => {
  const script = path.join(path.resolve(CORE), 'scripts', 'nbgate.js');
  assert.equal(expandVerify('rstaff:nbgate'), `node '${script}'`);
  assert.ok(fs.existsSync(script));
});

test('expandVerify: only an exact whole value expands', () => {
  for (const cmd of ['make verify', 'rstaff:nbgate --strict', ' rstaff:nbgate', 'rstaff:other', 'toString', '']) {
    assert.equal(expandVerify(cmd), cmd);
  }
});

test('shellquote: a single quote is escaped so the path stays one shell word', () => {
  assert.equal(shellquote("a'b c"), "'a'\\''b c'");
});
