'use strict';
// The README documents the ticket field set and status vocabulary lib-backlog
// accepts, and /land names the step that closes the originating ticket.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { validate } = require('../../plugins/rstaff/scripts/lib-backlog.js');

const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const STATUSES = ['open', 'in-progress', 'blocked', 'done', 'wontfix'];
const FIELDS = ['status', 'pri', 'route', 'deps', 'source', 'filed', 'falsifier', 'cheapest-test', 'links', 'context'];

function section() {
  const readme = read('README.md');
  const start = readme.indexOf('\n## Backlog ticket format\n');
  assert.ok(start >= 0, 'README has a "## Backlog ticket format" heading');
  const rest = readme.slice(start + 1);
  const end = rest.indexOf('\n## ', 1);
  return end < 0 ? rest : rest.slice(0, end);
}

test('the statuses the README lists are exactly the ones lib-backlog accepts', () => {
  const ticket = (status) => ({ id: 'X-1', status, pri: 'P2', route: 'build', source: 'hand', filed: '2026-01-01', context: 'c' });
  for (const s of STATUSES) assert.deepEqual(validate([ticket(s)]), [], `${s} is accepted`);
  assert.ok(validate([ticket('bogus')]).some((e) => /invalid status/.test(e)), 'an unlisted status is rejected');
});

test('the README section names every status and every ticket field', () => {
  const text = section();
  for (const token of [...STATUSES, ...FIELDS]) {
    assert.ok(text.includes(`\`${token}\``), `section names \`${token}\``);
  }
});

test('/land names the ticket close command', () => {
  assert.match(read('plugins/rstaff-engineer/commands/land.md'), /\/rstaff-backlog:ticket close <ID> --resolution/);
});
