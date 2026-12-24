'use strict';

// The review round's record step must run as written. Claude Code expands
// ${CLAUDE_PLUGIN_ROOT} in command files only, and every Bash call starts a fresh
// shell, so each fenced block is run alone with the variable expanded in its text.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const ENGINEER = path.join(ROOT, 'plugins', 'rstaff-engineer');
// The core manifest carries the release version; rstaff.json is absent from the public tree.
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', 'rstaff', '.claude-plugin', 'plugin.json'), 'utf8')).version;
const REVIEW = path.join(ENGINEER, 'commands', 'review.md');
const LAND = path.join(ENGINEER, 'commands', 'land.md');
const R = require(path.join(ROOT, 'plugins', 'rstaff', 'scripts', 'lib-review-rounds.js'));

const REPO = 'shop';
const BRANCH = 'feat/round-totals';
const GOAL = 'Cart totals round to the cent on every checkout path.';
const WHY = 'No structural gap yet; this is the first round.';

function shellBlocks(file) {
  const text = fs.readFileSync(file, 'utf8');
  return [...text.matchAll(/^\s*```sh\n([\s\S]*?)^\s*```/gm)].map(match => match[1]);
}

function fill(block, pluginRoot) {
  let filled = block
    .split('${CLAUDE_PLUGIN_ROOT}').join(pluginRoot)
    .split(R.MEMO_PLACEHOLDERS.goal).join(GOAL)
    .split(R.MEMO_PLACEHOLDERS.why).join(WHY)
    .replace(/<repo dir name>|<repo>/g, REPO)
    .replace(/<current branch>|<branch>/g, BRANCH)
    .replace(/pass\|block/g, 'pass')
    .replace(/<n>|<count>/g, '0');
  assert.deepEqual(filled.match(/<[a-z][^>\n]*>/g), null, `unfilled placeholder in:\n${filled}`);
  return filled;
}

// 'sibling' is the source tree: no plugin registry, so locate.js resolves rstaff as the
// sibling plugin. 'installed' is Claude Code's cache layout, where the two plugins are
// not siblings by name and only installed_plugins.json links them.
function fixture(layout) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-review-command-'));
  const config = path.join(tmp, 'config');
  const home = path.join(tmp, 'home');
  const repo = path.join(tmp, REPO);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{}\n');
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@e', '-c', 'user.name=t', ...args]);
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'cart.txt'), 'total\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', BRANCH);
  fs.writeFileSync(path.join(repo, 'cart.txt'), 'total rounded\n');
  git('commit', '-qam', 'round totals');
  let pluginRoot = ENGINEER;
  if (layout === 'installed') {
    const cache = path.join(config, 'plugins', 'cache', 'rstaff');
    const installPath = name => path.join(cache, name, VERSION);
    fs.cpSync(ENGINEER, installPath('rstaff-engineer'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'plugins', 'rstaff'), installPath('rstaff'), { recursive: true });
    const plugins = {};
    for (const name of ['rstaff', 'rstaff-engineer']) {
      plugins[`${name}@rstaff`] = [{ scope: 'user', installPath: installPath(name), version: VERSION }];
    }
    fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
    pluginRoot = installPath('rstaff-engineer');
  }
  const env = { ...process.env, RSTAFF_HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: repo };
  delete env.CLAUDE_PLUGIN_ROOT;
  return { tmp, home, repo, env, pluginRoot };
}

function run(block, { repo, env, pluginRoot }) {
  return spawnSync('bash', ['-c', fill(block, pluginRoot)], { cwd: repo, env, encoding: 'utf8' });
}

for (const layout of ['sibling', 'installed']) {
  test(`the review command records a PASS that land reads as current (${layout} layout)`, () => {
    const recordBlock = shellBlocks(REVIEW).find(block => block.includes('--verdict'));
    assert.ok(recordBlock, 'review.md has no record block');
    const statusBlock = shellBlocks(LAND).find(block => block.includes('lib-review-rounds.js'));
    assert.ok(statusBlock, 'land.md has no status block');
    const ctx = fixture(layout);
    try {
      const recorded = run(recordBlock, ctx);
      assert.equal(recorded.status, 0, recorded.stderr);
      const landed = run(statusBlock, ctx);
      assert.equal(landed.status, 0, landed.stderr);
      const state = JSON.parse(landed.stdout);
      assert.equal(state.reviewed.verdict, 'pass');
      assert.equal(state.reviewed.current, true, state.reviewed.reason);
      assert.equal(state.tripped, false);
    } finally {
      fs.rmSync(ctx.tmp, { recursive: true, force: true });
    }
  });

  test(`every lib-review-rounds block in the review command runs in a fresh shell (${layout} layout)`, () => {
    const blocks = shellBlocks(REVIEW).filter(block => block.includes('lib-review-rounds.js'));
    assert.ok(blocks.length >= 3, 'status, record and reset blocks');
    const ctx = fixture(layout);
    try {
      for (const block of blocks) {
        const result = run(block.replace('<why>', 'human override'), ctx);
        assert.equal(result.status, 0, `${block}\n${result.stderr}`);
        assert.equal(JSON.parse(result.stdout).repo, REPO);
      }
    } finally {
      fs.rmSync(ctx.tmp, { recursive: true, force: true });
    }
  });
}

test('loop-brakes is policy only: no command line a rules file cannot expand', () => {
  const text = fs.readFileSync(path.join(ENGINEER, 'rules', 'loop-brakes.md'), 'utf8');
  assert.equal(text.includes('${CLAUDE_PLUGIN_ROOT}'), false);
  assert.match(text, /`\/rstaff-engineer:review`/);
});

test('the round reviews the checked-out branch; a PR is checked out by hand first', () => {
  const text = fs.readFileSync(REVIEW, 'utf8');
  // `git diff <PR number>` fails, and a PR-number path read the breaker or the base from the wrong ref.
  assert.match(text, /^argument-hint: \[base ref, optional\]$/m);
  assert.match(text, /`gh pr checkout <n>`/);
});
