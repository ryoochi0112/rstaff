'use strict';

const path = require('node:path');
const { git } = require('../../plugins/rstaff-engineer/scripts/runner/git');
const rounds = require('../../plugins/rstaff/scripts/lib-review-rounds');
const { context, stamp, readDocument, verifyTree, freshReview, locked } = require('./workflow');

async function review(options) {
  const ctx = context(process.cwd(), options.base);
  const feature = options.feature || ctx.branch.match(/^feat\/([a-z0-9][a-z0-9-]*)$/)?.[1];
  if (!options.spec && !feature) throw new Error('provide --spec FILE or --feature SLUG');
  if (feature && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(feature)) throw new Error('invalid feature slug');
  const file = options.spec ? path.resolve(options.spec) : path.join(ctx.home, 'var', 'specs', ctx.repo, feature + '.md');
  const spec = readDocument(file);
  const base = git(ctx.root, ['merge-base', ctx.baseSha, 'HEAD']).stdout.trim();
  const plan = { project: ctx.root, branch: ctx.branch, base, spec: file, verify: ctx.verify };
  if (!options.run) return { ...plan, state: 'planned' };
  const limits = { deadline: Date.now() + options.timeout * 1000, stop: path.join(ctx.home, 'var', '.STOP') };
  const lock = rounds.statePath(ctx.home, ctx.repo, ctx.branch) + '.codex-lock';
  limits.lock = lock;
  return locked(lock, async () => {
    if (rounds.read(ctx.home, ctx.repo, ctx.branch).tripped && !options.continue) {
      throw new Error('two whole-branch BLOCK verdicts; replan or explicitly pass --continue');
    }
    const before = stamp(ctx.root);
    const check = await verifyTree(ctx, before, limits);
    const result = await freshReview(ctx, { before, spec, check, base, ...limits });
    const state = rounds.record(ctx.home, ctx.repo, ctx.branch, {
      mode: 'whole', verdict: result.verdict, p0: result.p0, p1: result.p1,
    }, { cwd: ctx.root, expectedTree: before });
    return { ...plan, ...result, tree: before.wtree, tripped: state.tripped, rounds: state.rounds.length };
  });
}

module.exports = { review };
