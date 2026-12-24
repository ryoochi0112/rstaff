// The checkpoint guard denies a raw commit only in the worktree whose task needs review.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const CORE = process.env.RSTAFF_CORE_ROOT || path.resolve(__dirname, '../../plugins/rstaff');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-guard-checkpoint-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const product = path.join(dir, 'git', 'product');
  const tree = (name) => path.join(dir, 'git', 'product-worktrees', name);
  for (const target of [product, tree('logic'), path.join(tree('logic'), 'src'), tree('docs'), path.join(dir, 'other'),
    path.join(home, 'var/dispatch/product'), path.join(home, 'var/specs/product')]) fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(home, 'rstaff.json'), '{}');
  const status = (name) => path.join(home, 'var/dispatch/product', name + '.md');
  for (const name of ['logic', 'docs']) {
    fs.writeFileSync(status(name), `state: building\nworktree: ${tree(name)}    branch: feat/${name}\n`);
    fs.writeFileSync(path.join(home, 'var/specs/product', name + '.tasks.md'),
      `## T1: Edit\n- status: in_progress\n- class: ${name}\n`);
  }
  const decide = (command, cwd = product, env = {}) => {
    const run = spawnSync(process.execPath, [path.join(CORE, 'hooks/guard-bash.js')], {
      input: JSON.stringify({ cwd, tool_input: { command } }), encoding: 'utf8',
      env: { ...process.env, RSTAFF_HOME: home, ...env },
    });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim() ? JSON.parse(run.stdout).hookSpecificOutput.permissionDecision : 'pass';
  };
  return { dir, product, tree, status, decide };
}

test('a raw commit into the reviewed worktree is denied however it is addressed', (t) => {
  const f = fixture(t);
  const logic = f.tree('logic');
  for (const [command, cwd] of [
    ['git commit -m x', logic],
    ['git commit -m x', path.join(logic, 'src')],
    ['git add x && git commit -m x', logic],
    [`git -C ${logic} commit -m x`],
    [`git -C "${logic}" -c user.name=x commit -m x`],
    ['git -C ../product-worktrees/logic commit -m x'],
    [`cd ${logic} && git commit -m x`],
    [`cd '${logic}'\ngit commit -m x`],
    [`WT=${logic}; git -C "$WT" commit -m x`],
    [`bash -c 'cd ${logic} && git commit -m x'`],
    [`cd ${logic} && bash -c "git commit -m x"`],
    [`(cd ${logic} && FOO=1 timeout 60 git commit -m x)`],
    [`git --work-tree=${logic} commit -m x`],
    ['/usr/bin/git commit -m x', logic],
  ]) assert.equal(f.decide(command, cwd), 'deny', command);
});

test('ordinary work elsewhere passes while a reviewed task is building', (t) => {
  const f = fixture(t);
  const logic = f.tree('logic');
  const docs = f.tree('docs');
  for (const [command, cwd] of [
    ['git commit -m typo'],
    ['git commit -m x', docs],
    [`git -C ${docs} commit -m x`],
    [`cd ${docs} && git commit -m x`],
    [`git -C ${path.join(f.dir, 'other')} commit -m x`],
    [`(cd ${logic} && git status) && git commit -m x`],
    [`git commit -m "see ${logic}"`],
    ['git add src/commit.js', logic],
    ['git show HEAD^{commit}', logic],
    ['git log --grep commit', logic],
    ['echo git commit', logic],
    ['true # git commit', logic],
    [`node ${f.dir}/git/lib-review-rounds.js checkpoint --cwd ${logic} --message-file /x/commit-msg.txt`, logic],
  ]) assert.equal(f.decide(command, cwd), 'pass', command);
});

test('an unresolvable commit target asks near the reviewed task, and a closed run no longer blocks', (t) => {
  const f = fixture(t);
  assert.equal(f.decide('git -C "$(pick-tree)" commit -m x'), 'ask');
  assert.equal(f.decide('git -C $(pick-tree)/sub commit -m x'), 'ask');
  assert.equal(f.decide('git -C "$(pick-tree)" commit -m x', path.join(f.dir, 'other')), 'pass');
  fs.appendFileSync(f.status('logic'), '\nstate: shipped\n');
  assert.equal(f.decide('git commit -m x', f.tree('logic')), 'pass');
});
