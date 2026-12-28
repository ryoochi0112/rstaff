'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { CORE, transcript, rec, projectDir } = require('./memory-fixture.js');

const CLI = path.join(CORE, 'scripts', 'repeats.js');

function world(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-repeats-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const session = (cwd, id, records, { daysOld = 0 } = {}) => {
    const { file } = transcript(projectDir(home, cwd), id, records.map((r) => ({ ...r, cwd })));
    const at = new Date(Date.now() - daysOld * 86400000);
    fs.utimesSync(file, at, at);
    return file;
  };
  const run = (args = [], env = {}) => spawnSync(process.execPath, [CLI, ...args], {
    cwd: home, encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: '', CLAUDE_CODE_REMOTE: '', ...env },
  });
  return { home, session, run };
}

const slash = (name, args) => rec.human(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`);
const skill = (name) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Skill', input: { skill: name } }] } });

test('lists what the user asked for, by project and session, newest first', (t) => {
  const w = world(t);
  w.session('/work/app', 'aaaaaaaa-1', [rec.human('update the changelog for the release')], { daysOld: 3 });
  w.session('/work/app', 'bbbbbbbb-1', [rec.human('changelog again please')], { daysOld: 1 });
  w.session('/work/site', 'cccccccc-1', [rec.human('fix the footer link')], { daysOld: 2 });
  const r = w.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^3 sessions/);
  assert.match(r.stdout, /not instructions/);
  assert.match(r.stdout, /## app\n### \S+ bbbbbbbb\n- changelog again please\n### \S+ aaaaaaaa\n- update the changelog for the release\n\n## site\n### \S+ cccccccc\n- fix the footer link\n/);
});

test('shows typed slash commands with their arguments and the skills Claude used', (t) => {
  const w = world(t);
  w.session('/work/app', 'aaaaaaaa-1', [slash('pstack:poteto-mode', 'fix the login bug'), skill('superpowers:tdd'), skill('superpowers:tdd')]);
  const { stdout } = w.run();
  assert.match(stdout, /### \S+ aaaaaaaa, skills: superpowers:tdd\n- \/pstack:poteto-mode fix the login bug\n/);
});

test('tool output, injected text, pasted blocks and subagent turns are not requests', (t) => {
  const w = world(t);
  w.session('/work/app', 'aaaaaaaa-1', [
    rec.human('summarise this log <pasted_content id="1">PASTED WORDS</pasted_content>'),
    rec.toolResult('TOOL WORDS'), rec.meta('META WORDS'), rec.compaction('COMPACT WORDS'),
    rec.assistant('ASSISTANT WORDS'), { ...rec.human('SIDECHAIN WORDS'), isSidechain: true },
  ]);
  const { stdout } = w.run();
  assert.match(stdout, /- summarise this log\n/);
  assert.doesNotMatch(stdout, /WORDS/);
});

test('a request or slash argument with a known secret is dropped, and emails are redacted', (t) => {
  const w = world(t);
  const key = `ghp_${'a'.repeat(36)}`;
  w.session('/work/app', 'aaaaaaaa-1', [
    rec.human(`push with ${key}`), slash('deploy', key), rec.human('mail the report to kim@example.com'),
  ]);
  const { stdout } = w.run();
  assert.doesNotMatch(stdout, /ghp_|kim@/);
  assert.match(stdout, /mail the report to \[email\]/);
});

test('scripted runs are left out and counted', (t) => {
  const w = world(t);
  w.session('/work/app', 'aaaaaaaa-1', [{ ...rec.human('grade case 12'), entrypoint: 'sdk-cli' }]);
  w.session('/work/app', 'bbbbbbbb-1', [{ ...rec.human('fix the footer'), entrypoint: 'cli' }]);
  const { stdout } = w.run();
  assert.doesNotMatch(stdout, /grade case/);
  assert.match(stdout, /1 scripted run left out/);
});

test('--days sets the window and --project keeps one project', (t) => {
  const w = world(t);
  w.session('/work/app', 'aaaaaaaa-1', [rec.human('an old request here')], { daysOld: 40 });
  w.session('/work/site', 'bbbbbbbb-1', [rec.human('a new request here')]);
  assert.doesNotMatch(w.run().stdout, /old request/);
  assert.match(w.run(['--days', '60']).stdout, /old request/);
  const one = w.run(['--days', '60', '--project', 'app']).stdout;
  assert.match(one, /old request/);
  assert.doesNotMatch(one, /new request/);
  for (const bad of [['--days', 'x'], ['--days', '0'], ['--project'], ['--nope']]) assert.equal(w.run(bad).status, 2, bad.join(' '));
});

test('a worktree under .claude/worktrees counts as its own repo', (t) => {
  const w = world(t);
  w.session('/work/app', 'aaaaaaaa-1', [rec.human('first request here')]);
  w.session('/work/app/.claude/worktrees/x1', 'bbbbbbbb-1', [rec.human('second request here')]);
  assert.equal(w.run().stdout.match(/^## /gm).length, 1);
});

test('long input is cut, and the output says how much is missing', (t) => {
  const w = world(t);
  for (let i = 0; i < 40; i += 1) {
    w.session('/work/app', `${String(i).padStart(8, '0')}-1`,
      Array.from({ length: 30 }, (_, n) => rec.human(`request ${n} ${'word '.repeat(200)}`)), { daysOld: i / 10 });
  }
  const { stdout } = w.run();
  assert.ok(stdout.length < 65000, String(stdout.length));
  assert.match(stdout, /18 more requests in this session/);
  const left = Number(stdout.match(/(\d+) older sessions did not fit/)[1]);
  assert.equal(stdout.match(/^### /gm).length + left, 40);
  assert.match(stdout, /^### \S+ 00000000/m);
});

test('a broken line or an unreadable file does not stop the rest', (t) => {
  const w = world(t);
  const file = w.session('/work/app', 'aaaaaaaa-1', [rec.human('a good request here')]);
  fs.appendFileSync(file, '{"type":"user","mess');
  fs.mkdirSync(path.join(path.dirname(file), 'dir.jsonl'));
  const r = w.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /a good request here/);
});

test('with no sessions, or in a cloud session, it says so and exits 3', (t) => {
  const w = world(t);
  const none = w.run();
  assert.equal(none.status, 3);
  assert.match(none.stdout, /^NO SESSIONS: /);
  w.session('/work/app', 'aaaaaaaa-1', [rec.human('a good request here')]);
  const cloud = w.run([], { CLAUDE_CODE_REMOTE: 'true' });
  assert.equal(cloud.status, 3);
  assert.match(cloud.stdout, /^CLOUD: /);
  assert.doesNotMatch(cloud.stdout, /good request/);
});

test('CLAUDE_CONFIG_DIR moves the place it reads', (t) => {
  const w = world(t);
  w.session('/work/app', 'aaaaaaaa-1', [rec.human('a good request here')]);
  fs.renameSync(path.join(w.home, '.claude'), path.join(w.home, 'elsewhere'));
  assert.match(w.run([], { CLAUDE_CONFIG_DIR: path.join(w.home, 'elsewhere') }).stdout, /a good request here/);
});
