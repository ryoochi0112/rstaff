// /rstaff:prep writes one marked section into a project's instruction file. The script is the
// part that must never touch the person's own text, so it is pinned here.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const CORE = process.env.RSTAFF_CORE_ROOT || path.resolve(__dirname, '../../plugins/rstaff');
const SCRIPT = path.join(CORE, 'scripts/prep.js');
const START = '<!-- rstaff:prep start v1 -->';
const END = '<!-- rstaff:prep end -->';
const BODY = '## How we work\n- Work lives in Linear, team ROY.\n';

function project(t, files = {}, { git = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-prep-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (git) spawnSync('git', ['init', '-q', dir]);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const run = (args, input, cwd = dir, home = path.join(dir, 'no-home')) => spawnSync(process.execPath, [SCRIPT, ...args],
    { cwd, input, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
  const show = (cwd) => { const r = run(['show'], '', cwd); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  const write = (body = BODY, expect = show().hash) => run(['write', '--expect', expect], body);
  const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
  return { dir, run, show, write, read };
}

test('the section goes into the file the project really uses', (t) => {
  const at = (files) => { const p = project(t, files); const { file, creates } = p.show(); return [file, creates]; };
  assert.deepEqual(at({ 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': '# Mine\n' }), ['AGENTS.md', []]);
  assert.deepEqual(at({ 'CLAUDE.md': '# Long rules\n' }), ['CLAUDE.md', []]);
  // A CLAUDE.md with rules of its own keeps them together, also when it imports AGENTS.md.
  assert.deepEqual(at({ 'CLAUDE.md': ['# Rules', '@AGENTS.md', ''].join('\n'), 'AGENTS.md': 'x\n' }), ['CLAUDE.md', []]);
  assert.deepEqual(at({ '.claude/CLAUDE.md': '# Rules\n' }), ['.claude/CLAUDE.md', []]);
  // Claude Code reads CLAUDE.md, other tools read AGENTS.md: one holds the text, one points to it.
  assert.deepEqual(at({ 'AGENTS.md': '# Mine\n' }), ['AGENTS.md', ['CLAUDE.md']]);
  assert.deepEqual(at({ 'CLAUDE.md': '@./AGENTS.md\n', 'AGENTS.md': 'x\n' }), ['AGENTS.md', []]);
  assert.deepEqual(at({}), ['AGENTS.md', ['AGENTS.md', 'CLAUDE.md']]);
  // A pointer to a file that is not there is not a layout to follow.
  assert.deepEqual(at({ 'CLAUDE.md': '@AGENTS.md\n' }), ['AGENTS.md', ['AGENTS.md']]);
});

test('a section that is already there keeps its file, and is never written twice', (t) => {
  const section = [START, 'old', END, ''].join('\n');
  // CLAUDE.md pointed to AGENTS.md when the section was written, and has rules of its own now.
  const moved = project(t, { 'CLAUDE.md': ['# Rules', '@AGENTS.md', ''].join('\n'), 'AGENTS.md': section });
  assert.equal(moved.show().file, 'AGENTS.md');
  assert.equal(moved.write().status, 0);
  assert.doesNotMatch(moved.read('CLAUDE.md'), /rstaff:prep/);
  for (const [files, message] of [
    [{ 'CLAUDE.md': '# Rules\n', 'AGENTS.md': section }, /AGENTS\.md.*CLAUDE\.md does not import/],
    [{ 'CLAUDE.md': ['@AGENTS.md', section].join('\n'), 'AGENTS.md': section }, /more than one file: CLAUDE\.md, AGENTS\.md/],
  ]) {
    const r = project(t, files).run(['show'], '');
    assert.equal(r.status, 1);
    assert.match(r.stderr, message);
  }
});

test('from a subfolder it finds the project, and outside git it uses the folder itself', (t) => {
  const p = project(t, { 'AGENTS.md': 'x\n', 'CLAUDE.md': '@AGENTS.md\n', 'a/b/c.txt': '' });
  assert.equal(p.show(path.join(p.dir, 'a/b')).project, p.dir);
  const plain = project(t, {}, { git: false });
  assert.equal(plain.show().project, plain.dir);
});

test('writing adds the section after the text that was there, and a second run replaces only the section', (t) => {
  const mine = '# My rules\n\n- Never push.\n';
  const p = project(t, { 'CLAUDE.md': mine });
  assert.equal(p.show().section, null);
  assert.equal(p.write().status, 0);
  assert.equal(p.read('CLAUDE.md'), `${mine}\n${START}\n${BODY}${END}\n`);
  assert.equal(p.show().section, BODY);

  const after = '\n## Added later by hand\n';
  fs.appendFileSync(path.join(p.dir, 'CLAUDE.md'), after);
  assert.equal(p.write('## How we work\n- Changed.\n').status, 0);
  assert.equal(p.read('CLAUDE.md'), `${mine}\n${START}\n## How we work\n- Changed.\n${END}\n${after}`);
  const once = p.read('CLAUDE.md');
  assert.equal(p.write('## How we work\n- Changed.\n').status, 0);
  assert.equal(p.read('CLAUDE.md'), once, 'the same section again changes nothing');
});

test('an older section version is replaced, not added to', (t) => {
  const p = project(t, { 'CLAUDE.md': `a\n${START.replace('v1', 'v0')}\nold\n${END}\nb\n` });
  assert.equal(p.show().section, 'old\n');
  assert.equal(p.write().status, 0);
  assert.equal(p.read('CLAUDE.md'), `a\n${START}\n${BODY}${END}\nb\n`);
});

test('files it creates point to each other', (t) => {
  const p = project(t);
  assert.equal(p.write().status, 0);
  assert.equal(p.read('CLAUDE.md'), '@AGENTS.md\n');
  assert.equal(p.read('AGENTS.md'), `${START}\n${BODY}${END}\n`);
  assert.deepEqual(p.show().creates, []);
});

test('the bytes around the section survive: no final newline, Windows line ends, a BOM, a link, the mode', (t) => {
  const open = project(t, { 'CLAUDE.md': 'no newline' });
  open.write();
  assert.ok(open.read('CLAUDE.md').startsWith(`no newline\n\n${START}\n`));

  const win = project(t, { 'CLAUDE.md': '\uFEFF# A\r\n\r\n- b\r\n' });
  win.write();
  assert.equal(win.read('CLAUDE.md'), `\uFEFF# A\r\n\r\n- b\r\n\r\n${START}\r\n${BODY.replace(/\n/g, '\r\n')}${END}\r\n`);

  const link = project(t, { 'docs/rules.md': '# R\n' });
  fs.symlinkSync('docs/rules.md', path.join(link.dir, 'CLAUDE.md'));
  fs.chmodSync(path.join(link.dir, 'docs/rules.md'), 0o600);
  assert.equal(link.write().status, 0);
  assert.ok(fs.lstatSync(path.join(link.dir, 'CLAUDE.md')).isSymbolicLink());
  assert.ok(link.read('docs/rules.md').includes(START));
  assert.equal(fs.statSync(path.join(link.dir, 'docs/rules.md')).mode & 0o777, 0o600);
});

test('it refuses rather than guess, and a refusal changes nothing', (t) => {
  const refused = (p, r, reason, file = 'CLAUDE.md') => {
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, reason);
  };
  const changed = project(t, { 'CLAUDE.md': 'one\n' });
  const { hash } = changed.show();
  fs.writeFileSync(path.join(changed.dir, 'CLAUDE.md'), 'two\n');
  refused(changed, changed.write(BODY, hash), /changed since/);
  assert.equal(changed.read('CLAUDE.md'), 'two\n');

  for (const broken of [`${START}\nx\n`, `x\n${END}\n`, `${END}\n${START}\n`, `${START}\n${END}\n${START}\n${END}\n`]) {
    const p = project(t, { 'CLAUDE.md': broken });
    refused(p, p.run(['show'], ''), /markers/);
    refused(p, p.run(['write', '--expect', 'x'], BODY), /markers/);
    assert.equal(p.read('CLAUDE.md'), broken);
  }
  const p = project(t, { 'CLAUDE.md': 'x\n' });
  refused(p, p.write('  \n'), /empty/);
  refused(p, p.write(`a\n${END}\n`), /marker/);
  refused(p, p.write(`${'- line\n'.repeat(26)}`), /25 lines/);
  refused(p, p.run(['write'], BODY), /--expect/);
  assert.equal(p.read('CLAUDE.md'), 'x\n');
  const dangling = project(t);
  fs.symlinkSync('gone.md', path.join(dangling.dir, 'CLAUDE.md'));
  refused(dangling, dangling.run(['show'], ''), /CLAUDE\.md is a link to a missing file/);
  const folder = project(t, { 'AGENTS.md/x': '' });
  refused(folder, folder.run(['show'], ''), /cannot read AGENTS\.md/);
  const home = project(t, {}, { git: false });
  refused(home, home.run(['show'], '', home.dir, home.dir), /home folder/);
});

const bytes = (p, name = 'CLAUDE.md') => fs.readFileSync(path.join(p.dir, name));

test('a file that is not UTF-8 is refused, byte for byte as it was', (t) => {
  for (const hex of ['23205265676c6573e9730a', '82a0820a', 'fffe230020000a00']) {
    const p = project(t, { 'CLAUDE.md': Buffer.from(hex, 'hex') });
    for (const r of [p.run(['show'], ''), p.run(['write', '--expect', 'x'], BODY)]) {
      assert.equal(r.status, 1);
      assert.match(r.stderr, /CLAUDE\.md is not UTF-8/);
    }
    assert.equal(bytes(p).toString('hex'), hex);
  }
});

test('a write that fails loses nothing and leaves nothing behind', (t) => {
  const text = '# Rules\n' + '- a rule that matters\n'.repeat(2000);
  const p = project(t, { 'CLAUDE.md': text });
  const { hash } = p.show();
  const small = spawnSync('/bin/sh', ['-c', 'ulimit -f 8; exec "$@"', 'sh', process.execPath, SCRIPT, 'write', '--expect', hash],
    { cwd: p.dir, input: BODY, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: path.join(p.dir, 'no-home') } });
  assert.notEqual(small.status, 0);
  assert.match(small.stderr, /^prep: cannot write CLAUDE\.md: EFBIG/);
  assert.equal(p.read('CLAUDE.md'), text);
  assert.deepEqual(fs.readdirSync(p.dir).sort(), ['.git', 'CLAUDE.md']);

  fs.chmodSync(path.join(p.dir, 'CLAUDE.md'), 0o444);
  const readOnly = p.write();
  assert.equal(readOnly.status, 1);
  assert.match(readOnly.stderr, /^prep: cannot write CLAUDE\.md: EACCES/);
  assert.equal(p.read('CLAUDE.md'), text);
});

test('markers that the person only quotes are text, not a section', (t) => {
  const quoted = ['# Rules', '', 'The `' + START + '` line starts it.', '', '```html', START, 'my example', END, '```', '', '    ' + START, ''].join('\n');
  const p = project(t, { 'CLAUDE.md': quoted });
  assert.equal(p.show().section, null);
  assert.equal(p.write().status, 0);
  assert.equal(p.read('CLAUDE.md'), `${quoted}\n${START}\n${BODY}${END}\n`);
  assert.equal(p.write('## Second').status, 0);
  assert.equal(p.read('CLAUDE.md'), `${quoted}\n${START}\n## Second\n${END}\n`);
});

test('a code block on a list line never hides the section or a quotation', (t) => {
  const fence = '```';
  for (const mine of [
    ['1. ' + fence + 'bash', '   make', '   ' + fence, ''],
    ['- ' + fence, '  make', '  ' + fence, '', fence, 'x', fence, ''],
    ['- ~~~', '  make', '  ~~~', '', 'text', ''],
    ['> ' + fence, '> x', '', 'text', ''],
    ['1. ' + fence + 'html', '   ' + START, '   mine', '   ' + END, '   ' + fence, ''],
    [fence, 'never closed', ''],
  ].map((lines) => lines.join('\n'))) {
    const p = project(t, { 'CLAUDE.md': mine });
    assert.equal(p.write().status, 0, mine);
    assert.equal(p.show().section, BODY, mine);
    fs.appendFileSync(path.join(p.dir, 'CLAUDE.md'), mine);
    assert.equal(p.write('## Second').status, 0, mine);
    assert.equal(p.read('CLAUDE.md'), `${mine}\n${START}\n## Second\n${END}\n${mine}`);
  }
});

test('a fence directly above the markers: an example is left alone, and a doubtful one is refused', (t) => {
  const pair = [START, 'x', END].join('\n');
  for (const example of ['```html\n' + pair + '\n```\n', '~~~ md\n' + pair + '\n~~~\n', '# A\n```\n' + pair + '\n```\n']) {
    const p = project(t, { 'CLAUDE.md': example });
    assert.equal(p.show().section, null, example);
    assert.equal(p.write().status, 0);
    assert.equal(p.write('## Second').status, 0);
    assert.equal(p.read('CLAUDE.md'), `${example}\n${START}\n## Second\n${END}\n`);
  }
  // The fence may close an earlier block, and then this is the section: adding another would double it.
  for (const doubtful of ['```\na\n```\n' + pair + '\n', '1. a\n   ```sh\n   b\n   ```\n' + pair + '\n', '- a\n  ```sh\n' + pair + '\n']) {
    const p = project(t, { 'CLAUDE.md': doubtful });
    const r = p.run(['show'], '');
    assert.equal(r.status, 1, doubtful);
    assert.match(r.stderr, /cannot tell.*empty line above/);
    assert.equal(p.read('CLAUDE.md'), doubtful);
  }
  // Not a fence: inline code on a line of its own.
  const inline = project(t, { 'CLAUDE.md': '```a```\n' + pair + '\n' });
  assert.equal(inline.show().section, 'x\n');
});

test('an update keeps the bytes that touch the section: a byte-order mark before it, spaces after it', (t) => {
  for (const [before, after] of [['\uFEFF', '\n'], ['\uFEFF', '\r\n'], ['# A\n\uFEFF', '\n'], ['', ' \t\nmine'], ['', '']]) {
    const p = project(t, { 'CLAUDE.md': before + START + '\nold\n' + END + after });
    assert.equal(p.write('new').status, 0);
    const eol = after.startsWith('\r') ? '\r\n' : '\n';
    assert.equal(p.read('CLAUDE.md'), before + [START, 'new', END].join(eol) + after);
  }
});

test('one file under two names is one file, on every run', (t) => {
  for (const [link, to, files, name] of [['CLAUDE.md', 'AGENTS.md', { 'AGENTS.md': '# A\n' }, 'CLAUDE.md'],
    ['AGENTS.md', 'CLAUDE.md', { 'CLAUDE.md': '# A\n' }, 'CLAUDE.md'], ['.claude/CLAUDE.md', '../CLAUDE.md', { 'CLAUDE.md': '# A\n', '.claude/x': '' }, 'CLAUDE.md']]) {
    const p = project(t, files);
    fs.symlinkSync(to, path.join(p.dir, link));
    assert.equal(p.write().status, 0, link);
    assert.equal(p.show().file, name, link);
    assert.equal(p.write('## Second').status, 0, link);
    assert.equal(p.read('CLAUDE.md'), `# A\n\n${START}\n## Second\n${END}\n`, link);
    assert.ok(fs.lstatSync(path.join(p.dir, link)).isSymbolicLink(), link);
  }
  const hard = project(t, { 'AGENTS.md': '# A\n' });
  fs.linkSync(path.join(hard.dir, 'AGENTS.md'), path.join(hard.dir, 'CLAUDE.md'));
  const r = hard.write();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /hard link/);
  assert.equal(hard.read('AGENTS.md'), '# A\n');
});

test('show says when the file really lives outside the project, where others may read it too', (t) => {
  const shared = project(t, { 'rules.md': '# Shared\n' });
  const p = project(t);
  fs.symlinkSync(path.join(shared.dir, 'rules.md'), path.join(p.dir, 'CLAUDE.md'));
  assert.equal(p.show().outside, path.join(shared.dir, 'rules.md'));
  assert.equal(project(t, { 'CLAUDE.md': 'x\n' }).show().outside, null);
});

test('a folder name that ends in a space is still found', (t) => {
  const p = project(t, { 'x/keep': '' }, { git: false });
  const dir = path.join(p.dir, 'trail ');
  fs.mkdirSync(dir);
  spawnSync('git', ['init', '-q', dir]);
  assert.equal(p.show(dir).project, dir);
});

test('every section template fits the limit the script enforces', () => {
  const blocks = [...fs.readFileSync(path.join(CORE, 'commands/prep.md'), 'utf8').split('## Template\n')[1].matchAll(/```markdown\n([\s\S]*?)```/g)];
  assert.equal(blocks.length, 3);
  for (const [, body] of blocks) assert.ok(body.trim().split('\n').length <= 15, body.slice(0, 80));
});

// /rstaff:health offers an update only when the version goes up, so a changed template with
// the same version would never reach the projects that are already set up.
test('a changed template gets a new section version', () => {
  const TEMPLATES = { 1: '7fea8e1139467d8a' };
  const template = fs.readFileSync(path.join(CORE, 'commands/prep.md'), 'utf8').split('## Template\n')[1];
  const version = Number(/start v(\d+)/.exec(require(SCRIPT).START)[1]);
  assert.equal(crypto.createHash('sha256').update(template).digest('hex').slice(0, 16), TEMPLATES[version],
    'released already? Raise VERSION in scripts/prep.js and add the new hash here');
});
