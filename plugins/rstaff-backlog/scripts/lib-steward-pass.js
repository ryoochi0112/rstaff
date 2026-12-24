#!/usr/bin/env node
// The backlog steward's always-on pass: run by the SessionStart hook and by a
// prompt that says "merged". Deterministic, no model calls, bounded in time.
//   1. Ask gh, in parallel and inside GH_BUDGET_MS, for each managed repo's PRs
//      merged since its last pass. A PR resolves a ticket only when it merged
//      into the repo's default branch, and only through a body line
//      "Closes <ID>" (or Fixes, Resolves); a title or a passing mention never
//      does. A repo's first pass looks back BACKFILL_DAYS.
//   2. Close those tickets through lib-prune's receipt check, then lib-roadmap
//      apply. The store under var/store/ is never committed: every edit is checked
//      against the hash of the text it was planned on, and journaled for undo.
//      Until the store is migrated (lib-backlog storeProblem), the pass is
//      silent and edits nothing.
//   3. Render at most 3 lines: what changed, then the session plan. The plan's
//      ready build tickets share one paste line; a ticket an open PR already
//      closes is being built and gets none.
// Judgment work (scoring, roadmap rewrite, prune) stays in the backlog-steward
// skill; the summary only offers it.
//   node lib-steward-pass.js [--cwd <dir>] [--json]
'use strict';
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const lib = require(path.join(__dirname, '..', 'hooks', 'lib.js'));
const S = require('./lib-state.js');
const R = require('./lib-roadmap.js');
const P = require('./lib-prune.js');
const J = require('./lib-journal.js');
const { locate } = require('./locate.js');
const B = require(path.join(locate('rstaff'), 'scripts', 'lib-backlog.js'));
const fs = lib.fs;

// The hook timeout in hooks.json is 10 s. gh gets GH_BUDGET_MS of it; a repo's
// write phase starts only while WRITE_RESERVE_MS remain before PASS_BUDGET_MS.
const GH_BUDGET_MS = 4000;
const PASS_BUDGET_MS = 8000;
const WRITE_RESERVE_MS = 2500;
const GIT_TIMEOUT_MS = 2000;
const LOCK_STALE_MS = 60000;
const GH_PAGE = 100;
const MAX_LINES = 3;
const LINE_WIDTH = 120;
const REASON_WIDTH = 40;
const LIST_ITEMS = 3;
// The first pass of a repo looks back this far. A ticket already closed is
// skipped; one reopened by hand can be closed again (journaled, so undo works).
const BACKFILL_DAYS = 7;
const ID = '[A-Za-z]+-\\d+';
const CLOSES = new RegExp(`^(?:closes|fixes|resolves):?[ \\t]+(${ID}(?:[ \\t]*,[ \\t]*${ID})*)[ \\t]*$`, 'gim');

// The IDs a PR body marks as resolved, one "Closes <ID>, <ID>" line at a time,
// upper-cased: lib-backlog keeps ticket IDs unique ignoring case.
function closesIn(body) {
  return [...String(body || '').matchAll(CLOSES)].flatMap((m) => m[1].split(',').map((id) => id.trim().toUpperCase()));
}

const gitEnv = () => ({ ...process.env, GIT_TERMINAL_PROMPT: '0' });
function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, env: gitEnv() });
  return { ok: r.status === 0, out: String(r.stdout || '').trim() };
}

function real(dir) {
  try { return fs.realpathSync(dir); } catch (_) { return path.resolve(dir); }
}

// Managed repos that have a backlog, keyed by the backlog token, and the one
// the session is in: the deepest profile **Repo:** path that holds cwd, else the
// cwd directory name, as session-start.js matches profiles/<slug(cwd)>.md.
function managedRepos(home, cwd) {
  const seen = new Map();
  const hasBacklog = (token) => fs.existsSync(B.backlogFile(home, token));
  for (const repo of S.collectRepos(home)) {
    if (seen.has(repo.slug) || !hasBacklog(repo.slug)) continue;
    seen.set(repo.slug, { token: repo.slug, path: real(repo.path) });
  }
  const inside = (dir) => cwd === dir || cwd.startsWith(dir + path.sep);
  let current = [...seen.values()].filter((repo) => inside(repo.path))
    .sort((a, b) => b.path.length - a.path.length)[0] || null;
  const byName = lib.slug(cwd);
  if (!current && hasBacklog(byName)) {
    current = seen.get(byName) || { token: byName, path: cwd };
    seen.set(byName, current);
  }
  // The current repo goes first, so it is never the one that runs out of time.
  return { repos: [...seen.values()].sort((a, b) => (b === current) - (a === current)), current };
}

function githubSlug(repoPath) {
  if (!fs.existsSync(repoPath)) return null;
  const remote = git(repoPath, ['remote', 'get-url', 'origin']);
  const m = remote.ok && remote.out.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

// ---- state: one file per repo, so repos never share a write target ----------
function stateFile(home, token) { return path.join(home, 'var', 'steward', `${token}.json`); }
function readState(home, token) {
  try { return JSON.parse(fs.readFileSync(stateFile(home, token), 'utf8')); } catch (_) { return null; }
}
function writeState(home, token, state) {
  const file = stateFile(home, token);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(`${file}.tmp`, file);
}
function sinceDate(state) {
  return new Date(Date.parse(state.lastPass) - 86400000).toISOString().slice(0, 10);
}
// Only PRs merged after the repo's start count, and each PR only once.
function fresh(state, prs) {
  const start = Date.parse(state.start);
  return prs.filter((pr) => pr && pr.url && !state.seen[pr.url] && Date.parse(pr.mergedAt) >= start);
}
// partial holds, per PR still to retry, the tickets the pass already counted for
// it, so the retry never closes again one a person reopened. A handled PR drops out.
function withPartial(state, retried, handled) {
  const partial = { ...state.partial };
  for (const pr of retried) if (pr.ids.length) partial[pr.url] = pr.ids;
  for (const url of Object.keys(handled)) delete partial[url];
  const { partial: _, ...rest } = state;
  return Object.keys(partial).length ? { ...rest, partial } : rest;
}

// ---- gh: every repo at once, one deadline for all ------------------------------
// Run a command until it exits or the deadline passes; never rejects.
function runUntil(cmd, args, deadline) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], env: gitEnv() }); } catch (_) { resolve({ error: `${cmd} not found` }); return; }
    let out = '';
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} done({ error: 'timeout' }); },
      Math.max(0, deadline - Date.now()));
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('error', (e) => done({ error: e.code === 'ENOENT' ? `${cmd} not found` : `${cmd} failed` }));
    child.on('close', (code) => done(code === 0 ? { out } : { error: `${cmd} failed` }));
  });
}

// gh answers newest-created first, at most GH_PAGE PRs; a PR opened early can
// merge late, so pages follow creation time. A full page asks again for the PRs
// opened up to its oldest one, until a page comes back short or adds nothing.
// When the walk stops early, the PRs it got are used and cut names the creation
// time before which merged PRs were not checked. Given opened, the walk resumes
// there, so a first page gh refuses leaves that cut in place.
async function ghMerged(slug, since, deadline, opened = '') {
  const byUrl = new Map();
  for (;;) {
    const r = await runUntil('gh', ['pr', 'list', '-R', slug, '--state', 'merged',
      '--search', `merged:>=${since}${opened && ` created:<=${opened}`}`,
      '--json', 'number,url,title,body,createdAt,mergedAt,baseRefName', '--limit', String(GH_PAGE)], deadline);
    let page = null;
    try { page = r.error ? null : JSON.parse(r.out); } catch (_) {}
    if (!Array.isArray(page)) return opened ? { prs: [...byUrl.values()], cut: opened } : { error: r.error || 'gh failed' };
    const before = byUrl.size;
    for (const pr of page) if (pr && pr.url && !byUrl.has(pr.url)) byUrl.set(pr.url, pr);
    if (page.length < GH_PAGE) return { prs: [...byUrl.values()] };
    opened = page.map((pr) => pr.createdAt).sort()[0];
    if (byUrl.size === before) return { prs: [...byUrl.values()], cut: opened };
  }
}

// The repo's default branch. A stacked PR merged into its parent's branch puts
// no code there, so only a PR merged into this branch closes a ticket. An empty
// repo's is "", which no PR is merged into.
async function ghTrunk(slug, deadline) {
  const r = await runUntil('gh', ['repo', 'view', slug, '--json', 'defaultBranchRef'], deadline);
  const name = r.error ? null : P.defaultBranch(r.out);
  return name === null ? { error: r.error || 'gh failed' } : { name };
}

// IDs the open PRs (drafts included) mark as resolved: tickets a run is already
// building. It only reads, so it runs whether or not this pass holds the lock.
async function ghBuilding(slug, deadline) {
  const r = await runUntil('gh', ['pr', 'list', '-R', slug, '--state', 'open',
    '--json', 'body', '--limit', String(GH_PAGE)], deadline);
  let page = null;
  try { page = r.error ? null : JSON.parse(r.out); } catch (_) {}
  return Array.isArray(page) ? { ids: new Set(page.flatMap((pr) => closesIn(pr && pr.body))) } : { error: r.error || 'gh failed' };
}

// ---- lock: one pass writes at a time; a crashed pass's lock goes stale -------
// A stale lock is moved aside by an atomic rename, then checked to be the one
// that was judged stale; a fresh lock grabbed by mistake is put back.
function takeLock(home) {
  const dir = path.join(home, 'var', 'steward', 'lock');
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try { fs.mkdirSync(dir); return () => fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {
      if (e.code !== 'EEXIST') return null;
      let stat;
      try { stat = fs.statSync(dir); } catch (_) { continue; }
      if (Date.now() - stat.mtimeMs < LOCK_STALE_MS) return null;
      const aside = `${dir}.stale-${process.pid}-${Date.now()}`;
      try { fs.renameSync(dir, aside); } catch (_) { continue; }
      if (fs.statSync(aside).ino !== stat.ino) {
        try { fs.renameSync(aside, dir); } catch (_) {}
        return null;
      }
      fs.rmSync(aside, { recursive: true, force: true });
    }
  }
  return null;
}

// A roadmap file with no repo-status line is active; a parked or retired one is not.
const isActive = (roadmap) => Boolean(roadmap) && !(roadmap.repoStatus && roadmap.repoStatus.state !== 'active');

// ---- one repo's write phase ----------------------------------------------------
// The pass writes var/store/backlog/<token>.md only, through lib-backlog. Every
// write is checked against the hash of the text the pass planned on; when someone
// else wrote the file meanwhile (code ECHANGED) the pass stops on that file and
// names it. Every edit is journaled under the pass's journal id. outcomes holds,
// per PR the pass reached, the tickets it counts for that PR (closed by it now or
// earlier, or already closed in the text it read); a PR is done once every ticket
// it names is counted, so a ticket that text lacked keeps its PR for the retry.
function stewardRepo(home, repo, prs, journal) {
  const file = B.backlogFile(home, repo.token);
  const rel = path.relative(home, file);
  const text = fs.readFileSync(file, 'utf8');
  const tickets = B.parse(text).tickets.map((ticket) => ({ ...ticket, repo: lib.slug(repo.token) }));
  // Keyed by upper-cased ID, as closesIn returns them; the value is the stored ID.
  const live = new Map(tickets.filter((ticket) => !R.TERMINAL.has(ticket.status)).map((ticket) => [ticket.id.toUpperCase(), ticket.id]));
  const partial = (repo.state && repo.state.partial) || {};
  const merged = new Set(prs.map((pr) => pr.url));
  const ctx = { roadmap: R.readRoadmap(home, repo.token), tickets, prState: (url) => (merged.has(url) ? 'MERGED' : ''),
    expect: B.contentHash(text), journal };
  const closed = [];
  // A close that throws (lib-backlog validates the whole file, so one malformed
  // sibling ticket refuses every close) is reported, and its PR stays unseen.
  const failed = [];
  const outcomes = [];
  const known = new Set(tickets.map((ticket) => ticket.id.toUpperCase()));
  const changed = (priSet = 0) => ({ skipped: `${rel} (edited during the pass)`, outcomes, closed, failed, priSet,
    journal: closed.length || priSet ? journal.id : null });
  for (const pr of prs) {
    const names = [...new Set(closesIn(pr.body))];
    const ids = new Set((partial[pr.url] || []).map((id) => id.toUpperCase()));
    const outcome = { url: pr.url, mergedAt: pr.mergedAt, ids: [], done: false };
    outcomes.push(outcome);
    const settle = () => Object.assign(outcome, { ids: [...ids], done: names.every((named) => ids.has(named)) });
    for (const named of names) {
      if (ids.has(named)) continue;
      const id = live.get(named);
      if (!id) { if (known.has(named)) ids.add(named); continue; }
      try {
        P.closeWithReceipt(home, repo.token, id, pr.url, ctx);
        live.delete(named);
        ids.add(named);
        closed.push({ id, number: pr.number, url: pr.url });
      } catch (e) {
        if (e.code === 'ECHANGED') { settle(); return changed(); }
        const reason = String(e.message).replace(/^refusing to (close \S+|write an invalid backlog): /, '');
        failed.push({ id, url: pr.url, reason: clip(reason, REASON_WIDTH) });
      }
    }
    settle();
  }
  let priSet = 0;
  const roadmap = ctx.roadmap;
  if (isActive(roadmap)) {
    try { priSet = R.applyRoadmap(home, repo.token, { journal, expect: ctx.expect }).applied.length; } catch (e) {
      if (e.code === 'ECHANGED') return changed((e.applied || []).length);
    }
  }
  return { outcomes, closed, failed, priSet, journal: closed.length || priSet ? journal.id : null };
}

// ---- session plan ----------------------------------------------------------------
// Ready as lib-roadmap's floor counts it: open, and every dep in the backlog and done.
function ready(ticket, byId) {
  if (ticket.status !== 'open') return false;
  return String(ticket.deps || '').split(/[\s,;]+/).filter((dep) => dep && dep !== '-')
    .every((dep) => byId.has(dep) && byId.get(dep).status === 'done');
}

// The staffing skill's paste line for a step's ready build tickets: one line
// for all of them. Ready tickets have every dep done, so none waits on another.
function buildLine(tickets, repo, home) {
  const eng = locate('rstaff-engineer') || '<ENG>';
  const file = B.backlogFile(home, repo);
  if (tickets.length === 1) {
    return `/pstack:poteto-mode Build ${tickets[0].id} from ${file}: ${tickets[0].title}. `
      + `Follow ${eng}/rules/pstack-precedence.md. Stop at a draft PR.`;
  }
  return `/pstack:poteto-mode Build ${tickets.map((t) => t.id).join(', ')} from ${file} in this order, `
    + `one draft PR per ticket, each with its own Closes line: ${tickets.map((t) => `${t.id}: ${t.title}`).join('; ')}. `
    + 'Base a ticket\'s PR on another ticket\'s branch only when it depends on that ticket. '
    + `Follow ${eng}/rules/pstack-precedence.md. Stop at the draft PRs, and name the blocker of any ticket you cannot finish.`;
}

// The staffing table in rstaff-pm's staffing skill, one row per route but build.
function staffed(ticket, repo) {
  const title = ticket.title;
  // The title rides in the command where the skill takes one, else beside the ID.
  let line = {
    spec: `${ticket.id} ${title} → /rstaff-pm:spec ${ticket.id}`,
    plan: `${ticket.id} → /rstaff-engineer:research ${ticket.id}: ${title}`,
    experiment: `${ticket.id} → /rstaff-ai:experiment ${repo} --hypothesis "${title.replace(/"/g, "'")}"`,
  }[ticket.route];
  if (!line && /Staffed:\s*\/?rstaff-delegation:write/.test(ticket.context || '')) {
    line = `${ticket.id} → /rstaff-delegation:write ${ticket.id}: ${title}`;
  }
  return clip(line || `${ticket.id} ${title} → you (route none)`);
}

// Cuts between whole characters as a reader sees them, so an emoji built from
// several code points shows whole or not at all.
function clip(text, width = LINE_WIDTH) {
  if (text.length <= width) return text;
  let kept = '';
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (kept.length + segment.length > width - 1) break;
    kept += segment;
  }
  return `${kept}…`;
}
function list(items) {
  return items.length > LIST_ITEMS ? `${items.slice(0, LIST_ITEMS).join(', ')} +${items.length - LIST_ITEMS}` : items.join(', ');
}

// What the current repo's roadmap says to do next, or why the skill is needed.
function plan(home, repo, now, building) {
  const result = R.checkRoadmap(home, repo.token);
  if (!result.roadmap) return { offer: 'no roadmap yet' };
  const roadmap = result.roadmap;
  if (!isActive(roadmap)) return {};
  if (result.problems.length) return { offer: `the roadmap has ${result.problems.length} problem(s)` };
  if (result.current < 0) return { offer: 'every roadmap step is done' };
  const step = roadmap.steps[result.current];
  const tickets = B.readBacklog(home, repo.token).tickets;
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const readyHere = step.entries.map((entry) => byId.get(entry.id)).filter((ticket) => ticket && ready(ticket, byId));
  const todo = readyHere.filter((ticket) => !(building && building.has(ticket.id.toUpperCase())));
  const builds = todo.filter((ticket) => ticket.route === 'build');
  // The build line stands where the step's first ready build ticket does; go is its index.
  const shown = todo.filter((ticket) => ticket.route !== 'build' || ticket === builds[0]);
  const items = shown.map((ticket) => (ticket.route === 'build' ? buildLine(builds, repo.token, home) : staffed(ticket, repo.token)));
  const out = { step: `step ${result.current + 1}: ${step.title}`, items, go: shown.indexOf(builds[0]) };
  // The roadmap's age is its file's: no git history holds it.
  let age = 0;
  try { age = (now - fs.statSync(B.roadmapFile(home, repo.token)).mtimeMs) / 86400000; } catch (_) {}
  if (age > roadmap.staleAfterDays) out.offer = `the roadmap is ${Math.floor(age)} days old`;
  else if (result.warnings.length) out.offer = `the roadmap has ${result.warnings.length} warning(s)`;
  else if (!items.length && readyHere.length) out.status = `${readyHere.length} ready in open PRs`;
  else if (!items.length) out.offer = `nothing in ${out.step} is ready`;
  return out;
}

// ---- the pass ------------------------------------------------------------------
async function runPass({ cwd, home, now = Date.now() }) {
  if (!home || !fs.existsSync(path.join(home, 'rstaff.json'))) return { lines: [] };
  // Session start names an unmigrated store once; the steward stays silent and edits nothing.
  if (B.storeProblem(home)) return { lines: [] };
  const { repos, current } = managedRepos(home, real(cwd));
  if (!current) return { lines: [] };
  const notes = [];
  const results = [];
  const start = Date.now();
  const ownSlug = githubSlug(current.path);
  const askOpen = () => (ownSlug ? ghBuilding(ownSlug, start + GH_BUDGET_MS) : {});
  // Without an active roadmap there is no plan to leave a ticket out of. Any other
  // reason for no build line can change in this pass, so the query still runs.
  const asking = isActive(R.readRoadmap(home, current.token)) ? askOpen() : null;
  const release = takeLock(home);
  if (!release) notes.push('another session is updating the backlog');
  const journal = { id: J.newId(now), by: 'steward-pass' };
  try {
    if (release) {
      const stamp = new Date(now).toISOString();
      const targets = repos.map((repo) => ({ ...repo, slug: githubSlug(repo.path), state: readState(home, repo.token) }));
      const deadline = Date.now() + GH_BUDGET_MS;
      const backfill = new Date(now - BACKFILL_DAYS * 86400000).toISOString();
      for (const repo of targets) {
        repo.first = !repo.state;
        repo.state = repo.state || { start: backfill, lastPass: backfill, seen: {} };
      }
      // A walk an earlier pass cut short resumes beside the new one; cut covers
      // what either left unchecked.
      const answers = await Promise.all(targets.map(async (repo) => {
        if (!repo.slug) return { prs: null };
        const since = sinceDate(repo.state);
        const old = repo.state.cut;
        const [walk, resumed, trunk] = await Promise.all([ghMerged(repo.slug, since, deadline),
          old ? ghMerged(repo.slug, old.since, deadline, old.opened) : { prs: [] }, ghTrunk(repo.slug, deadline)]);
        if (walk.error) return walk;
        if (trunk.error) return trunk;
        const cuts = [walk.cut && { since, opened: walk.cut }, resumed.cut && { since: old.since, opened: resumed.cut }].filter(Boolean);
        const prs = [...new Map([...walk.prs, ...resumed.prs].map((pr) => [pr.url, pr])).values()]
          .filter((pr) => pr.baseRefName === trunk.name);
        return { prs, cut: cuts.length ? { since: cuts.map((c) => c.since).sort()[0], opened: cuts.map((c) => c.opened).sort().pop() } : null };
      }));
      const failed = new Map();
      for (const [i, repo] of targets.entries()) {
        const answer = answers[i];
        if (answer.error) failed.set(repo.token, answer.error);
        if (answer.cut) notes.push(`PRs opened ≤${answer.cut.opened.slice(0, 10)} unchecked${repo === targets[0] ? '' : ` in ${repo.token}`}: /rstaff-backlog:backlog-steward`);
        if (Date.now() - start > PASS_BUDGET_MS - WRITE_RESERVE_MS) { failed.set(repo.token, 'out of time'); continue; }
        const prs = answer.prs || [];
        const result = stewardRepo(home, repo, fresh(repo.state, prs), journal);
        results.push(result);
        if (result.skipped) {
          // The PRs the pass is done with count as seen, so a ticket a person
          // reopens stays open. Window and cut stay, so the rest are asked for again.
          const done = Object.fromEntries(result.outcomes.filter((pr) => pr.done).map((pr) => [pr.url, pr.mergedAt || '']));
          if (repo.first || result.outcomes.length) {
            writeState(home, repo.token, withPartial({ ...repo.state, seen: { ...repo.state.seen, ...done } },
              result.outcomes.filter((pr) => !pr.done), done));
          }
          continue;
        }
        // Without an answer a first pass records only its window, so the retry
        // looks back to the same start however long gh stays down.
        if (!answer.prs) { if (repo.first) writeState(home, repo.token, repo.state); continue; }
        // After a refused close the next pass asks gh from the same day as this
        // one (lastPass less a day), so it gets that PR again. An earlier day
        // would return PRs seen has forgotten, and close their tickets again.
        const asked = [sinceDate(repo.state), ...(repo.state.cut ? [repo.state.cut.since] : [])].sort()[0];
        const lastPass = result.failed.length ? new Date(Date.parse(asked) + 86400000).toISOString() : stamp;
        // seen holds every handled PR a next-pass query can still return: any
        // pass's PR merged on or after the earliest merged:>= bound it asks gh
        // for. A refused close stays out, so it is retried.
        const retry = new Set(result.failed.map((f) => f.url));
        const handled = Object.fromEntries(prs.filter((pr) => pr && pr.url && !retry.has(pr.url)).map((pr) => [pr.url, pr.mergedAt || '']));
        const bound = Date.parse([sinceDate({ lastPass }), ...(answer.cut ? [answer.cut.since] : [])].sort()[0]);
        const seen = Object.fromEntries(Object.entries({ ...repo.state.seen, ...handled })
          .filter(([url, at]) => (Number.isFinite(Date.parse(at)) ? Date.parse(at) >= bound : url in handled)));
        writeState(home, repo.token, withPartial({ start: repo.state.start, lastPass, seen, ...(answer.cut && { cut: answer.cut }),
          partial: repo.state.partial }, result.outcomes.filter((pr) => retry.has(pr.url)), handled));
      }
      if (failed.size) {
        const why = [...new Set(failed.values())].join(', ');
        notes.push(failed.size === targets.filter((repo) => repo.slug).length ? `merged PRs not checked (${why})`
          : `merged PRs not checked for ${list([...failed.keys()])} (${why})`);
      }
    }
  } finally { if (release) release(); }
  // Without an answer nothing is left out, and a summary with a build line says why
  // that line may repeat a ticket being built.
  let open = asking ? await asking : {};
  let next = plan(home, current, now, open.ids);
  // Another session made the roadmap active during the pass: ask in the time left.
  if (!asking && next.step) {
    open = await askOpen();
    next = plan(home, current, now, open.ids);
  }
  if (open.error && next.go >= 0) {
    // When no repo's merged PRs were checked either, one clause covers both.
    const all = notes.findIndex((note) => note.startsWith('merged PRs not checked ('));
    if (all >= 0) notes[all] = notes[all].replace(/^merged /, 'merged and open ');
    else notes.push(`open PRs not checked (${open.error})`);
  }
  const undo = results.some((r) => r.journal) ? journal.id : null;
  return { lines: render(results, notes, next, current.token, undo), results, notes, undo };
}

function render(results, notes, next, token, undo) {
  const closed = results.flatMap((r) => r.closed || []);
  const priSet = results.reduce((n, r) => n + (r.priSet || 0), 0);
  const skipped = results.map((r) => r.skipped).filter(Boolean);
  const failed = results.flatMap((r) => r.failed || []);
  const parts = [];
  // Most important first: what went unchecked, then what changed. A clipped line
  // loses the journal id or a refused close, never a note, a skip or the offer.
  parts.push(...notes);
  if (closed.length) parts.push(`closed ${list(closed.map((c) => `${c.id} (#${c.number})`))}`);
  if (skipped.length) parts.push(`skipped ${list(skipped)}`);
  if (next.offer) parts.push(`${next.offer}: /rstaff-backlog:backlog-steward`);
  if (next.status) parts.push(next.status);
  if (failed.length) parts.push(`could not close ${list(failed.map((f) => `${f.id} (${f.reason})`))}`);
  if (priSet) parts.push(`pri set ${priSet}`);
  const items = next.items || [];
  if (!parts.length && !items.length && !undo) return [];
  const where = next.step ? `${token}, ${next.step}` : token;
  const line = (at, text) => `rstaff steward (${at}): ${text}`;
  const full = (at) => line(at, parts.length ? parts.join(' · ') : 'no changes');
  // The journal id shows whole or not at all; the model always gets the undo command.
  const fitted = (at) => {
    const withUndo = line(at, [...parts, `undo ${undo}`].join(' · '));
    return undo && withUndo.length <= LINE_WIDTH ? withUndo : clip(full(at));
  };
  let head = fitted(where);
  // When notes would be clipped, the step title drops to its number and the notes
  // show whole, with "…" after them when more follows. The line passes the width
  // only when the notes and that mark need it: at most one character for the mark.
  if (notes.length && full(where).length > LINE_WIDTH) {
    const short = next.step ? `${token}, ${next.step.split(': ')[0]}` : token;
    const marked = line(short, notes.join(' · ') + (parts.length > notes.length ? '…' : ''));
    head = marked.length <= LINE_WIDTH ? fitted(short) : marked;
  }
  const kept = items.slice(0, MAX_LINES - 1);
  // Past the cap the build line takes the last kept slot.
  if (next.go >= kept.length) kept[kept.length - 1] = items[next.go];
  return [head, ...kept];
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--cwd');
  const cwd = at >= 0 ? argv[at + 1] : process.cwd();
  runPass({ cwd, home: lib.resolveHome(cwd) }).then((result) => {
    process.stdout.write(argv.includes('--json') ? JSON.stringify(result, null, 2) + '\n'
      : result.lines.map((line) => line + '\n').join(''));
  }, (e) => { process.stderr.write(`lib-steward-pass: ${e.message}\n`); process.exit(1); });
}

module.exports = { GH_BUDGET_MS, PASS_BUDGET_MS, MAX_LINES, LINE_WIDTH, closesIn, render, runPass };
