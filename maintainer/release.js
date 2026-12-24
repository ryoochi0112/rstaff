// `make release` — takes a merged plugin change live in one command. Merge stays a
// human gate, so each run reads the current state and does only the NEXT step:
// open the version-bump PR, wait for its merge, or reinstall. The operator runs it
// before the merge and again after it. Node built-ins only, zero dependencies.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require(path.join(__dirname, '..', 'plugins', 'rstaff', 'hooks', 'lib.js'));
const I = require(path.join(__dirname, 'lib-install.js'));
const { lineTerms, TICKET_ID } = require(path.join(__dirname, 'leak-scan.js'));
const { FORBIDDEN_CONTENT } = require(path.join(__dirname, 'community-content.js'));

const RELEASE_HEAD = /^chore\/release-\d+\.\d+\.\d+$/;

const refuse = reason => ({ step: 'refuse', reason });
const withAction = (state, action) => state.install.plugins.filter(plugin => plugin.action === action);
const names = plugins => plugins.map(plugin => plugin.name).join(', ');
const bumpDue = state => withAction(state, 'bump').length > 0;

// The stage table, first match wins. Every decision lives here so tests can cover
// the whole table without git. `openReleasePr` is undefined until GitHub is read,
// and only a due bump needs it: install and live work offline.
const RULES = [
  [s => !s.primary, () => refuse('run make release from the primary checkout: an install from a linked worktree points RSTAFF_HOME at the worktree')],
  [s => s.branch !== 'main', s => refuse(`on branch ${s.branch}: check out main first`)],
  [s => s.dirtyPlugins.length > 0, s => refuse(`uncommitted plugin changes (${s.dirtyPlugins.join(', ')}): commit or stash them first`)],
  [s => s.ahead > 0, s => refuse(`main is ${s.ahead} commit(s) ahead of origin/main: push them through a PR first`)],
  [s => s.behind > 0, s => ({ step: 'sync', reason: `main is ${s.behind} commit(s) behind origin/main: fast-forwarding` })],
  [s => withAction(s, 'update').length > 0, s => ({ step: 'install', reason: `this repo is ahead of the installed copy of ${names(withAction(s, 'update'))}` })],
  [s => bumpDue(s) && !s.fetched, () => refuse('a bump is due, but git fetch cannot reach origin: run make release again once it can')],
  [s => bumpDue(s) && s.openReleasePr === undefined, s => ({ step: 'read-prs', reason: `${names(withAction(s, 'bump'))} changed since the installed version: run make release again to bump` })],
  [s => bumpDue(s) && s.openReleasePr, s => ({ step: 'wait', url: s.openReleasePr, reason: `a release PR is open: ${s.openReleasePr}. Merge it, then run make release again` })],
  [bumpDue, s => ({ step: 'bump', reason: `${names(withAction(s, 'bump'))} changed since the installed version` })],
  [s => s.install.plugins.some(p => p.status === 'WARN' && p.action === null),
    s => refuse(s.install.plugins.filter(p => p.status === 'WARN' && p.action === null).map(p => `${p.name}: ${p.note}`).join('; '))],
  [s => s.install.plugins.every(p => !p.installedVersion),
    () => ({ step: 'none', reason: 'nothing installed: run make release after installing, or install/install-apply.sh --install' })],
  [() => true, s => ({ step: 'live', version: s.install.version, reason: `v${s.install.version} is installed and current` })],
];

function planRelease(state) {
  return RULES.find(([when]) => when(state))[1](state);
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parseVersion(version) {
  const match = version.match(SEMVER);
  if (!match) throw new Error(`--version must be X.Y.Z, got ${version}`);
  return match.slice(1).map(Number);
}

function nextVersion(current, override) {
  const [major, minor, patch] = parseVersion(current);
  if (!override) return `${major}.${minor}.${patch + 1}`;
  const a = parseVersion(override);
  const cmp = a[0] - major || a[1] - minor || a[2] - patch;
  if (cmp <= 0) throw new Error(`--version ${override} must be greater than ${current}`);
  return override;
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function versionFields(value) {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, v]) => key === 'version' ? [v] : versionFields(v));
}

function bumpVersionFiles(root, from, to, files = I.VERSION_LOCATIONS.json) {
  for (const file of files) {
    const abs = path.join(root, file);
    const pattern = new RegExp(`("version"\\s*:\\s*")${escape(from)}(")`, 'g');
    const text = fs.readFileSync(abs, 'utf8');
    if (!text.match(pattern)) throw new Error(`${file}: no "version": "${from}" to bump`);
    fs.writeFileSync(abs, text.replace(pattern, `$1${to}$2`));
    const found = versionFields(JSON.parse(fs.readFileSync(abs, 'utf8')));
    if (found.some(v => v !== to)) throw new Error(`${file}: version fields after the bump are ${found.join(', ')}, expected ${to}`);
  }
  const heading = path.join(root, I.VERSION_LOCATIONS.heading.file);
  const text = fs.readFileSync(heading, 'utf8');
  const oldHeading = `## Status (v${from})`;
  if (!text.includes(oldHeading)) throw new Error(`${I.VERSION_LOCATIONS.heading.file}: no "${oldHeading}" heading to bump`);
  fs.writeFileSync(heading, text.replace(oldHeading, `## Status (v${to})`));
}

// `git log --format=%H%x00%s%x00%b%x1e` output -> [{ sha, number, title }] for PR merges.
function parseMerges(log) {
  return log.split('\x1e').map(record => record.trim()).filter(Boolean).flatMap(record => {
    const [sha, subject, body = ''] = record.split('\x00');
    const pr = subject.match(/^Merge pull request #(\d+)/);
    if (!pr) return [];
    const title = body.split('\n').map(line => line.trim()).find(Boolean) || subject;
    return [{ sha, number: Number(pr[1]), title }];
  });
}

const SEPARATORS = '\\-\\s,;:/\u2013\u2014';

// A merged PR title with its ticket ids taken out, along with a wrapping "(...)"
// and the separators they leave dangling, so the draft passes the leak scan.
function withoutTicketIds(title) {
  const marked = title.replace(TICKET_ID, '\x00');
  if (marked === title) return title;
  return marked
    .replace(new RegExp(`\\s*[([][${SEPARATORS}\\x00]*\\x00[${SEPARATORS}\\x00]*[)\\]]`, 'g'), '')
    .replace(new RegExp(`\\x00[${SEPARATORS}\\x00]*`, 'g'), '')
    .replace(new RegExp(`[${SEPARATORS}]+$`), '')
    .trim();
}

// -> { section, leftOut }: a PR whose line would fail the leak scan or the
// community-file check after the ticket ids are gone is left out, for the
// operator to add by hand.
function changelogSection(to, date, merges) {
  const lines = [];
  const leftOut = [];
  for (const merge of merges.filter(m => !m.title.startsWith('chore(release)'))) {
    const title = withoutTicketIds(merge.title);
    const line = `- ${title} (#${merge.number})`;
    if (!title || lineTerms(line).size || FORBIDDEN_CONTENT.test(line)) leftOut.push(merge.number);
    else lines.push(line);
  }
  return { section: [`## [${to}] - ${date}`, '', '### Changed', ...lines, '', ''].join('\n'), leftOut };
}

function insertSection(changelog, section) {
  const at = changelog.search(/^## \[/m);
  return at < 0 ? `${changelog.replace(/\n*$/, '\n\n')}${section}` : changelog.slice(0, at) + section + changelog.slice(at);
}

// Every external command goes through here, so tests can put stubs on PATH.
// `inherit` streams long runs (make verify, the installer) to the operator.
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd, env: opts.env || process.env, encoding: 'utf8',
    stdio: opts.inherit ? ['ignore', 'inherit', 'inherit'] : 'pipe',
  });
  if (r.error) throw new Error(`${cmd} ${args.join(' ')}: ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}${r.stderr ? `: ${r.stderr.trim()}` : ''}`);
  }
  return r.stdout || '';
}
const git = (home, ...args) => run('git', ['-C', home, ...args]).trim();

function readState(home, fetched) {
  const real = p => fs.realpathSync(path.resolve(home, p));
  return {
    fetched,
    primary: real(git(home, 'rev-parse', '--git-dir')) === real(git(home, 'rev-parse', '--git-common-dir')),
    branch: git(home, 'rev-parse', '--abbrev-ref', 'HEAD'),
    // Untrimmed: the leading space of " M path" is part of the status column.
    dirtyPlugins: run('git', ['-C', home, 'status', '--porcelain', '--', 'plugins', '.claude-plugin', 'rstaff.json'])
      .split('\n').filter(Boolean).map(line => line.slice(3)),
    ahead: Number(git(home, 'rev-list', '--count', 'origin/main..HEAD')),
    behind: Number(git(home, 'rev-list', '--count', 'HEAD..origin/main')),
    install: I.checkInstall(home),
    openReleasePr: undefined,
  };
}

function openReleasePr(home) {
  const prs = JSON.parse(run('gh', ['pr', 'list', '--state', 'open', '--json', 'url,headRefName', '--limit', '100'], { cwd: home }) || '[]');
  const open = prs.find(pr => RELEASE_HEAD.test(pr.headRefName));
  return open ? open.url : null;
}

// The PRs merged since the release before the last one that CHANGELOG.md does not
// list yet. A release is a first-parent commit on origin/main that changed
// the core plugin's version. Starting one release back catches a PR the last draft
// missed, such as one merged while the release PR was open; the CHANGELOG check
// drops the rest. With one release, the section starts where its branch left main.
// A release commit itself is not listed (a bump that rode inside a PR shipped it).
function mergesSinceRelease(home, changelog) {
  const releases = git(home, 'log', '--first-parent', '-2', '--format=%H', '-G"version"', 'origin/main', '--', 'plugins/rstaff/.claude-plugin/plugin.json')
    .split('\n').filter(Boolean);
  const anchor = releases[releases.length - 1];
  let range = 'origin/main';
  if (anchor) {
    const parents = git(home, 'log', '-1', '--format=%P', anchor).split(' ');
    range = `${parents.length > 1 ? git(home, 'merge-base', ...parents) : anchor}..origin/main`;
  }
  return parseMerges(git(home, 'log', '--first-parent', '--merges', '--format=%H%x00%s%x00%b%x1e', range))
    .filter(merge => !releases.includes(merge.sha) && !changelog.includes(`(#${merge.number})`));
}

function today() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function bump(home, override, log) {
  const from = I.readSourceVersion(home);
  const to = nextVersion(from, override);
  const branch = `chore/release-${to}`;
  const dir = path.join(home, 'var', 'release', to);
  // A crashed run leaves the worktree and branch behind; start over from both.
  if (fs.existsSync(dir)) git(home, 'worktree', 'remove', '--force', dir);
  git(home, 'worktree', 'prune');
  git(home, 'worktree', 'add', '-q', '-B', branch, dir, 'origin/main');

  bumpVersionFiles(dir, from, to, I.versionLocations(dir).json);
  const changelog = path.join(dir, 'CHANGELOG.md');
  const text = fs.readFileSync(changelog, 'utf8');
  const { section, leftOut } = changelogSection(to, today(), mergesSinceRelease(home, text));
  fs.writeFileSync(changelog, insertSection(text, section));

  const title = `chore(release): bump all plugins to ${to}`;
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', title);
  log(`running make verify in ${dir}`);
  // A nested make would inherit the outer make's command-line variables.
  const env = { ...process.env };
  for (const key of ['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL']) delete env[key];
  try {
    run('make', ['verify'], { cwd: dir, env, inherit: true });
  } catch (err) {
    throw new Error(`${err.message}\nmake verify failed; the release worktree is left for inspection: ${dir}`);
  }
  // The release branch belongs to this tool. With no open PR on it (an open one
  // stops the run at wait), what origin holds is an orphan of an earlier run whose
  // PR creation failed or whose PR was closed, so this run replaces it.
  const remote = git(home, 'ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0];
  git(dir, 'push', '-q', `--force-with-lease=refs/heads/${branch}:${remote}`, 'origin', branch);
  const body = [
    `Bumps every plugin to ${to} so installs pick up the merged changes.`,
    '',
    'The CHANGELOG lines are a draft drafted from the merged PR titles. Edit them before merging.',
    '',
    'After you merge this PR, run `make release` again: it installs the new version.',
  ].join('\n');
  const url = run('gh', ['pr', 'create', '--draft', '--base', 'main', '--head', branch, '--title', title, '--body', body], { cwd: dir }).trim();
  git(home, 'worktree', 'remove', '--force', dir);
  git(home, 'branch', '-q', '-D', branch);
  if (leftOut.length) log(`left out of the draft, add by hand: ${leftOut.map(n => `#${n}`).join(', ')}`);
  log(`opened ${url}`);
  log('after you merge it, run: make release');
}

// Converged means the stage table no longer says install; any later step, such
// as a due bump, is the next run's job.
function install(home, fetched, log) {
  run('bash', [path.join(home, 'install', 'install-apply.sh'), '--install'], { cwd: home, inherit: true });
  const state = readState(home, fetched);
  const next = planRelease(state);
  const failing = state.install.plugins.filter(plugin => plugin.status === 'FAIL');
  if (next.step === 'install' || failing.length) {
    throw new Error(`the install did not converge: ${failing.map(p => `${p.name}: ${p.note}`).join('; ') || next.reason}`);
  }
  log(`v${state.install.version} installed. Restart Claude Code to load it.`);
  if (next.step !== 'live') log(`next: ${next.step}: ${next.reason}`);
}

function main(argv) {
  const flag = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const home = flag('--home') || lib.resolveHome(process.cwd());
  const version = flag('--version') || undefined;
  const log = line => process.stdout.write(`${line}\n`);
  try {
    if (version) parseVersion(version);
    let fetched = true;
    try {
      git(home, 'fetch', '-q', 'origin', 'main');
    } catch (err) {
      fetched = false;
      process.stderr.write(`release: warning: ${err.message}\nrelease: planning from the local copy of origin/main\n`);
    }
    let state = readState(home, fetched);
    let plan = planRelease(state);
    if (plan.step === 'sync') {
      log(`release: ${plan.step}: ${plan.reason}`);
      git(home, 'merge', '-q', '--ff-only', 'origin/main');
      state = readState(home, fetched);
      plan = planRelease(state);
    }
    if (plan.step === 'read-prs') plan = planRelease({ ...state, openReleasePr: openReleasePr(home) });
    log(`release: ${plan.step}: ${plan.reason}`);
    if (version && plan.step !== 'bump') log(`release: --version ${version} ignored: it only applies to a bump`);
    if (plan.step === 'refuse') return 1;
    if (plan.step === 'bump') bump(home, version, log);
    if (plan.step === 'install') install(home, fetched, log);
    return 0;
  } catch (err) {
    process.stderr.write(`release: ${err.message}\n`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { planRelease, nextVersion, bumpVersionFiles, parseMerges, changelogSection, insertSection };
