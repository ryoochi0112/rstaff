'use strict';
// A memory write is a whole-file journal entry in the steward's line format, so
// the backlog's own `lib-journal.js undo <id>` restores it too.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const M = require(path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'lib-memory.js'));
const JOURNAL_CLI = path.join(ROOT, 'plugins', 'rstaff-backlog', 'scripts', 'lib-journal.js');

test('lib-journal undo restores a memory write, including one that created the store file', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-memory-journal-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{"rstaff":"control-repo"}\n');
  fs.mkdirSync(M.storeDir(home), { recursive: true });
  const entry = (id, statement) => ({ id, kind: 'preference', statement, scope: 'global', source: 'repo-x', cite: ['abcd0000:1'], confirmed: '2026-11-26' });
  const first = M.serialize([entry('m-0001', 'Lead every answer with the conclusion.')]);
  const second = M.serialize([entry('m-0001', 'Lead every answer with the conclusion.'), entry('m-0002', 'Ask one question per message.')]);
  const created = M.writeStore(home, 'memory backfill', null, first, { added: ['m-0001'] });
  const grown = M.writeStore(home, 'memory reflect', first, second, { added: ['m-0002'] });
  const undo = (id) => spawnSync(process.execPath, [JOURNAL_CLI, 'undo', id], {
    cwd: home, encoding: 'utf8', env: { ...process.env, RSTAFF_HOME: home },
  });
  let r = undo(grown.id);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(M.storeFile(home), 'utf8'), first);
  r = undo(created.id);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(M.storeFile(home)), false);
});
