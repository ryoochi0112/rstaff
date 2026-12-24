#!/usr/bin/env node
// The backlog steward's prune pass. Every close carries one of four receipts,
// and the receipt decides the status. Which PR resolves a ticket and which
// tickets are duplicates is the model's call; this file only checks and applies.
//   node lib-prune.js status [--json]                                  # stored repo status per backlog
//   node lib-prune.js mark --repo <t> --as active|parked|retired [--date YYYY-MM-DD]
//   node lib-prune.js check --repo <t> [--today YYYY-MM-DD] [--json]   # retired and stale closes due
//   node lib-prune.js apply --repo <t> [--today YYYY-MM-DD] [--json]   # make those closes
//   node lib-prune.js close <ID> --repo <t> --resolution <receipt> [--today YYYY-MM-DD] [--json]
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require(path.join(__dirname, '..', 'hooks', 'lib.js'));
const R = require('./lib-roadmap.js');
const J = require('./lib-journal.js');
const B = require(path.join(require('./locate.js').locate('rstaff'), 'scripts', 'lib-backlog.js'));
const fs = lib.fs;

const RECEIPTS = [
  { kind: 'merged-pr', status: 'done', pattern: /^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+)$/ },
  { kind: 'retired', status: 'wontfix', pattern: /^repo retired (\d{4}-\d{2}-\d{2})$/ },
  { kind: 'duplicate', status: 'wontfix', pattern: /^duplicate of ([A-Za-z]+-\d+)$/ },
  { kind: 'stale', status: 'wontfix', pattern: /^no roadmap step since (\d{4}-\d{2}-\d{2})$/ },
];

function parseReceipt(resolution) {
  const text = String(resolution || '').trim();
  for (const receipt of RECEIPTS) {
    const match = text.match(receipt.pattern);
    if (match) return { kind: receipt.kind, status: receipt.status, value: match[1], resolution: text };
  }
  return null;
}

function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

// The last day a person touched a ticket: its touched field (lib-backlog's CLI
// and journal undo write it; steward writes never do), else the day it was filed.
function lastTouched(ticket) {
  return B.validDate(ticket.touched) && ticket.touched > ticket.filed ? ticket.touched : ticket.filed;
}

// Stale = open or blocked, in no roadmap step, no live ticket depends on it, and
// untouched for more than the roadmap's stale-after days. The clock starts at the
// latest of lastTouched, the roadmap's since date and the day the ticket last left
// a roadmap step (its off-roadmap date): a ticket has been off the roadmap only
// since then. Needs a sound roadmap with a since date for an active repo.
function staleCandidates(roadmap, tickets, today) {
  const none = (skipped) => ({ skipped, candidates: [] });
  if (!roadmap) return none('no roadmap');
  const state = roadmap.repoStatus && roadmap.repoStatus.state;
  if (state === 'parked' || state === 'retired') return none(`repo ${state}`);
  const plan = R.planRoadmap(roadmap, tickets);
  if (plan.problems.length) return none('the roadmap has problems (lib-roadmap check names them)');
  if (!roadmap.since) return none('the roadmap records no since date (lib-roadmap write stamps it)');
  const cutoff = addDays(today, -roadmap.staleAfterDays);
  const needed = new Set(tickets.filter((ticket) => !R.TERMINAL.has(ticket.status))
    .flatMap((ticket) => String(ticket.deps || '').split(/[\s,;]+/)));
  const candidates = tickets
    .filter((ticket) => (ticket.status === 'open' || ticket.status === 'blocked') && !plan.placement.has(ticket.id))
    .filter((ticket) => !needed.has(ticket.id))
    .map((ticket) => ({ id: ticket.id, since: [lastTouched(ticket), roadmap.since, roadmap.offRoadmap.get(ticket.id) || ''].sort()[2] }))
    .filter((candidate) => candidate.since < cutoff);
  return { skipped: null, candidates };
}

// Why this close must not happen, or null. ctx: { roadmap, tickets, today,
// prState(url): 'MERGED' only for a PR merged into its repo's default branch }.
function refusal(id, receipt, ctx) {
  if (!receipt) {
    return 'the resolution carries no receipt: use a merged PR URL, "repo retired <date>", '
      + '"duplicate of <ID>" or "no roadmap step since <date>"';
  }
  const byId = new Map(ctx.tickets.map((ticket) => [ticket.id, ticket]));
  const ticket = byId.get(id);
  if (!ticket) return `unknown ticket ${id}`;
  if (R.TERMINAL.has(ticket.status)) return `${id} is already ${ticket.status}`;
  if (receipt.kind === 'merged-pr') {
    const state = ctx.prState(receipt.value);
    return state === 'MERGED' ? null : `${receipt.value} is not a PR merged into the default branch (gh: ${state || 'no answer'})`;
  }
  if (receipt.kind === 'retired') {
    const status = ctx.roadmap && ctx.roadmap.repoStatus;
    if (!status || status.state !== 'retired') return 'the repo is not marked retired (lib-prune mark)';
    return status.date === receipt.value ? null : `the repo was marked retired on ${status.date}, not ${receipt.value}`;
  }
  if (receipt.kind === 'duplicate') {
    const kept = byId.get(receipt.value);
    if (receipt.value === id) return `${id} cannot be a duplicate of itself`;
    if (!kept) return `${receipt.value} is not in this backlog`;
    return R.TERMINAL.has(kept.status) ? `${receipt.value} is ${kept.status}; keep a live ticket` : null;
  }
  const stale = staleCandidates(ctx.roadmap, ctx.tickets, ctx.today);
  if (stale.skipped) return `no stale pass for this repo: ${stale.skipped}`;
  const candidate = stale.candidates.find((entry) => entry.id === id);
  if (!candidate) return `${id} is not stale: it is on the roadmap, in progress, or touched within ${ctx.roadmap.staleAfterDays} days`;
  return candidate.since === receipt.value ? null : `${id} is untouched since ${candidate.since}, not ${receipt.value}`;
}

// The default branch named by `gh repo view --json defaultBranchRef`, or null
// when gh gave no such answer. An empty repo has none yet: its name is "".
function defaultBranch(out) {
  let name = null;
  try { name = JSON.parse(out).defaultBranchRef.name; } catch (_) {}
  return typeof name === 'string' ? name : null;
}

// A stacked PR merged into its parent's branch puts no code on the default
// branch, so it reads as merged only when its base is that branch.
function ghPrState(url) {
  const gh = (args) => spawnSync('gh', args, { encoding: 'utf8' });
  const view = gh(['pr', 'view', url, '--json', 'state,baseRefName']);
  let pr = null;
  try { pr = view.status === 0 ? JSON.parse(view.stdout) : null; } catch (_) {}
  if (!pr || typeof pr.state !== 'string') return '';
  if (pr.state !== 'MERGED') return pr.state;
  const repo = gh(['repo', 'view', url.split('/').slice(3, 5).join('/'), '--json', 'defaultBranchRef']);
  const trunk = repo.status === 0 ? defaultBranch(repo.stdout) : null;
  if (trunk === null) return 'MERGED, default branch unknown';
  return pr.baseRefName === trunk ? 'MERGED' : `merged into ${pr.baseRefName}, not ${trunk}`;
}

// ctx.expect is the hash of the backlog text ctx.tickets came from: every write
// refuses (code ECHANGED) once someone else changed the file. ctx.journal names
// the journal id and writer every edit is recorded under.
function context(home, repo, today, by) {
  const text = lib.safeRead(B.backlogFile(home, repo));
  const tickets = B.parse(text).tickets.map((ticket) => ({ ...ticket, repo: lib.slug(repo) }));
  return { roadmap: R.readRoadmap(home, repo), tickets, today, prState: ghPrState,
    expect: B.contentHash(text), journal: { id: J.newId(), by } };
}

// One steward write to a ticket: hash-checked, and journaled right before the
// file is replaced, so a crash never leaves an edit without its undo.
function stewardWrite(home, repo, ctx, write, options) {
  const beforeWrite = (section) => J.record(home, ctx.journal, { file: B.backlogFile(home, repo), ticket: options.id, ...section });
  const result = write(home, { repo, ...options, expect: ctx.expect, beforeWrite });
  ctx.expect = result.hash;
  return result;
}

// The single writer: refuse without a valid receipt, else close through
// lib-backlog's closeTicket. A duplicate's kept ticket gains a link to it.
function closeWithReceipt(home, repo, id, resolution, ctx) {
  const receipt = parseReceipt(resolution);
  const reason = refusal(id, receipt, ctx);
  if (reason) throw new Error(`refusing to close ${id}: ${reason}`);
  stewardWrite(home, repo, ctx, B.closeTicket, { id, status: receipt.status, resolution: receipt.resolution });
  const closed = { id, kind: receipt.kind, status: receipt.status, resolution: receipt.resolution };
  if (receipt.kind === 'duplicate') {
    const kept = ctx.tickets.find((ticket) => ticket.id === receipt.value);
    const links = String(kept.links || '').split(/[;,]/).map((link) => link.trim()).filter((link) => link && link !== '-');
    const after = links.includes(id) ? kept : stewardWrite(home, repo, ctx, B.setTicket, { id: kept.id, links: [...links, id].join('; ') }).ticket;
    if (String(after.links).split(/[;,]/).map((link) => link.trim()).includes(id)) closed.linked = kept.id;
  }
  return closed;
}

// The closes that need no judgment: every live ticket of a retired repo, or
// every stale ticket of an active one.
function planPrune(home, repo, today, by = 'lib-prune apply') {
  const ctx = context(home, repo, today, by);
  const status = ctx.roadmap && ctx.roadmap.repoStatus;
  if (status && status.state === 'retired') {
    const closes = ctx.tickets.filter((ticket) => !R.TERMINAL.has(ticket.status))
      .map((ticket) => ({ id: ticket.id, resolution: `repo retired ${status.date}` }));
    return { repo, ctx, skipped: null, closes };
  }
  const stale = staleCandidates(ctx.roadmap, ctx.tickets, today);
  const closes = stale.candidates.map((entry) => ({ id: entry.id, resolution: `no roadmap step since ${entry.since}` }));
  return { repo, ctx, skipped: stale.skipped, closes };
}

// A close that throws mid-run carries the closes already written (e.closed),
// so the caller can print them for the undo path.
function applyPrune(home, repo, today, closeOne = closeWithReceipt) {
  const plan = planPrune(home, repo, today);
  const closed = [];
  for (const close of plan.closes) {
    try { closed.push(closeOne(home, repo, close.id, close.resolution, plan.ctx)); } catch (e) {
      e.closed = closed;
      e.journal = plan.ctx.journal.id;
      throw e;
    }
  }
  return { ...plan, closed };
}

function markRepo(home, repo, state, date, journal = { id: J.newId(), by: 'lib-prune mark' }) {
  if (!['active', 'parked', 'retired'].includes(state)) throw new Error('--as must be active, parked or retired');
  if (!B.validDate(date)) throw new Error('--date must be YYYY-MM-DD');
  const file = B.roadmapFile(home, repo);
  let text = `# Roadmap — ${repo}\n`;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const entry = J.writeFileJournaled(home, journal, file, R.setHeaderField(text, 'repo-status', `${state}, ${date}`));
  return { repo, state, date, file, journal: entry ? journal.id : null };
}

function repoStatuses(home) {
  let files = [];
  try { files = fs.readdirSync(B.backlogDir(home)).filter((f) => f.endsWith('.md')).sort(); } catch (_) { return []; }
  return files.map((f) => {
    const repo = f.replace(/\.md$/, '');
    const roadmap = R.readRoadmap(home, repo);
    const tickets = B.readBacklog(home, repo).tickets;
    const dates = tickets.map(lastTouched).filter(B.validDate).sort();
    return {
      repo,
      status: roadmap && roadmap.repoStatus ? roadmap.repoStatus : null,
      live: tickets.filter((ticket) => !R.TERMINAL.has(ticket.status)).length,
      lastTouched: dates.length ? dates[dates.length - 1] : null,
    };
  });
}

const OPTIONS = {
  status: [],
  mark: ['repo', 'as', 'date'],
  check: ['repo', 'today'],
  apply: ['repo', 'today'],
  close: ['repo', 'resolution', 'today'],
};
const USAGE = 'usage: status | mark --repo <t> --as <state> [--date <d>] | check|apply --repo <t> [--today <d>] '
  + '| close <ID> --repo <t> --resolution <receipt> [--today <d>]; add --json for JSON';

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.prototype.hasOwnProperty.call(OPTIONS, command)) throw new Error(USAGE);
  const out = { command, json: false };
  let i = 0;
  if (command === 'close') {
    if (!/^[A-Za-z]+-\d+$/.test(rest[0] || '')) throw new Error('close requires a ticket id: close <ID> --repo <t> --resolution <receipt>');
    out.id = rest[i++];
  }
  for (; i < rest.length; i++) {
    const name = (rest[i].match(/^--([a-z]+)$/) || [])[1];
    if (name === 'json') { out.json = true; continue; }
    if (!OPTIONS[command].includes(name) || out[name] !== undefined || rest[i + 1] === undefined) throw new Error(USAGE);
    out[name] = rest[++i];
  }
  for (const name of OPTIONS[command]) {
    if (out[name] === undefined && !['date', 'today'].includes(name)) throw new Error(`${command} requires --${name}`);
  }
  if (out.repo !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(out.repo)) throw new Error('--repo must be a profile-filename token');
  for (const name of ['date', 'today']) if (out[name] !== undefined && !B.validDate(out[name])) throw new Error(`--${name} must be YYYY-MM-DD`);
  return out;
}

function undoLine(id) { return id ? `undo: ${J.undoCommand(id)}\n` : ''; }

function render(command, result) {
  if (command === 'status') {
    return result.map((row) => `${row.repo}  ${row.status ? `${row.status.state}, ${row.status.date}` : 'unset'}`
      + `  live ${row.live}  last touched ${row.lastTouched || 'unknown'}`).join('\n') + '\n';
  }
  if (command === 'mark') return `Marked ${result.repo} ${result.state}, ${result.date} in var/store/roadmaps/${result.repo}.md.\n${undoLine(result.journal)}`;
  if (command === 'close') {
    return `Closed ${result.id} ${result.status} (${result.kind}): ${result.resolution}\n`
      + (result.linked ? `Linked ${result.linked} to ${result.id}.\n` : '') + undoLine(result.journal);
  }
  const rows = command === 'apply' ? result.closed : result.closes;
  const lines = [`${command === 'apply' ? 'closed' : 'closes due'}: ${rows.length}`];
  for (const row of rows) lines.push(`- ${row.id}: ${row.resolution}`);
  if (result.skipped) lines.push(`stale pass skipped: ${result.skipped}`);
  return lines.join('\n') + '\n' + (rows.length && command === 'apply' ? undoLine(result.journal) : '');
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const home = lib.resolveHome(process.cwd());
    const today = args.today || new Date().toISOString().slice(0, 10);
    let result;
    if (args.command === 'status') result = repoStatuses(home);
    else if (args.command === 'mark') result = markRepo(home, args.repo, args.as, args.date || today);
    else if (args.command === 'close') {
      const ctx = context(home, args.repo, today, 'lib-prune close');
      result = { ...closeWithReceipt(home, args.repo, args.id, args.resolution, ctx), journal: ctx.journal.id };
    } else {
      const { ctx, ...out } = args.command === 'apply' ? applyPrune(home, args.repo, today) : planPrune(home, args.repo, today);
      result = { ...out, journal: ctx.journal.id };
    }
    process.stdout.write(args.json ? JSON.stringify(result, null, 2) + '\n' : render(args.command, result));
  } catch (e) {
    if (e.closed) process.stdout.write(render('apply', { closed: e.closed, journal: e.journal }));
    process.stderr.write(`lib-prune: ${e.message}\n`);
    process.exit(1);
  }
}

module.exports = { RECEIPTS, parseReceipt, lastTouched, defaultBranch, context, staleCandidates, refusal, closeWithReceipt, planPrune, applyPrune, markRepo, repoStatuses };
