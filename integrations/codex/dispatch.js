'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { git, hasIdentity } = require('../../plugins/rstaff-engineer/scripts/runner/git');
const routes = require('../../plugins/rstaff-delegation/scripts/route');
const rounds = require('../../plugins/rstaff/scripts/lib-review-rounds');
const { context, stamp, sameTree, readDocument, verifyTree, runCodex, freshReview, writeAtomic, locked } = require('./workflow');

const statuses = new Set(['pending', 'in_progress', 'done', 'parked', 'blocked', 'not_attempted']);
const slugPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const taskPattern = /^T[1-9][0-9]*$/;
const csv = text => !text || text === '-' ? [] : text.split(',').map(item => item.trim());

function tasksIn(ledger) {
  const matches = [...ledger.matchAll(/^## (\S+):/gm)];
  const ids = matches.map(match => match[1]);
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !taskPattern.test(id))) {
    throw new Error('ledger requires unique task IDs such as T1');
  }
  return ids.map(id => {
    const { section, risk } = routes.parseTask(ledger, id);
    const field = name => routes.splitComment(routes.value(section.text, name, '-')).value;
    const status = field('status');
    const deps = csv(field('deps'));
    const files = csv(field('files'));
    const attempts = field('attempts') === '-' ? 0 : Number(field('attempts'));
    if (!statuses.has(status) || !['low', 'medium', 'high'].includes(risk) || !Number.isSafeInteger(attempts) || attempts < 0
      || deps.some(dep => dep === id || !ids.includes(dep)) || !files.length || files.some(file => !safePath(file))) {
      throw new Error('invalid status, risk, dependencies, attempts, or file allowlist in ' + id);
    }
    return { id, deps, files, status, attempts, body: section.text, candidate: field('codex-candidate'),
      base: field('codex-base'), approved: field('codex-approved') };
  });
}

function safePath(file) {
  const parts = file.replace(/\/$/, '').split('/');
  return !/[\\\x00-\x1f]/.test(file) && parts.every(part => part && part !== '.' && part !== '..'
    && !['.git', '.codex', '.agents'].includes(part.toLowerCase()));
}

function permits(rule, file) {
  return rule.endsWith('/') ? file.startsWith(rule) : file === rule;
}

function updateTask(ledger, id, fields) {
  const section = routes.taskSection(ledger, id);
  let text = section.text;
  for (const [key, value] of Object.entries(fields)) {
    const pattern = new RegExp('^- ' + key + ':[^\\r\\n]*', 'm');
    const line = '- ' + key + ': ' + value;
    text = pattern.test(text) ? text.replace(pattern, () => line)
      : text.replace(/^- status:[^\r\n]*/m, match => match + '\n' + line);
  }
  const header = ledger.slice(0, section.start).replace(
    new RegExp('^(\\|\\s*' + id + '\\s*\\|.*\\|)\\s*[^|]+\\|[ \\t]*$', 'm'),
    (_, prefix) => prefix + ' ' + fields.status + ' |',
  );
  return header + text + ledger.slice(section.end);
}

function changedPaths(root) {
  const tracked = git(root, ['diff', '--name-only', '--no-renames', '-z', 'HEAD']).stdout;
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']).stdout;
  return [...new Set((tracked + untracked).split('\0').filter(Boolean))];
}

function allowedChanges(root, task) {
  const files = changedPaths(root);
  const outside = files.filter(file => !task.files.some(rule => permits(rule, file)));
  if (outside.length) throw new Error('changes outside ' + task.id + ' allowlist: ' + outside.join(', '));
  if (!files.length) throw new Error(task.id + ' produced no changes to checkpoint');
  if (git(root, ['diff', '--cached', '--quiet'], { allowFail: true }).status !== 0) {
    throw new Error('unexpected staged content; inspect the worktree before resuming');
  }
  return files;
}

function featurePlan(ctx, name) {
  const directory = path.join(ctx.home, 'var', 'specs', ctx.repo);
  const spec = path.join(directory, name + '.md');
  const ledger = path.join(directory, name + '.tasks.md');
  const status = path.join(ctx.home, 'var', 'dispatch', ctx.repo, name + '.md');
  const root = path.join(path.dirname(ctx.root), path.basename(ctx.root) + '-worktrees', name);
  const branch = 'feat/' + name;
  const baseSha = fs.existsSync(status) ? routes.value(readDocument(status), 'base_commit', ctx.baseSha) : ctx.baseSha;
  if (!/^[0-9a-f]{40,64}$/.test(baseSha)) throw new Error('invalid recorded base commit for ' + name);
  const specText = readDocument(spec);
  const ledgerText = readDocument(ledger);
  const all = tasksIn(ledgerText);
  return { name, root, branch, spec, ledger, status, baseSha, specText, all };
}

function writeStatus(plan, state, notes, task) {
  const lines = ['# Codex dispatch ' + plan.name, 'host: codex', 'state: ' + state,
    'worktree: ' + plan.root, 'branch: ' + plan.branch, 'base_commit: ' + plan.baseSha, 'updated: ' + new Date().toISOString(),
    'last_commit: ' + git(plan.root, ['rev-parse', 'HEAD'], { allowFail: true }).stdout.trim(),
    'tasks: ' + tasksIn(readDocument(plan.ledger)).map(item => item.id + '=' + item.status).join(', '),
    'next_human_action: ' + (notes || '-').replace(/[\r\n]+/g, ' '), 'active_task: ' + (task || '-')];
  writeAtomic(plan.status, lines.join('\n') + '\n');
  const ledger = readDocument(plan.ledger);
  const headerAt = ledger.search(/^## T[1-9][0-9]*:/m);
  const header = ledger.slice(0, headerAt);
  const statusLine = 'status: ' + (state === 'stopped' ? 'needs_human' : state);
  const next = /^status:.*$/m.test(header) ? header.replace(/^status:.*$/m, statusLine) : statusLine + '\n' + header;
  if (next !== header) writeAtomic(plan.ledger, next + ledger.slice(headerAt));
}

function ensureWorktree(ctx, plan) {
  if (fs.existsSync(plan.root)) {
    if (!fs.existsSync(plan.status) || !/^host: codex$/m.test(readDocument(plan.status))
      || git(plan.root, ['symbolic-ref', '--short', 'HEAD']).stdout.trim() !== plan.branch
      || git(plan.root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim()
        !== git(ctx.root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim()) {
      throw new Error('existing worktree is not owned by this Codex dispatch: ' + plan.root);
    }
    return;
  }
  if (fs.existsSync(plan.status) || git(ctx.root, ['show-ref', '--verify', '--quiet', 'refs/heads/' + plan.branch], { allowFail: true }).status === 0) {
    throw new Error('existing branch or dispatch state without a matching worktree: ' + plan.branch);
  }
  fs.mkdirSync(path.dirname(plan.root), { recursive: true });
  git(ctx.root, ['worktree', 'add', '--quiet', '-b', plan.branch, plan.root, plan.baseSha]);
}

function checkpoint(plan, task, before, files) {
  if (!sameTree(before, stamp(plan.root))) throw new Error('tree changed before checkpoint');
  try {
    git(plan.root, ['--literal-pathspecs', 'add', '--all', '--', ...files]);
    const staged = git(plan.root, ['write-tree']).stdout.trim();
    if (staged !== before.wtree) {
      throw new Error('staged tree differs from verified tree (' + staged.slice(0, 7) + ' vs ' + before.wtree.slice(0, 7) + ')');
    }
    const token = plan.name + '/' + task.id;
    return rounds.commitWithTreeGuard(plan.root, plan.branch, before, 'rstaff ' + token + '\n\nrstaff-task: ' + token + '\n');
  } catch (error) {
    // The index matched HEAD before staging. Put it back so the edits can be resumed.
    if (git(plan.root, ['rev-parse', 'HEAD']).stdout.trim() === before.head) git(plan.root, ['reset', '--quiet']);
    throw error;
  }
}

function saveLedger(plan, previous, next) {
  if (readDocument(plan.ledger) !== previous) throw new Error('ledger changed during dispatch; inspect before resuming');
  if (next !== previous) writeAtomic(plan.ledger, next);
}

const cleared = { 'codex-candidate': '-', 'codex-base': '-', 'codex-approved': '-' };

function reconcile(plan) {
  let ledger = readDocument(plan.ledger);
  const previous = ledger;
  const history = git(plan.root, ['log', '--format=%H%x00%(trailers:key=rstaff-task,valueonly)%x00', plan.baseSha + '..HEAD']).stdout.split('\0');
  const committed = new Map();
  for (let i = 0; i + 1 < history.length; i += 2) {
    const token = history[i + 1].trim();
    if (token.startsWith(plan.name + '/')) committed.set(token.slice(plan.name.length + 1), history[i].trim());
  }
  for (const task of tasksIn(ledger)) {
    if (task.status === 'in_progress' && committed.has(task.id)) {
      // The trailer only names the task. Accept the commit if it is exactly the
      // tree that passed the gates, on the commit the task started from.
      const commit = committed.get(task.id);
      const actual = git(plan.root, ['show', '-s', '--format=%T %P', commit]).stdout.trim();
      if (task.approved === '-' || actual !== task.approved + ' ' + task.base) {
        throw new Error('commit ' + commit.slice(0, 7) + ' claims ' + task.id + ' but is not the checkpoint that passed its gates');
      }
      ledger = updateTask(ledger, task.id, { status: 'done', commit, ...cleared });
    }
  }
  saveLedger(plan, previous, ledger);
  return ledger;
}

async function runFeature(ctx, plan, options, shared) {
  const lock = plan.status + '.lock';
  const limits = { ...shared, lock };
  return locked(lock, async () => {
    if (fs.existsSync(limits.stop)) return { feature: plan.name, state: 'stopped', reason: 'stop file present' };
    if (rounds.read(ctx.home, ctx.repo, plan.branch).tripped) throw new Error('whole-branch review breaker is tripped for ' + plan.branch);
    ensureWorktree(ctx, plan);
    const featureCtx = { ...ctx, root: plan.root, branch: plan.branch };
    writeStatus(plan, 'building');
    try {
      for (;;) {
        if (fs.existsSync(limits.stop) || Date.now() >= limits.deadline) {
          writeStatus(plan, 'stopped', 'stop file or time limit reached');
          return { feature: plan.name, state: 'stopped', worktree: plan.root };
        }
        let ledger = reconcile(plan);
        let saved = ledger;
        const all = tasksIn(ledger);
        if (all.every(item => item.status === 'done')) {
          writeStatus(plan, 'ready_for_review', 'run independent whole-branch review');
          return { feature: plan.name, state: 'ready_for_review', worktree: plan.root };
        }
        const task = all.find(item => item.status === 'in_progress')
          || all.find(item => item.status === 'pending' && item.deps.every(dep => all.some(row => row.id === dep && row.status === 'done')));
        if (!task) throw new Error('no runnable tasks; inspect dependencies and parked tasks');
        if (!task.deps.every(dep => all.some(row => row.id === dep && row.status === 'done'))) {
          throw new Error(task.id + ' has unfinished dependencies');
        }
        const resolved = routes.resolveTask(ledger, task.id, { codexAvailable: true, quotaBrake: routes.readQuotaBrake({ home: ctx.home }) });
        if (resolved.impl !== 'codex') throw new Error(task.id + ' routes to ' + resolved.impl + '; use its configured host or set impl: codex in the plan');
        if (!resolved.reused) ledger = routes.persistRoute(ledger, task.id, resolved);
        const route = routes.requireRoute(ledger, task.id);
        const start = stamp(plan.root);
        if (task.base !== '-' && start.head !== task.base) {
          throw new Error('HEAD moved since ' + task.id + ' started; inspect the worktree and restore ' + task.base.slice(0, 7));
        }
        // An interrupted or rejected writer leaves edits but no saved candidate.
        const adopt = task.candidate === '-' && task.status === 'in_progress' && start.dirty > 0 && options['resume-edits'];
        if (task.candidate === '-' && !adopt) {
          if (start.dirty) throw new Error(task.id + ' needs human inspection before retry; keep the edits with --resume-edits or remove them');
          if (task.attempts >= 3) throw new Error(task.id + ' needs human inspection before retry');
          const attempt = task.attempts + 1;
          const writerHead = start.head;
          ledger = updateTask(ledger, task.id, { status: 'in_progress', attempts: attempt, 'codex-base': writerHead });
          saveLedger(plan, saved, ledger);
          saved = ledger;
          await runCodex({ cwd: plan.root, mode: 'execute', model: route.writerModel,
            reasoningEffort: route.writerEffort, ...limits, prompt: [
              'Implement only this task in the supplied Git worktree. Edit only its declared files.',
              'Do not commit, push, contact external systems or modify rstaff state.',
              'The dispatcher runs verification and independent review. Stop after applying and inspecting your local edits.',
              'Task:\n' + task.body, 'Acceptance spec:\n' + plan.specText,
            ].join('\n\n') });
          if (stamp(plan.root).head !== writerHead) throw new Error('writer moved the checkpoint HEAD');
          allowedChanges(plan.root, task);
          ledger = updateTask(ledger, task.id, { status: 'in_progress', 'codex-candidate': stamp(plan.root).wtree });
          saveLedger(plan, saved, ledger);
        } else {
          const edited = start.wtree;
          if (adopt) allowedChanges(plan.root, task);
          if (edited !== task.candidate) {
            if (!options['resume-edits']) throw new Error('saved candidate changed; inspect the worktree, then pass --resume-edits to re-review');
            ledger = updateTask(ledger, task.id, { status: 'in_progress', review: '-', 'codex-candidate': edited, 'codex-approved': '-' });
          }
          saveLedger(plan, saved, ledger);
        }
        saved = ledger;
        const before = stamp(plan.root);
        const files = allowedChanges(plan.root, task);
        const check = await verifyTree(featureCtx, before, limits);
        if (!check.pass) throw new Error(task.id + ' verify failed (exit ' + check.exitCode + ')');
        let review = 'skipped(class:' + routes.parseTask(ledger, task.id).class + ')';
        if (route.reviewRequired) {
          if (!options['codex-review']) throw new Error(task.id + ' awaits ' + route.reviewer + ' review or an explicit --codex-review run');
          const result = await freshReview(featureCtx, {
            before, spec: plan.specText, task: task.body, check,
            model: route.writerModel, reasoningEffort: route.writerEffort, ...limits,
          });
          rounds.record(ctx.home, ctx.repo, plan.branch, {
            mode: 'task', verdict: result.verdict, p0: result.p0, p1: result.p1,
            label: ctx.repo + '/' + plan.name + '/' + task.id,
            attempt: tasksIn(ledger).find(item => item.id === task.id).attempts,
          }, { cwd: plan.root, expectedTree: before });
          if (result.verdict !== 'pass') {
            writeAtomic(plan.status + '.review.json', JSON.stringify({ task: task.id, tree: before.wtree, ...result }, null, 2) + '\n');
            throw new Error(task.id + ' blocked by fresh Codex review; see ' + plan.status + '.review.json');
          }
          review = 'spec:PASS quality:PASS (fresh Codex, explicit host override)';
        }
        if (fs.existsSync(limits.stop) || Date.now() >= limits.deadline) throw new Error('stopped before checkpoint');
        const reviewed = updateTask(ledger, task.id,
          { status: 'in_progress', review, 'codex-base': before.head, 'codex-approved': before.wtree });
        saveLedger(plan, saved, reviewed);
        const commit = checkpoint(plan, task, before, files);
        saveLedger(plan, reviewed, updateTask(reviewed, task.id,
          { status: 'done', commit, review, ...cleared }));
        writeStatus(plan, 'building', null, task.id);
      }
    } catch (error) {
      const state = fs.existsSync(limits.stop) || Date.now() >= limits.deadline ? 'stopped' : 'needs_human';
      writeStatus(plan, state, error.message);
      return { feature: plan.name, state, reason: error.message, worktree: plan.root };
    }
  });
}

async function dispatch(features, options) {
  if (!features.length || features.length > 3 || new Set(features).size !== features.length
    || features.some(feature => !slugPattern.test(feature))) throw new Error('supply one to three unique feature slugs');
  const ctx = context(process.cwd(), options.base);
  if (ctx.root !== ctx.primary) throw new Error('start dispatch from the primary product checkout');
  if (!fs.existsSync(path.join(ctx.home, 'rstaff.json'))) throw new Error('dispatch requires an initialized rstaff control repo with rstaff.json');
  const plans = features.map(name => featurePlan(ctx, name));
  const unions = plans.map(plan => plan.all.flatMap(task => task.files));
  for (let i = 0; i < unions.length; i++) {
    if (unions.slice(0, i).some(other => other.some(a => unions[i].some(b =>
      permits(a, b) || permits(b, a) || a.replace(/\/$/, '') === b.replace(/\/$/, ''))))) {
      throw new Error('feature file allowlists overlap; dispatch these features serially');
    }
  }
  if (!options.run) return plans.map(({ name, root, branch, spec, ledger }) => ({ feature: name, worktree: root, branch, spec, ledger, state: 'planned' }));
  if (!hasIdentity(ctx.root)) throw new Error('configure a personal Git committer identity before dispatch');
  const limits = { deadline: Date.now() + options.timeout * 1000, stop: path.join(ctx.home, 'var', '.STOP') };
  const results = await Promise.allSettled(plans.map(plan => runFeature(ctx, plan, options, limits)));
  return results.map((item, index) => item.status === 'fulfilled' ? item.value
    : { feature: plans[index].name, state: 'needs_human', reason: item.reason.message });
}

module.exports = { dispatch, tasksIn, updateTask };
