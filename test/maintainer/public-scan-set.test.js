'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { publicFiles } = require('../../maintainer/build-public-tree.js');

test("row-2 leak test scans the file set the builder's allowlist rule selects", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-scan-set-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'maintainer'), { recursive: true });
  fs.writeFileSync(path.join(root, 'maintainer/public-tree.allow'),
    '# public files\nLICENSE\nguides\ndocs/\n!docs/private/\n');
  const tracked = ['LICENSE', 'LICENSE-extra', 'guides/a.md', 'guides/deep/b.md', 'docs/c.md',
    'docs/private/x.md', 'other/d.md', 'maintainer/public-overlay/docs/e.md'];
  const { files, overlays } = publicFiles(root, tracked);
  assert.deepEqual(files, ['LICENSE', 'guides/a.md', 'guides/deep/b.md', 'docs/c.md']);
  assert.deepEqual(overlays, [{ source: 'maintainer/public-overlay/docs/e.md', target: 'docs/e.md' }]);
  assert.throws(() => publicFiles(root, ['maintainer/public-overlay/other/f.md']),
    /overlay target is not allowed: other\/f\.md/);
});

test('row-2 leak test source takes its set from the builder, not a private copy', () => {
  const source = fs.readFileSync(path.join(__dirname, 'leak-scan.test.js'), 'utf8');
  assert.match(source, /require\('\.\.\/\.\.\/maintainer\/build-public-tree\.js'\)/);
  assert.ok(!source.includes("startsWith('!')"));
  assert.ok(!/const matches\b/.test(source));
});
