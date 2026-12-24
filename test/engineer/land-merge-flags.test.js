'use strict';

// The land command asks one merge question, then runs one `gh pr merge`. The
// operator's yes covers only the flags that question names, so the question and
// the command must both quote one value, decided from the repo before asking.
//
// land.md is prose an agent follows: a sentence added anywhere near the merge
// changes what runs as much as an edited line does, and a test cannot list every
// such sentence. So steps 2-3, where the flags are decided, asked about and run,
// are pinned whole against fixtures/land-steps-2-3.md. To change them on purpose,
// edit both files; the contract checks below then run on the new fixture.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const LAND = path.resolve(__dirname, '../../plugins/rstaff-engineer/commands/land.md');
const FIXTURE = path.resolve(__dirname, 'fixtures/land-steps-2-3.md');
const text = fs.readFileSync(LAND, 'utf8');
const pinned = fs.readFileSync(FIXTURE, 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');

test('steps 2-3 of land.md match the pinned fixture exactly', () => {
  const start = text.indexOf('### 2. Pre-merge gate');
  const end = text.indexOf('\n### 4.', start);
  assert.ok(start !== -1 && end !== -1, 'land.md has no step 2 heading followed by a step 4 heading');
  assert.equal(text.slice(start, end + 1), pinned, 'steps 2-3 changed: edit fixtures/land-steps-2-3.md too, only on purpose');
});

test('the pinned merge question and merge command quote one <merge flags>', () => {
  const question = pinned.match(/`Merge <owner\/repo>#<n> with ([^`]+)\?`/);
  const command = pinned.match(/^`gh pr merge <n> ([^`]+)`, with the same `<merge flags>` the question named\.$/m);
  assert.ok(question, 'no merge question template');
  assert.ok(command, 'no step 3 merge command line');
  assert.equal(question[1], '<merge flags>');
  assert.equal(command[1], '<merge flags>');
  assert.equal(pinned.match(/gh pr merge <n>/g).length, 1, 'more than one merge command template');
});

test('the pinned <merge flags> come from the repo default, and land refuses without one', () => {
  const body = flat(pinned);
  assert.ok(body.includes('Run `gh repo view --json viewerDefaultMergeMethod`.'));
  assert.ok(body.includes('Map it to one flag: `MERGE` → `--merge`, `SQUASH` → `--squash`, `REBASE` → `--rebase`.'));
  assert.ok(body.includes('Then add `--delete-branch`. The result is `<merge flags>`'));
  assert.ok(body.includes('On any other output, refuse and stop: print `/rstaff-engineer:land: refusing to merge <owner/repo>#<n>.` and then `No default merge method reported (<output>) — merge by hand.`'));
});

test('the pinned readiness example asks with the flags its labelled default maps to', () => {
  const example = pinned.match(/on a repo whose default\n {2}merge method is `([A-Z]+)`:[\s\S]*?\n {2}Merge acme\/shop#57 with ([^\n]*)\?\n/);
  assert.ok(example, 'no readiness example labelled with a default merge method');
  const mapping = { MERGE: '--merge', SQUASH: '--squash', REBASE: '--rebase' };
  assert.equal(example[2], `${mapping[example[1]]} --delete-branch`);
});

test('outside steps 2-3, land.md names no merge flag and no merge command', () => {
  const rest = text.replace(pinned, '');
  assert.notEqual(rest, text, 'steps 2-3 are not in land.md');
  assert.deepEqual(rest.match(/--(?:merge|squash|rebase|admin|auto|delete-branch)\b|gh\s+pr\s+merge|\/merge\b/g), null);
});
