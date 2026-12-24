'use strict';

// /land's CI refusal line is a template filled from one `gh pr checks --json` row.
// Each <placeholder> names a field of that row; an all-caps placeholder prints the
// field in capitals. Rendering the template from the row gh returns for a failing
// check must give the golden refusal sample's line, word for word.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const LAND = path.resolve(__dirname, '../../plugins/rstaff-engineer/commands/land.md');
const text = fs.readFileSync(LAND, 'utf8');

const TEMPLATE = /`(Required check "<name>" is <[A-Za-z]+> — <link>)`/;

function render(template, row) {
  return template.replace(/<([A-Za-z]+)>/g, (whole, key) => {
    const value = row[key.toLowerCase()];
    assert.equal(typeof value, 'string', `${whole} names no field of the gh row`);
    return key === key.toUpperCase() ? value.toUpperCase() : value;
  });
}

function goldenLine() {
  const block = text.match(/Golden refusal sample[^\n]*\n\s*```text\n([\s\S]*?)\n\s*```/);
  assert.ok(block, 'land.md has a golden refusal sample block');
  const line = block[1].split('\n').map(l => l.trim()).find(l => l.startsWith('Required check '));
  assert.ok(line, 'the golden sample has a Required check line');
  return line;
}

test('the CI refusal template rendered from a failing gh row matches the golden sample', () => {
  const template = text.match(TEMPLATE);
  assert.ok(template, 'land.md has the Required check template line');
  const golden = goldenLine();
  const [, name, link] = golden.match(/^Required check "(.+)" is \S+ — (\S+)$/);
  // What `gh pr checks --required --json name,state,bucket,link` returns for a failed job.
  const row = { name, state: 'FAILURE', bucket: 'fail', link };
  assert.equal(render(template[1], row), golden);
});
