'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const RELEASE = path.join(ROOT, 'maintainer', 'release.js');
const R = require(RELEASE);
const I = require(path.join(ROOT, 'maintainer', 'lib-install.js'));

// Ticket ids are built at runtime: the repo's own leak scan reads this file.
const ticket = (prefix, number) => [prefix, number].join('-');
const companyEmail = ['someone', 'corp.test'].join('@');

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const plugin = (name, status = 'PASS', action = null, note = `${name} note`) => ({ name, status, action, note, installedVersion: '1.2.3' });
const state = (overrides = {}) => ({
  fetched: true,
  primary: true,
  branch: 'main',
  dirtyPlugins: [],
  ahead: 0,
  behind: 0,
  install: { version: '1.2.3', plugins: [plugin('rstaff'), plugin('rstaff-pm')] },
  openReleasePr: null,
  ...overrides,
});
const withPlugins = (...plugins) => ({ install: { version: '1.2.3', plugins } });
const PR = 'https://github.com/o/r/pull/9';

test('planRelease: a linked worktree is refused before anything else', () => {
  const plan = R.planRelease(state({ primary: false, branch: 'feat', ...withPlugins(plugin('rstaff', 'FAIL', 'update')) }));
  assert.equal(plan.step, 'refuse');
  assert.match(plan.reason, /primary checkout/);
});

test('planRelease: a branch other than main is refused', () => {
  const plan = R.planRelease(state({ branch: 'feat', ...withPlugins(plugin('rstaff', 'FAIL', 'update')) }));
  assert.equal(plan.step, 'refuse');
  assert.match(plan.reason, /feat/);
});

test('planRelease: uncommitted plugin changes are refused and named', () => {
  const plan = R.planRelease(state({ dirtyPlugins: ['plugins/rstaff/hooks/lib.js', 'rstaff.json'], ...withPlugins(plugin('rstaff', 'FAIL', 'update')) }));
  assert.equal(plan.step, 'refuse');
  assert.match(plan.reason, /plugins\/rstaff\/hooks\/lib\.js, rstaff\.json/);
});

test('planRelease: a main ahead of origin/main is refused with the count, diverged or not', () => {
  for (const behind of [0, 2]) {
    const plan = R.planRelease(state({ ahead: 3, behind, ...withPlugins(plugin('rstaff', 'WARN', 'bump')) }));
    assert.equal(plan.step, 'refuse');
    assert.match(plan.reason, /3 commit\(s\) ahead of origin\/main: push them through a PR first/);
  }
});

test('planRelease: a main behind origin/main fast-forwards before any install or bump, but not before a refusal', () => {
  const behind = { behind: 2, fetched: false, openReleasePr: undefined };
  for (const plugins of [withPlugins(plugin('rstaff', 'FAIL', 'update')), withPlugins(plugin('rstaff', 'WARN', 'bump')), {}]) {
    const plan = R.planRelease(state({ ...behind, ...plugins }));
    assert.equal(plan.step, 'sync');
    assert.match(plan.reason, /2 commit\(s\) behind origin\/main/);
  }
  assert.equal(R.planRelease(state({ ...behind, dirtyPlugins: ['rstaff.json'] })).step, 'refuse');
  assert.equal(R.planRelease(state({ ...behind, branch: 'feat' })).step, 'refuse');
});

test('planRelease: an installed copy behind the repo version installs, even with a release PR open or origin unreachable', () => {
  for (const extra of [{ openReleasePr: PR }, { fetched: false, openReleasePr: undefined }]) {
    const plan = R.planRelease(state({ ...extra, ...withPlugins(plugin('rstaff'), plugin('rstaff-pm', 'FAIL', 'update'), plugin('rstaff-ai', 'WARN', 'bump')) }));
    assert.equal(plan.step, 'install');
    assert.match(plan.reason, /rstaff-pm/);
  }
});

test('planRelease: a due bump reads the open PRs first, and only then', () => {
  assert.equal(R.planRelease(state({ openReleasePr: undefined, ...withPlugins(plugin('rstaff', 'WARN', 'bump')) })).step, 'read-prs');
  assert.equal(R.planRelease(state({ openReleasePr: undefined })).step, 'live');
});

test('planRelease: a due bump with origin unreachable is refused', () => {
  const plan = R.planRelease(state({ fetched: false, openReleasePr: undefined, ...withPlugins(plugin('rstaff', 'WARN', 'bump')) }));
  assert.equal(plan.step, 'refuse');
  assert.match(plan.reason, /cannot reach origin/);
});

test('planRelease: an open release PR waits, even when a bump is due', () => {
  const plan = R.planRelease(state({ openReleasePr: PR, ...withPlugins(plugin('rstaff', 'WARN', 'bump')) }));
  assert.equal(plan.step, 'wait');
  assert.equal(plan.url, PR);
  assert.ok(plan.reason.includes(PR));
  assert.match(plan.reason, /make release again/);
});

test('planRelease: moved content at the installed version bumps', () => {
  const plan = R.planRelease(state(withPlugins(plugin('rstaff'), plugin('rstaff-engineer', 'WARN', 'bump'))));
  assert.equal(plan.step, 'bump');
  assert.match(plan.reason, /rstaff-engineer/);
});

test('planRelease: a verdict that could not compare is refused with its note', () => {
  const plan = R.planRelease(state(withPlugins(plugin('rstaff'), plugin('rstaff-ds', 'WARN', null, 'could not compare'))));
  assert.equal(plan.step, 'refuse');
  assert.match(plan.reason, /rstaff-ds: could not compare/);
});

test('planRelease: nothing installed says so instead of live', () => {
  const absent = name => ({ ...plugin(name), installedVersion: null });
  for (const fetched of [true, false]) {
    const plan = R.planRelease(state({ fetched, openReleasePr: undefined, ...withPlugins(absent('rstaff'), absent('rstaff-pm')) }));
    assert.equal(plan.step, 'none');
    assert.match(plan.reason, /^nothing installed: run make release after installing, or install\/install-apply\.sh --install$/);
  }
});

test('planRelease: everything current is live at the installed version, online or not', () => {
  for (const extra of [{}, { fetched: false, openReleasePr: undefined }, { openReleasePr: PR }]) {
    const plan = R.planRelease(state(extra));
    assert.equal(plan.step, 'live');
    assert.equal(plan.version, '1.2.3');
  }
});

test('nextVersion: patch +1 by default, a greater X.Y.Z override wins', () => {
  assert.equal(R.nextVersion('3.4.5'), '3.4.6');
  assert.equal(R.nextVersion('3.4.5', ''), '3.4.6');
  assert.equal(R.nextVersion('3.4.9'), '3.4.10');
  assert.equal(R.nextVersion('3.4.5', '3.5.0'), '3.5.0');
  assert.equal(R.nextVersion('3.4.5', '4.0.0'), '4.0.0');
  assert.equal(R.nextVersion('3.4.5', '3.4.10'), '3.4.10');
});

test('nextVersion: an override that is not greater, or not strict X.Y.Z, throws', () => {
  for (const low of ['3.4.5', '3.4.4', '2.9.9']) assert.throws(() => R.nextVersion('3.4.5', low), /greater/);
  for (const bad of ['1.0', 'v4.0.0', '4.0.0-rc1', 'x', '04.0.0', '4.00.0', '4.0.01']) assert.throws(() => R.nextVersion('3.4.5', bad), /X\.Y\.Z/);
});

test('bumpVersionFiles: every real version location moves to the next version, formatting kept', t => {
  const dir = tmpDir(t, 'rstaff-release-bump-');
  // rstaff.json is operator state and absent from the public tree.
  const files = I.VERSION_LOCATIONS.json.filter(file => fs.existsSync(path.join(ROOT, file)));
  for (const file of [...files, I.VERSION_LOCATIONS.heading.file]) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
  }
  const from = I.readSourceVersion(ROOT);
  const to = R.nextVersion(from);
  R.bumpVersionFiles(dir, from, to, files);
  for (const file of files) {
    const before = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const after = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.equal(after, before.replaceAll(`"version": "${from}"`, `"version": "${to}"`), file);
    assert.ok(!after.includes(`"version": "${from}"`), file);
    assert.ok(after.includes(`"version": "${to}"`), file);
  }
  const heading = fs.readFileSync(path.join(dir, I.VERSION_LOCATIONS.heading.file), 'utf8');
  assert.ok(heading.includes(`## Status (v${to})`));
  assert.ok(!heading.includes(`## Status (v${from})`));
});

test('bumpVersionFiles: a file or heading without the old version throws', t => {
  const dir = tmpDir(t, 'rstaff-release-miss-');
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'a.json'), '{ "version": "1.2.3" }\n');
  fs.writeFileSync(path.join(dir, 'b.json'), '{ "name": "b" }\n');
  fs.writeFileSync(path.join(dir, I.VERSION_LOCATIONS.heading.file), '## Status (v1.2.3)\n');
  assert.throws(() => R.bumpVersionFiles(dir, '1.2.3', '1.2.4', ['a.json', 'b.json']), /b\.json/);

  fs.writeFileSync(path.join(dir, 'c.json'), '{ "version": "1.2.3", "nested": { "version": "1.0.0" } }\n');
  assert.throws(() => R.bumpVersionFiles(dir, '1.2.3', '1.2.4', ['c.json']), /c\.json/);

  fs.writeFileSync(path.join(dir, 'a.json'), '{ "version": "1.2.3" }\n');
  fs.writeFileSync(path.join(dir, I.VERSION_LOCATIONS.heading.file), '## Status (v1.0.0)\n');
  assert.throws(() => R.bumpVersionFiles(dir, '1.2.3', '1.2.4', ['a.json']), /Status/);
});

test('parseMerges: sha and PR number from the header, title from the first body line', () => {
  const log = 'aaa\x00Merge pull request #12 from o/feat\x00\nfeat(x): add y\n\nmore\n\x1e\n'
    + 'bbb\x00Merge branch main into feat\x00\x1e\n'
    + 'ccc\x00Merge pull request #13 from o/chore/release-1.2.4\x00chore(release): bump all plugins to 1.2.4\n\x1e';
  assert.deepEqual(R.parseMerges(log), [
    { sha: 'aaa', number: 12, title: 'feat(x): add y' },
    { sha: 'ccc', number: 13, title: 'chore(release): bump all plugins to 1.2.4' },
  ]);
});

test('changelogSection: one line per merged PR, release PRs skipped, inserted above the newest entry', () => {
  const { section, leftOut } = R.changelogSection('1.2.4', '2026-12-05', [
    { number: 12, title: 'feat(x): add y' },
    { number: 13, title: 'chore(release): bump all plugins to 1.2.3' },
    { number: 14, title: 'fix(z): keep w' },
  ]);
  assert.equal(section, '## [1.2.4] - 2026-12-05\n\n### Changed\n- feat(x): add y (#12)\n- fix(z): keep w (#14)\n\n');
  assert.deepEqual(leftOut, []);
  const changelog = '# Changelog\n\nIntro.\n\n## [1.2.3] - 2026-12-01\n\n### Fixed\n- old\n\n## [1.2.2] - 2026-11-01\n';
  assert.equal(R.insertSection(changelog, section),
    `# Changelog\n\nIntro.\n\n${section}## [1.2.3] - 2026-12-01\n\n### Fixed\n- old\n\n## [1.2.2] - 2026-11-01\n`);
});

test('changelogSection: ticket ids leave the title with their wrapper and separators; other leak terms leave the draft', () => {
  const titles = [
    [`feat(rstaff)!: retire the reviewer; review routes to pstack:interrogate (${ticket('PROCESS', 305)})`, 'feat(rstaff)!: retire the reviewer; review routes to pstack:interrogate'],
    [`${ticket('SKILL', 12)}: fix x`, 'fix x'],
    [`fix(x): do y — ${ticket('TP', 3)}`, 'fix(x): do y'],
    [`feat(${ticket('PROCESS', 9)}): z`, 'feat: z'],
    [`fix: a (${ticket('PROCESS', 1)}, ${ticket('SKILL', 2)})`, 'fix: a'],
    [`feat(x): ${ticket('ENG', 4)} do y`, 'feat(x): do y'],
    [`feat: support C++ (${ticket('FEAT', 5)})`, 'feat: support C++'],
    ['feat: support C++', 'feat: support C++'],
    ['feat(cli): read stdin from a lone -', 'feat(cli): read stdin from a lone -'],
  ];
  const { section, leftOut } = R.changelogSection('1.2.4', '2026-12-05', [
    ...titles.map(([title], index) => ({ number: index + 1, title })),
    { number: 50, title: `fix: thanks ${companyEmail}` },
    { number: 51, title: ticket('PROCESS', 7) },
  ]);
  assert.deepEqual(section.split('\n').slice(3, -2), titles.map(([, clean], index) => `- ${clean} (#${index + 1})`));
  assert.deepEqual(leftOut, [50, 51]);
});

test('changelogSection: a title the community-file check forbids leaves the draft', () => {
  const { section, leftOut } = R.changelogSection('1.2.4', '2026-12-05', [
    { number: 1, title: 'profiles/x: record the origin' },
    { number: 2, title: 'chore: retire LEARNINGS injection' },
    { number: 3, title: ticket('PROCESS', 8) },
    { number: 4, title: 'fix(x): keep y' },
  ]);
  assert.deepEqual(section.split('\n').slice(3, -2), ['- fix(x): keep y (#4)']);
  assert.deepEqual(leftOut, [1, 2, 3]);
});

// The CLI against a real repo with a bare origin, and stub gh/make/claude on PATH.
const ENV = (() => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_') || ['RSTAFF_HOME', 'CLAUDE_CONFIG_DIR', 'ZDOTDIR', 'VERSION', 'MAKEFLAGS', 'MFLAGS', 'MAKELEVEL'].includes(key)) delete env[key];
  }
  return {
    ...env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
})();
const gitIn = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' }).trim();
const NAMES = I.VERSION_LOCATIONS.json.filter(file => file.startsWith('plugins/')).map(file => file.split('/')[1]);
const MAKE = spawnSync('sh', ['-c', 'command -v make'], { encoding: 'utf8' }).stdout.trim();
const GIT = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();

function write(root, file, text) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
}

// claude stub: installs copy plugins/<name> from the marketplace repo into a
// version-keyed cache and record, the way Claude Code does.
const CLAUDE_STUB = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const [root, repo] = [process.env.FIXTURE_ROOT, process.env.FIXTURE_REPO];
const args = process.argv.slice(2);
fs.appendFileSync(path.join(root, 'stub.log'), 'claude ' + args.join(' ') + '\\n');
const recordFile = path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json');
const record = () => JSON.parse(fs.readFileSync(recordFile, 'utf8'));
const disabledFile = path.join(root, 'ctl', 'disabled');
const disabled = () => fs.existsSync(disabledFile) ? fs.readFileSync(disabledFile, 'utf8').split('\\n').filter(Boolean) : [];
const cmd = args.slice(0, 2).join(' ');
if (cmd === 'plugin list') console.log(JSON.stringify(Object.keys(record().plugins).map(id => ({ id, enabled: !disabled().includes(id) }))));
if (cmd === 'plugin enable') fs.writeFileSync(disabledFile, disabled().filter(id => id !== args[2]).join('\\n'));
if (cmd === 'plugin update' && fs.existsSync(path.join(root, 'ctl', 'update-noop'))) process.exit(0);
if (cmd === 'plugin update' || cmd === 'plugin install') {
  const name = args[2].split('@')[0];
  const version = JSON.parse(fs.readFileSync(path.join(repo, 'plugins', name, '.claude-plugin', 'plugin.json'), 'utf8')).version;
  const dest = path.join(root, 'cache', name, version);
  if (!fs.existsSync(dest)) fs.cpSync(path.join(repo, 'plugins', name), dest, { recursive: true });
  const r = record();
  r.plugins[args[2]] = [{ version, installPath: dest }];
  fs.writeFileSync(recordFile, JSON.stringify(r));
}
`;

function releaseFixture(t, { marker = true } = {}) {
  const root = tmpDir(t, 'rstaff-release-cli-');
  const repo = path.join(root, 'repo');
  const origin = path.join(root, 'origin.git');
  const config = path.join(root, 'config');
  const bin = path.join(root, 'bin');
  const ctl = path.join(root, 'ctl');
  const log = path.join(root, 'stub.log');
  for (const dir of [repo, ctl, path.join(root, 'home')]) fs.mkdirSync(dir);
  fs.writeFileSync(log, '');
  gitIn(root, 'init', '-q', '-b', 'main', repo);
  const versions = v => {
    for (const name of NAMES) write(repo, `plugins/${name}/.claude-plugin/plugin.json`, `{\n  "name": "${name}",\n  "version": "${v}"\n}\n`);
    write(repo, '.claude-plugin/marketplace.json', `${JSON.stringify({
      name: 'rstaff', plugins: NAMES.map(name => ({ name, source: `./plugins/${name}`, version: v })),
    }, null, 2)}\n`);
    if (marker) write(repo, 'rstaff.json', `{\n  "version": "${v}"\n}\n`);
    write(repo, I.VERSION_LOCATIONS.heading.file, `# Architecture\n\n## Status (v${v})\n`);
  };
  versions('1.2.2');
  write(repo, 'CHANGELOG.md', '# Changelog\n\n## [1.2.3] - 2026-01-01\n\n### Changed\n- six (#6)\n');
  write(repo, 'plugins/rstaff/hooks/a.js', 'v1\n');
  // What the real installer validates and syntax-checks.
  for (const name of ['rstaff', 'rstaff-usage', 'rstaff-engineer']) write(repo, `plugins/${name}/hooks/hooks.json`, '{}\n');
  for (const name of ['rstaff-usage', 'rstaff-engineer', 'rstaff-backlog', 'rstaff-delegation']) write(repo, `plugins/${name}/hooks/x.js`, '// x\n');
  fs.cpSync(path.join(ROOT, 'install', 'install-apply.sh'), path.join(repo, 'install', 'install-apply.sh'));
  fs.copyFileSync(path.join(ROOT, 'Makefile'), path.join(repo, 'Makefile'));
  fs.mkdirSync(path.join(repo, 'maintainer'));
  for (const file of ['release.js', 'lib-install.js', 'community-content.js']) fs.symlinkSync(path.join(ROOT, 'maintainer', file), path.join(repo, 'maintainer', file));
  // A copy, not a link: the check reads the CHANGELOG next to its own path.
  write(repo, 'test/maintainer/community-files.test.js', fs.readFileSync(path.join(ROOT, 'test', 'maintainer', 'community-files.test.js'), 'utf8'));
  write(repo, '.gitignore', 'var/\nprofiles/\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  // The 1.2.3 bump rode inside PR #5's branch, so #5 shipped in 1.2.3 and must
  // not reappear in the next CHANGELOG section. #6 merged while #5 was open and
  // its 1.2.3 line was written by hand.
  gitIn(repo, 'checkout', '-q', '-b', 'fix');
  write(repo, 'plugins/rstaff/hooks/b.js', 'fix\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'fix b');
  versions('1.2.3');
  gitIn(repo, 'commit', '-q', '-am', 'chore(release): 1.2.3');
  gitIn(repo, 'checkout', '-q', '-b', 'six', 'main');
  write(repo, 'plugins/rstaff/hooks/six.js', 'six\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'six');
  gitIn(repo, 'checkout', '-q', 'main');
  gitIn(repo, 'merge', '-q', '--no-ff', 'six', '-m', 'Merge pull request #6 from o/six', '-m', 'feat(rstaff): six');
  gitIn(repo, 'merge', '-q', '--no-ff', 'fix', '-m', 'Merge pull request #5 from o/fix', '-m', 'fix(rstaff): b');
  gitIn(root, 'init', '-q', '--bare', origin);
  gitIn(repo, 'remote', 'add', 'origin', origin);
  gitIn(repo, 'push', '-q', '-u', 'origin', 'main');

  // Merges land on origin from a second clone, the way GitHub merges a PR.
  const side = path.join(root, 'side');
  gitIn(root, 'clone', '-q', origin, side);
  const mergeRef = (number, ref, title) => {
    gitIn(side, 'checkout', '-q', 'main');
    gitIn(side, 'merge', '-q', '--no-ff', ref, '-m', `Merge pull request #${number} from o/${number}`, '-m', title);
    gitIn(side, 'push', '-q', 'origin', 'main');
  };
  const mergePr = (number, title, files = { [`plugins/rstaff/hooks/pr-${number}.js`]: `${number}\n` }) => {
    gitIn(side, 'fetch', '-q', 'origin');
    gitIn(side, 'checkout', '-q', '-B', 'main', 'origin/main');
    gitIn(side, 'checkout', '-q', '-b', `pr-${number}`);
    for (const [file, text] of Object.entries(files)) write(side, file, text);
    gitIn(side, 'add', '-A');
    gitIn(side, 'commit', '-q', '-m', `work for #${number}`);
    mergeRef(number, `pr-${number}`, title);
  };
  const mergeRelease = (number, version) => {
    gitIn(side, 'fetch', '-q', 'origin');
    gitIn(side, 'checkout', '-q', '-B', 'main', 'origin/main');
    mergeRef(number, `origin/chore/release-${version}`, `chore(release): bump all plugins to ${version}`);
  };
  // GitHub's "Update branch": main merged into the open release PR's branch.
  const updateRelease = version => {
    gitIn(side, 'fetch', '-q', 'origin');
    gitIn(side, 'checkout', '-q', '-B', `chore/release-${version}`, `origin/chore/release-${version}`);
    gitIn(side, 'merge', '-q', '--no-ff', 'origin/main', '-m', `Merge branch 'main' into chore/release-${version}`);
    gitIn(side, 'push', '-q', 'origin', `chore/release-${version}`);
  };
  mergePr(7, `feat(rstaff): change a (${ticket('PROCESS', 305)})`);
  mergePr(8, `fix(rstaff): thanks ${companyEmail}`);
  gitIn(repo, 'pull', '-q', '--ff-only', 'origin', 'main');

  // installed_plugins.json: name -> version; the copy is the plugin as it is now,
  // unless a dir is given.
  const installed = plugins => write(config, 'plugins/installed_plugins.json', JSON.stringify({
    plugins: Object.fromEntries(Object.entries(plugins).map(([name, version]) => {
      const installPath = path.join(root, 'cache', name, version);
      if (!fs.existsSync(installPath)) fs.cpSync(path.join(repo, 'plugins', name), installPath, { recursive: true });
      return [`${name}@rstaff`, [{ version, installPath }]];
    })),
  }));
  // The installed rstaff is v1.2.3 cut before #7 and #8, so the verdict is 'bump'.
  write(path.join(root, 'cache', 'rstaff', '1.2.3'), 'hooks/a.js', 'v1\n');
  installed({ rstaff: '1.2.3' });

  // Stubs. A file in ctl/ switches a failure on.
  write(bin, 'gh', `#!/bin/sh
echo "gh $*" >> "${log}"
[ -f "${ctl}/gh-offline" ] && { echo "error connecting to api.github.com" >&2; exit 1; }
case "$1 $2" in
  "pr list") if [ -f "${ctl}/prs.json" ]; then cat "${ctl}/prs.json"; else echo '[]'; fi ;;
  "pr create") if [ -f "${ctl}/create-fails-once" ]; then rm "${ctl}/create-fails-once"; echo "HTTP 502" >&2; exit 1; fi; echo ${PR} ;;
esac
`);
  // The nested make verify runs the real leak scan and the real community-file
  // check over the release worktree.
  write(bin, 'make', `#!/bin/sh
echo "make $* MAKEFLAGS=[$MAKEFLAGS] MAKELEVEL=[$MAKELEVEL]" >> "${log}"
[ -f "${ctl}/verify-fails" ] && exit 2
node "${path.join(ROOT, 'maintainer', 'leak-scan.js')}" --all || exit 2
exec env -u NODE_TEST_CONTEXT node --test --test-reporter=tap --test-name-pattern='^community files contain no internal paths' test/maintainer/community-files.test.js
`);
  write(bin, 'claude', CLAUDE_STUB);
  write(bin, 'gemini', '#!/bin/sh\n');
  for (const stub of ['gh', 'make', 'claude', 'gemini']) fs.chmodSync(path.join(bin, stub), 0o755);

  let runs = 0;
  const env = extra => {
    runs += 1;
    const date = `2026-01-${String(runs).padStart(2, '0')}T00:00:00Z`;
    return {
      ...ENV, PATH: `${bin}${path.delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: config,
      HOME: path.join(root, 'home'), SHELL: '/bin/sh', FIXTURE_ROOT: root, FIXTURE_REPO: repo,
      GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, ...extra,
    };
  };
  const cli = (home = repo, args = [], extra = {}) => spawnSync(process.execPath, [RELEASE, '--home', home, ...args], {
    cwd: home, encoding: 'utf8', env: env(extra),
  });
  const make = (cwd, args = [], extra = {}) => spawnSync(MAKE, ['--no-print-directory', 'release', ...args], {
    cwd, encoding: 'utf8', env: env(extra),
  });
  const calls = () => fs.readFileSync(log, 'utf8');
  const ctlOn = name => fs.writeFileSync(path.join(ctl, name), '');
  const ctlOff = name => fs.rmSync(path.join(ctl, name), { force: true });
  const show = (ref, file) => gitIn(origin, 'show', `${ref}:${file}`);
  const branches = () => gitIn(origin, 'branch', '--format=%(refname:short)').split('\n');
  return { root, repo, origin, side, bin, ctl, cli, make, calls, ctlOn, ctlOff, show, branches, installed, mergeRef, mergePr, mergeRelease, updateRelease };
}

const out = r => r.stdout + r.stderr;

test('make release CLI: the bump stage pushes the release branch with every version bumped and opens a draft PR', t => {
  const f = releaseFixture(t);
  // A head that only starts like a release branch is not a release PR.
  fs.writeFileSync(path.join(f.ctl, 'prs.json'), JSON.stringify([{ url: 'https://github.com/o/r/pull/3', headRefName: 'chore/release-notes' }]));
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /^release: bump: rstaff changed since the installed version$/m);
  for (const file of I.VERSION_LOCATIONS.json) {
    assert.ok(f.show('chore/release-1.2.4', file).includes('"version": "1.2.4"'), file);
    assert.ok(!f.show('chore/release-1.2.4', file).includes('1.2.3'), file);
  }
  assert.ok(f.show('chore/release-1.2.4', I.VERSION_LOCATIONS.heading.file).includes('## Status (v1.2.4)'));
  // The ticket id is gone, so the real leak scan in make verify passes; the
  // company email still trips it, so #8 is left for the operator.
  assert.match(f.show('chore/release-1.2.4', 'CHANGELOG.md'), /## \[1\.2\.4\] - \d{4}-\d{2}-\d{2}\n\n### Changed\n- feat\(rstaff\): change a \(#7\)\n\n## \[1\.2\.3\]/);
  assert.match(r.stdout, /^left out of the draft, add by hand: #8$/m);
  assert.match(f.calls(), /^make verify /m);
  assert.match(f.calls(), /^gh pr create --draft --base main --head chore\/release-1\.2\.4 /m);
  assert.ok(r.stdout.includes(PR));
  assert.match(r.stdout, /after you merge it, run: make release/);
  assert.ok(!fs.existsSync(path.join(f.repo, 'var', 'release', '1.2.4')));
  assert.equal(gitIn(f.repo, 'branch', '--list', 'chore/*'), '');
});

test('make release CLI: a title the community-file check forbids is left out, and make verify passes', t => {
  const f = releaseFixture(t);
  f.mergePr(10, 'profiles/x: record the origin');
  f.mergePr(11, 'chore: retire LEARNINGS injection');
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /^ok 1 - community files contain no internal paths/m);
  assert.match(r.stdout, /^left out of the draft, add by hand: #11, #10, #8$/m);
  assert.ok(r.stdout.includes(`opened ${PR}`));
  assert.doesNotMatch(f.show('chore/release-1.2.4', 'CHANGELOG.md'), /#1[01]\)/);
});

test('make release CLI: an open release PR waits and pushes nothing', t => {
  const f = releaseFixture(t);
  fs.writeFileSync(path.join(f.ctl, 'prs.json'), JSON.stringify([{ url: PR, headRefName: 'chore/release-1.2.4' }]));
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /^release: wait: a release PR is open/m);
  assert.deepEqual(f.branches(), ['main']);
});

test('make release CLI: a failed PR creation after the push is repaired by the next run', t => {
  const f = releaseFixture(t);
  f.ctlOn('create-fails-once');
  const first = f.cli();
  assert.equal(first.status, 1, out(first));
  assert.match(first.stderr, /HTTP 502/);
  const orphan = gitIn(f.origin, 'rev-parse', 'chore/release-1.2.4');
  const second = f.cli();
  assert.equal(second.status, 0, out(second));
  assert.ok(second.stdout.includes(`opened ${PR}`));
  assert.notEqual(gitIn(f.origin, 'rev-parse', 'chore/release-1.2.4'), orphan);
  assert.equal(f.calls().match(/^gh pr create /gm).length, 2);
});

test('make release CLI: a release PR closed unmerged is replaced by the next run', t => {
  const f = releaseFixture(t);
  assert.equal(f.cli().status, 0);
  const closed = gitIn(f.origin, 'rev-parse', 'chore/release-1.2.4');
  // The PR is closed, so gh lists nothing open; another PR merges meanwhile.
  f.mergePr(10, 'feat(rstaff): add c');
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  assert.notEqual(gitIn(f.origin, 'rev-parse', 'chore/release-1.2.4'), closed);
  assert.match(f.show('chore/release-1.2.4', 'CHANGELOG.md'), /- feat\(rstaff\): add c \(#10\)/);
});

test('make release CLI: a red make verify pushes nothing and keeps the worktree; the next run starts over', t => {
  const f = releaseFixture(t);
  f.ctlOn('verify-fails');
  const red = f.cli();
  assert.equal(red.status, 1, out(red));
  assert.match(red.stderr, /make verify failed; the release worktree is left for inspection: .*var\/release\/1\.2\.4/);
  assert.deepEqual(f.branches(), ['main']);
  assert.doesNotMatch(f.calls(), /pr create/);
  const left = path.join(f.repo, 'var', 'release', '1.2.4');
  assert.ok(fs.existsSync(path.join(left, 'CHANGELOG.md')));
  fs.writeFileSync(path.join(left, 'junk.txt'), 'from the crashed run\n');

  f.ctlOff('verify-fails');
  const green = f.cli();
  assert.equal(green.status, 0, out(green));
  assert.throws(() => f.show('chore/release-1.2.4', 'junk.txt'));
  assert.ok(f.show('chore/release-1.2.4', 'rstaff.json').includes('1.2.4'));
});

test('make release CLI: a crashed run whose worktree folder was deleted is pruned and redone', t => {
  const f = releaseFixture(t);
  f.ctlOn('verify-fails');
  assert.equal(f.cli().status, 1);
  fs.rmSync(path.join(f.repo, 'var', 'release'), { recursive: true });
  f.ctlOff('verify-fails');
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  assert.ok(f.show('chore/release-1.2.4', 'rstaff.json').includes('1.2.4'));
});

test('make release CLI: uncommitted plugin changes refuse with exit 1 and name each path', t => {
  const f = releaseFixture(t);
  fs.appendFileSync(path.join(f.repo, 'plugins', 'rstaff', 'hooks', 'a.js'), 'edit\n');
  fs.writeFileSync(path.join(f.repo, 'plugins', 'rstaff', 'hooks', 'new.js'), 'x\n');
  const r = f.cli();
  assert.equal(r.status, 1, out(r));
  assert.match(r.stdout, /^release: refuse: uncommitted plugin changes \(plugins\/rstaff\/hooks\/a\.js, plugins\/rstaff\/hooks\/new\.js\)/m);
  assert.deepEqual(f.branches(), ['main']);
});

test('make release CLI: a committed but unpushed plugin change on main refuses with exit 1 and pushes nothing', t => {
  const f = releaseFixture(t);
  fs.appendFileSync(path.join(f.repo, 'plugins', 'rstaff', 'hooks', 'a.js'), 'local\n');
  gitIn(f.repo, 'commit', '-q', '-am', 'local only');
  const before = gitIn(f.origin, 'rev-parse', 'main');
  const r = f.cli();
  assert.equal(r.status, 1, out(r));
  assert.match(r.stdout, /^release: refuse: main is 1 commit\(s\) ahead of origin\/main: push them through a PR first$/m);
  assert.doesNotMatch(f.calls(), /^gh /m);
  assert.deepEqual(f.branches(), ['main']);
  assert.equal(gitIn(f.origin, 'rev-parse', 'main'), before);
});

test('make release CLI: uncommitted marketplace or rstaff.json changes refuse too', t => {
  const f = releaseFixture(t);
  fs.appendFileSync(path.join(f.repo, '.claude-plugin', 'marketplace.json'), '\n');
  fs.appendFileSync(path.join(f.repo, 'rstaff.json'), '\n');
  const r = f.cli();
  assert.equal(r.status, 1, out(r));
  assert.match(r.stdout, /^release: refuse: uncommitted plugin changes \(\.claude-plugin\/marketplace\.json, rstaff\.json\)/m);
  assert.deepEqual(f.branches(), ['main']);
});

test('make release CLI: a push whose lease is stale is refused and opens no PR', t => {
  const f = releaseFixture(t);
  // A git that reports origin's release branch at a sha origin no longer holds,
  // as when someone pushed between the lookup and the push.
  const wrap = path.join(f.root, 'gitwrap');
  write(wrap, 'git', `#!/bin/sh
for arg in "$@"; do
  [ "$arg" = ls-remote ] && { printf '%s\\trefs/heads/x\\n' "${gitIn(f.repo, 'rev-parse', 'HEAD')}"; exit 0; }
done
exec "${GIT}" "$@"
`);
  fs.chmodSync(path.join(wrap, 'git'), 0o755);
  const r = f.cli(f.repo, [], { PATH: [wrap, f.bin, process.env.PATH].join(path.delimiter) });
  assert.equal(r.status, 1, out(r));
  assert.match(r.stderr, /stale info/);
  assert.deepEqual(f.branches(), ['main']);
  assert.doesNotMatch(f.calls(), /pr create/);
});

test('make release CLI: a run from a linked worktree refuses with exit 1', t => {
  const f = releaseFixture(t);
  const wt = path.join(f.root, 'wt');
  gitIn(f.repo, 'worktree', 'add', '-q', '--detach', wt);
  const r = f.cli(wt);
  assert.equal(r.status, 1, out(r));
  assert.match(r.stdout, /refuse: run make release from the primary checkout/);
  assert.doesNotMatch(f.calls(), /pr create/);
});

test('make release CLI: a due bump with origin unreachable refuses with exit 1', t => {
  const f = releaseFixture(t);
  gitIn(f.repo, 'remote', 'set-url', 'origin', path.join(f.root, 'gone.git'));
  const r = f.cli();
  assert.equal(r.status, 1, out(r));
  assert.match(r.stdout, /^release: refuse: a bump is due, but git fetch cannot reach origin/m);
  assert.doesNotMatch(f.calls(), /^gh /m);
});

test('make release CLI: nothing installed says so and exits 0; a --version off the bump step is ignored, a malformed one refused', t => {
  const f = releaseFixture(t);
  f.installed({});
  const r = f.cli(f.repo, ['--version', '9.9.9']);
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /^release: none: nothing installed: run make release after installing, or install\/install-apply\.sh --install$/m);
  assert.match(r.stdout, /^release: --version 9\.9\.9 ignored: it only applies to a bump$/m);
  const bad = f.cli(f.repo, ['--version', '09.0.0']);
  assert.equal(bad.status, 1, out(bad));
  assert.match(bad.stderr, /--version must be X\.Y\.Z, got 09\.0\.0/);
});

test('make release CLI: after the merge, offline, it fast-forwards main and installs; a disabled plugin converges in one run', t => {
  const f = releaseFixture(t);
  assert.equal(f.cli().status, 0);
  f.mergeRelease(9, '1.2.4');
  // Every plugin is installed at 1.2.3; one is disabled.
  f.installed(Object.fromEntries(NAMES.map(name => [name, '1.2.3'])));
  fs.writeFileSync(path.join(f.ctl, 'disabled'), 'rstaff-pm@rstaff\n');
  // origin/main is fetched, then the network goes away: git and gh both fail.
  gitIn(f.repo, 'fetch', '-q', 'origin');
  gitIn(f.repo, 'remote', 'set-url', 'origin', path.join(f.root, 'gone.git'));
  f.ctlOn('gh-offline');
  fs.writeFileSync(path.join(f.root, 'stub.log'), '');

  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  assert.match(r.stderr, /warning: .*fetch/);
  assert.match(r.stdout, /^release: sync: main is \d+ commit\(s\) behind origin\/main/m);
  assert.match(r.stdout, /^release: install: this repo is ahead of the installed copy of /m);
  assert.match(r.stdout, /^v1\.2\.4 installed\. Restart Claude Code to load it\.$/m);
  assert.equal(gitIn(f.repo, 'rev-parse', 'HEAD'), gitIn(f.repo, 'rev-parse', 'origin/main'));
  const calls = f.calls();
  assert.match(calls, /^claude plugin enable rstaff-pm@rstaff\nclaude plugin update rstaff-pm@rstaff$/m);
  for (const name of NAMES) assert.match(calls, new RegExp(`^claude plugin update ${name}@rstaff$`, 'm'));
  assert.doesNotMatch(calls, /^gh /m);

  const again = f.cli();
  assert.equal(again.status, 0, out(again));
  assert.match(again.stdout, /^release: live: v1\.2\.4 is installed and current$/m);
});

test('make release CLI: an install that leaves a stale copy fails and names the plugin', t => {
  const f = releaseFixture(t);
  assert.equal(f.cli().status, 0);
  f.mergeRelease(9, '1.2.4');
  f.ctlOn('update-noop');
  const r = f.cli();
  assert.equal(r.status, 1, out(r));
  assert.match(r.stderr, /^release: the install did not converge: rstaff: installed v1\.2\.3, this repo declares v1\.2\.4/m);
});

test('make release CLI: an install that leaves a bump due exits 0 and names it; the next run bumps', t => {
  const f = releaseFixture(t);
  // rstaff-pm is a version behind (install); rstaff's content moved at its version (bump).
  f.installed({ rstaff: '1.2.3', 'rstaff-pm': '1.2.2' });
  const first = f.cli();
  assert.equal(first.status, 0, out(first));
  assert.match(first.stdout, /^release: install: this repo is ahead of the installed copy of rstaff-pm$/m);
  assert.match(first.stdout, /^v1\.2\.3 installed\. Restart Claude Code to load it\.$/m);
  assert.match(first.stdout, /^next: [\w-]+: rstaff changed since the installed version: run make release again to bump$/m);
  assert.doesNotMatch(f.calls(), /^gh /m);
  const second = f.cli();
  assert.equal(second.status, 0, out(second));
  assert.match(second.stdout, /^release: bump: rstaff changed since the installed version$/m);
  assert.ok(second.stdout.includes(`opened ${PR}`));
});

test('make release CLI: the CHANGELOG lists a PR merged while the release PR was open', t => {
  const f = releaseFixture(t);
  assert.equal(f.cli().status, 0);
  f.mergePr(10, 'feat(rstaff): add c');
  f.mergeRelease(11, '1.2.4');
  f.mergePr(12, 'feat(rstaff): add d');
  // The release is installed; #12 moved the content again.
  f.installed({ rstaff: '1.2.4' });
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  const changelog = f.show('chore/release-1.2.5', 'CHANGELOG.md');
  assert.match(changelog, /## \[1\.2\.5\] - \d{4}-\d{2}-\d{2}\n\n### Changed\n- feat\(rstaff\): add d \(#12\)\n- feat\(rstaff\): add c \(#10\)\n\n## \[1\.2\.4\]/);
  assert.equal(changelog.match(/\(#7\)/g).length, 1);
});

test('make release CLI: a PR merged while the release PR was open is listed next time, even after the release branch was updated', t => {
  const f = releaseFixture(t);
  assert.equal(f.cli().status, 0);
  f.mergePr(10, 'feat(rstaff): add c');
  f.updateRelease('1.2.4');
  f.mergeRelease(11, '1.2.4');
  f.mergePr(12, 'feat(rstaff): add d');
  f.installed({ rstaff: '1.2.4' });
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  const changelog = f.show('chore/release-1.2.5', 'CHANGELOG.md');
  const draft = changelog.slice(0, changelog.indexOf('## [1.2.4]'));
  assert.match(draft, /^- feat\(rstaff\): add d \(#12\)$/m);
  assert.match(draft, /^- feat\(rstaff\): add c \(#10\)$/m);
  assert.doesNotMatch(draft, /\(#7\)/);
});

test('make release CLI: a source checkout without rstaff.json lists only the PRs since the last releases', t => {
  const f = releaseFixture(t, { marker: false });
  const first = f.cli();
  assert.equal(first.status, 0, out(first));
  f.mergeRelease(11, '1.2.4');
  f.mergePr(12, 'feat(rstaff): add d');
  f.installed({ rstaff: '1.2.4' });
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  const changelog = f.show('chore/release-1.2.5', 'CHANGELOG.md');
  const draft = changelog.slice(0, changelog.indexOf('## [1.2.4]'));
  assert.deepEqual(draft.match(/\(#\d+\)/g), ['(#12)']);
  // #5 carried the 1.2.3 bump: a release commit, never a CHANGELOG line.
  assert.doesNotMatch(changelog, /\(#5\)/);
});

test('make release CLI: a plugin.json edit that keeps the version does not move the release anchor', t => {
  const f = releaseFixture(t, { marker: false });
  assert.equal(f.cli().status, 0);
  f.mergePr(10, 'feat(rstaff): add c');
  f.mergeRelease(11, '1.2.4');
  f.mergePr(12, 'chore: describe the core', {
    'plugins/rstaff/.claude-plugin/plugin.json': '{\n  "description": "core",\n  "name": "rstaff",\n  "version": "1.2.4"\n}\n',
  });
  f.mergePr(13, 'feat(rstaff): add e');
  f.installed({ rstaff: '1.2.4' });
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  const changelog = f.show('chore/release-1.2.5', 'CHANGELOG.md');
  const draft = changelog.slice(0, changelog.indexOf('## [1.2.4]'));
  for (const n of [10, 12, 13]) assert.match(draft, new RegExp(`\\(#${n}\\)$`, 'm'));
});

test('make release CLI: an rstaff.json edit that keeps the version does not move the release anchor', t => {
  const f = releaseFixture(t);
  assert.equal(f.cli().status, 0);
  f.mergePr(10, 'feat(rstaff): add c');
  f.mergeRelease(11, '1.2.4');
  f.mergePr(12, 'chore: note the home', { 'rstaff.json': '{\n  "note": "home",\n  "version": "1.2.4"\n}\n' });
  f.mergePr(13, 'feat(rstaff): add e');
  f.installed({ rstaff: '1.2.4' });
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  const changelog = f.show('chore/release-1.2.5', 'CHANGELOG.md');
  const draft = changelog.slice(0, changelog.indexOf('## [1.2.4]'));
  for (const n of [10, 12, 13]) assert.match(draft, new RegExp(`\\(#${n}\\)$`, 'm'));
});

test('make release CLI: a PR merged into a feature branch stays out of the draft; the feature merge is listed', t => {
  const f = releaseFixture(t);
  gitIn(f.side, 'fetch', '-q', 'origin');
  gitIn(f.side, 'checkout', '-q', '-B', 'stack', 'origin/main');
  write(f.side, 'plugins/rstaff/hooks/stack.js', 'stack\n');
  gitIn(f.side, 'add', '-A');
  gitIn(f.side, 'commit', '-q', '-m', 'stack base');
  gitIn(f.side, 'checkout', '-q', '-b', 'stack-top');
  write(f.side, 'plugins/rstaff/hooks/top.js', 'top\n');
  gitIn(f.side, 'add', '-A');
  gitIn(f.side, 'commit', '-q', '-m', 'stack top');
  gitIn(f.side, 'checkout', '-q', 'stack');
  gitIn(f.side, 'merge', '-q', '--no-ff', 'stack-top', '-m', 'Merge pull request #20 from o/stack-top', '-m', 'feat(rstaff): stack top');
  f.mergeRef(21, 'stack', 'feat(rstaff): stack');
  const r = f.cli();
  assert.equal(r.status, 0, out(r));
  const draft = f.show('chore/release-1.2.4', 'CHANGELOG.md');
  assert.match(draft, /^- feat\(rstaff\): stack \(#21\)$/m);
  assert.doesNotMatch(draft, /\(#20\)/);
});

test('make release: typed in a linked worktree it refuses, even with RSTAFF_HOME on the primary', { skip: !MAKE && 'no make on PATH' }, t => {
  const f = releaseFixture(t);
  const wt = path.join(f.root, 'wt');
  gitIn(f.repo, 'worktree', 'add', '-q', '-b', 'side', wt);
  const r = f.make(wt, [], { RSTAFF_HOME: f.repo });
  assert.notEqual(r.status, 0, out(r));
  assert.match(r.stdout, /refuse: run make release from the primary checkout/);
  assert.deepEqual(f.branches(), ['main']);
});

test('make release: VERSION counts only from the make command line and never reaches the nested make', { skip: !MAKE && 'no make on PATH' }, t => {
  const f = releaseFixture(t);
  const exported = f.make(f.repo, [], { VERSION: 'garbage' });
  assert.equal(exported.status, 0, out(exported));
  assert.ok(f.branches().includes('chore/release-1.2.4'));

  f.mergePr(10, 'feat(rstaff): add c');
  const typed = f.make(f.repo, ['VERSION=1.3.0'], { VERSION: 'garbage' });
  assert.equal(typed.status, 0, out(typed));
  assert.ok(f.branches().includes('chore/release-1.3.0'));
  for (const line of f.calls().split('\n').filter(l => l.startsWith('make '))) assert.match(line, /MAKEFLAGS=\[\] MAKELEVEL=\[\]$/);

  const injected = f.make(f.repo, ['VERSION=$(shell touch pwned)']);
  assert.notEqual(injected.status, 0, out(injected));
  assert.match(injected.stderr, /--version must be X\.Y\.Z/);
  assert.ok(!fs.existsSync(path.join(f.repo, 'pwned')));
});
