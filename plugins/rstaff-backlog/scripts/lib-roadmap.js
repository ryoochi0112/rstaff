#!/usr/bin/env node
// Per-repo roadmap: parse var/store/roadmaps/<repo>.md, derive the pri each ticket should
// carry, report and apply drift through lib-backlog's setTicket, and order the
// cockpit queue. Deterministic, no model calls: a session-start hook reuses it.
//   node lib-roadmap.js check --repo <token> [--json]   # exit 1 on drift, problems or warnings
//   node lib-roadmap.js apply --repo <token> [--json]   # writes nothing on problems; warnings do not block
//   node lib-roadmap.js write --repo <token> --from <draft> [--today YYYY-MM-DD] [--json]  # the one writer of var/store/roadmaps/<token>.md
// apply and write record each edit in the steward journal (lib-journal.js).
'use strict';
const path = require('path');
const lib = require(path.join(__dirname, '..', 'hooks', 'lib.js'));
const coreRoot = require('./locate.js').locate('rstaff');
if (!coreRoot) throw new Error('lib-roadmap: core plugin rstaff not found');
const B = require(path.join(coreRoot, 'scripts', 'lib-backlog.js'));
const J = require('./lib-journal.js');
const fs = lib.fs;

const TERMINAL = new Set(['done', 'wontfix']);
const STEP = /^##\s+Step\s+(\d+):\s*(\S.*)$/;
const ENTRY = /^- ([A-Za-z]+-\d+) \((feature|engineering), impact ([1-5]), effort ([1-5]), unblocks (\d+)\): (\S.*)$/;
const ENTRY_SHAPE = '"- <ID> (feature|engineering, impact 1-5, effort 1-5, unblocks <n>): <reason>"';
// The current step should hold at least this many ready tickets, or every ready
// ticket in the backlog when there are fewer: the cockpit top five come from it.
const READY_FLOOR = 5;
const RULE = /^current (P[0-2]); next (P[0-2]); rest (P[0-2])$/;
const REPO_STATUS = /^(active|parked|retired), (\d{4}-\d{2}-\d{2})$/;
const STALE_AFTER = /^([1-9]\d*) days$/;
const DEFAULT_STALE_DAYS = 30;
const OFF_ENTRY = /^([A-Za-z]+-\d+) (\d{4}-\d{2}-\d{2})$/;

// Header fields are `- key: value` lines before the first step. Unknown keys are
// kept. `repo-status` records the one-time answer to "is this repo parked or
// retired?"; a parked or retired repo needs no goal, rule or steps. `since` is
// the day the roadmap was first written, which writeRoadmap stamps once: a
// ticket's stale clock never starts before it. `off-roadmap` lists, per live
// ticket a rewrite dropped from every step, the day it left; writeRoadmap keeps it.
// A `## ` heading that is not a step ends step capture: notes may follow.
// problems break trust in the file: apply refuses it and cockpit ignores it.
function parseRoadmap(text) {
  const fields = {};
  const steps = [];
  const problems = [];
  const placedAt = new Map();
  let step = null;
  let inHeader = true;
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    const n = i + 1;
    const heading = line.match(STEP);
    if (heading) {
      inHeader = false;
      if (Number(heading[1]) !== steps.length + 1) {
        problems.push(`line ${n}: step ${heading[1]} is out of order; expected step ${steps.length + 1}`);
      }
      step = { title: heading[2].trim(), entries: [] };
      steps.push(step);
      return;
    }
    if (/^\s*#*\s*Step\s+\d/i.test(line)) problems.push(`line ${n}: a step heading must read "## Step <n>: <title>"`);
    if (/^##\s/.test(line)) { inHeader = false; step = null; return; }
    if (step && !/^- /.test(line) && /^\s*(?:[-*+]|\d+[.)])\s/.test(line)) {
      problems.push(`line ${n}: a step line must read ${ENTRY_SHAPE}`);
      return;
    }
    if (!/^- /.test(line)) return;
    if (inHeader) {
      const field = line.match(/^- ([a-z-]+):\s*(.*)$/);
      if (field) fields[field[1]] = field[2].trim();
      return;
    }
    if (!step) return;
    const entry = line.match(ENTRY);
    if (!entry) {
      problems.push(`line ${n}: a step line must read ${ENTRY_SHAPE}`);
      return;
    }
    if (placedAt.has(entry[1])) {
      problems.push(`line ${n}: ${entry[1]} is already placed on line ${placedAt.get(entry[1])}`);
      return;
    }
    placedAt.set(entry[1], n);
    step.entries.push({
      id: entry[1], kind: entry[2], impact: Number(entry[3]), effort: Number(entry[4]), unblocks: Number(entry[5]), reason: entry[6].trim(),
    });
  });
  let repoStatus = null;
  if (fields['repo-status'] !== undefined) {
    const status = fields['repo-status'].match(REPO_STATUS);
    if (status && B.validDate(status[2])) repoStatus = { state: status[1], date: status[2] };
    else problems.push('repo-status must read "- repo-status: <active|parked|retired>, <YYYY-MM-DD>"');
  }
  let staleAfterDays = DEFAULT_STALE_DAYS;
  if (fields['stale-after'] !== undefined) {
    const stale = fields['stale-after'].match(STALE_AFTER);
    if (stale) staleAfterDays = Number(stale[1]);
    else problems.push('stale-after must read "- stale-after: <n> days"');
  }
  let since = null;
  if (fields.since !== undefined) {
    if (B.validDate(fields.since)) since = fields.since;
    else problems.push('since must read "- since: <YYYY-MM-DD>"');
  }
  const offRoadmap = new Map();
  const offRoadmapBad = [];
  if (fields['off-roadmap'] !== undefined) {
    for (const item of fields['off-roadmap'].split(/,\s*/)) {
      const entry = item.match(OFF_ENTRY);
      if (!entry || !B.validDate(entry[2])) {
        offRoadmapBad.push(item);
        problems.push(`off-roadmap must read "- off-roadmap: <ID> <YYYY-MM-DD>, <ID> <YYYY-MM-DD>"; "${item}" does not`);
        continue;
      }
      const [, id, date] = entry;
      const earlier = offRoadmap.get(id);
      if (earlier === undefined) { offRoadmap.set(id, date); continue; }
      // The later date counts: it never starts the stale clock too soon.
      problems.push(`off-roadmap lists ${id} twice; keep one item per ticket`);
      offRoadmapBad.push(earlier < date ? `${id} ${earlier}` : item);
      if (earlier < date) offRoadmap.set(id, date);
    }
  }
  const idle = repoStatus && repoStatus.state !== 'active';
  const goal = String(fields.goal || '').trim();
  const rule = String(fields['pri-rule'] || '').match(RULE);
  if (!idle) {
    if (!goal) problems.push('no goal: the roadmap needs a "- goal: <one line>" header');
    if (!rule) problems.push('no pri rule: the roadmap needs "- pri-rule: current P<n>; next P<n>; rest P<n>"');
    if (!steps.length) problems.push('no steps: the roadmap needs at least one "## Step 1: <title>"');
  }
  return {
    goal, fields, steps, problems, repoStatus, staleAfterDays, since, offRoadmap, offRoadmapBad,
    rule: rule ? { current: rule[1], next: rule[2], rest: rule[3] } : null,
  };
}

// The current step is the first one that still holds a ticket that is not done
// or wontfix, so the roadmap advances by itself as tickets close. `next` is the
// step after it with such a ticket. Every other live ticket gets the rest pri.
function planRoadmap(roadmap, tickets) {
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const problems = [...roadmap.problems];
  const placement = new Map();
  roadmap.steps.forEach((step, index) => step.entries.forEach((entry, position) => {
    if (!byId.has(entry.id)) problems.push(`${entry.id} is placed in step ${index + 1} but is not in the backlog`);
    placement.set(entry.id, { step: index, position, title: step.title });
  }));
  const live = (id) => byId.has(id) && !TERMINAL.has(byId.get(id).status);
  const active = roadmap.steps.map((step, index) => index)
    .filter((index) => roadmap.steps[index].entries.some((entry) => live(entry.id)));
  const current = active.length ? active[0] : -1;
  const next = active.length > 1 ? active[1] : -1;
  // A parked or retired repo is out of play: no placement lint, no pri moves.
  const state = roadmap.repoStatus && roadmap.repoStatus.state;
  if (state === 'parked' || state === 'retired') return { current, next, placement, problems, warnings: [], changes: [] };
  // Warnings are placement lint the steward fixes on its next write. Closing a
  // ticket can raise one, so they never make apply or cockpit distrust the file.
  const warnings = [];
  const deps = (ticket) => (!ticket.deps || ticket.deps === '-' ? []
    : [...new Set(String(ticket.deps).split(/[\s,;]+/).filter(Boolean))]);
  const ready = (id) => byId.has(id) && byId.get(id).status === 'open'
    && deps(byId.get(id)).every((dep) => byId.has(dep) && byId.get(dep).status === 'done');
  for (const [id, at] of placement) {
    if (!live(id)) continue;
    for (const dep of deps(byId.get(id))) {
      const depAt = placement.get(dep);
      if (depAt && depAt.step >= at.step && byId.has(dep) && byId.get(dep).status !== 'done') {
        warnings.push(`${id} waits on ${dep}, so it belongs in a step after step ${depAt.step + 1}`);
      }
    }
  }
  if (current >= 0) {
    const need = Math.min(READY_FLOOR, tickets.filter((ticket) => ready(ticket.id)).length);
    const have = roadmap.steps[current].entries.filter((entry) => ready(entry.id)).length;
    if (have < need) {
      warnings.push(`step ${current + 1} (current) has ${have} ready ticket(s); place at least ${need} (open, every dep done) in it`);
    }
  }
  const kinds = new Set(roadmap.steps.flatMap((step) => step.entries.filter((entry) => live(entry.id)).map((entry) => entry.kind)));
  if (kinds.size === 1) {
    const [only] = kinds;
    const other = only === 'feature' ? 'engineering' : 'feature';
    warnings.push(`every placed ticket is ${only}; place at least one open ${other} ticket if the backlog has one`);
  }
  const changes = [];
  if (roadmap.rule) {
    for (const ticket of tickets) {
      if (TERMINAL.has(ticket.status)) continue;
      const at = placement.get(ticket.id);
      const want = at && at.step === current ? roadmap.rule.current
        : at && at.step === next ? roadmap.rule.next : roadmap.rule.rest;
      if (ticket.pri !== want) changes.push({ id: ticket.id, from: ticket.pri, to: want });
    }
  }
  return { current, next, placement, problems, warnings, changes };
}

function readRoadmap(home, repo) {
  try { return parseRoadmap(fs.readFileSync(B.roadmapFile(home, repo), 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function checkRoadmap(home, repo) {
  const roadmap = readRoadmap(home, repo);
  if (!roadmap) {
    return { repo, roadmap: null, current: -1, next: -1, changes: [], warnings: [], problems: [`no roadmap: var/store/roadmaps/${repo}.md does not exist`] };
  }
  const plan = planRoadmap(roadmap, B.readBacklog(home, repo).tickets);
  return { repo, roadmap, ...plan };
}

// pri changes go through setTicket, the code behind `lib-backlog set`, never a
// hand edit. A roadmap with problems is not trusted: nothing is written. Each
// write refuses (code ECHANGED) once the backlog differs from the text the plan
// came from, or from options.expect when the caller planned on an earlier read.
function applyRoadmap(home, repo, { journal = { id: J.newId(), by: 'lib-roadmap apply' }, expect } = {}) {
  const roadmap = readRoadmap(home, repo);
  if (!roadmap) return { ...checkRoadmap(home, repo), applied: [], journal: null };
  const text = lib.safeRead(B.backlogFile(home, repo));
  let hash = expect === undefined ? B.contentHash(text) : expect;
  const result = { repo, roadmap, ...planRoadmap(roadmap, B.parse(text).tickets) };
  const applied = [];
  if (!result.problems.length) {
    for (const change of result.changes) {
      const beforeWrite = (section) => J.record(home, journal, { file: B.backlogFile(home, repo), ticket: change.id, ...section });
      try { hash = B.setTicket(home, { repo, id: change.id, pri: change.to, expect: hash, beforeWrite }).hash; } catch (e) {
        // The caller learns which pri sets landed before the refusal, and their journal id.
        Object.assign(e, { applied, journal: applied.length ? journal.id : null });
        throw e;
      }
      applied.push(change);
    }
  }
  return { ...result, applied, hash, journal: applied.length ? journal.id : null };
}

// The index of the line that ends the header, split the way parseRoadmap splits
// lines, so a CRLF "##\r" line does not end it.
function headerEnd(lines) {
  const end = lines.findIndex((line) => /^##\s/.test(line.replace(/\r$/, '')));
  return end < 0 ? lines.length : end;
}

// Sets the header field `- key: value`: in place when the header has it, else
// after the last header field, else under the `# ` title. A null value removes it.
// parseRoadmap reads a key's last line, so every later line of the key goes.
function setHeaderField(text, key, value) {
  const line = `- ${key}: ${value}`;
  const all = text.split('\n');
  const end = headerEnd(all);
  const own = (entry, i) => i < end && entry.startsWith(`- ${key}:`);
  const existing = all.findIndex(own);
  const lines = all.filter((entry, i) => i === existing || !own(entry, i));
  const header = lines.slice(0, headerEnd(lines));
  const lastField = header.map((entry) => /^- [a-z-]+:/.test(entry)).lastIndexOf(true);
  if (value === null) {
    if (existing >= 0) lines.splice(existing, 1);
  } else if (existing >= 0) lines[existing] = line;
  else if (lastField >= 0) lines.splice(lastField + 1, 0, line);
  else lines.splice(Math.max(header.findIndex((entry) => /^# /.test(entry)), -1) + 1, 0, '', line);
  return lines.join('\n');
}

// Removes every `- key:` line parseRoadmap reads as a header field.
function dropHeaderField(text, key) {
  const lines = text.split('\n');
  const end = headerEnd(lines);
  return lines.filter((line, i) => i >= end || !line.startsWith(`- ${key}:`)).join('\n');
}

function placedIds(roadmap) {
  return new Set(roadmap.steps.flatMap((step) => step.entries.map((entry) => entry.id)));
}

// The roadmap text `next` with `today` as the off-roadmap date of every ticket
// `current` places in a step and `next` does not: lib-journal undo restores a
// roadmap through it, so a ticket the undo takes off a step starts a fresh clock.
function markLeft(current, next, today) {
  const kept = placedIds(parseRoadmap(next));
  const left = [...placedIds(parseRoadmap(current))].filter((id) => !kept.has(id));
  if (!left.length) return next;
  const off = new Map(parseRoadmap(next).offRoadmap);
  for (const id of left) off.set(id, today);
  return setHeaderField(next, 'off-roadmap', [...off].map(([id, date]) => `${id} ${date}`).sort().join(', '));
}

// The stored roadmap's since date wins over the draft's, so a rewrite never
// restarts the stale clock; a roadmap without one gets the day of this write.
// off-roadmap also comes from the stored roadmap, never the draft: a ticket the
// draft drops from every step gets the day of this write, one the draft places
// loses its date, and a ticket the backlog shows closed or gone drops out. A malformed stored item is
// dropped with a warning, the way a malformed since is replaced: the write repairs
// the header instead of refusing, and the other items keep their dates.
function writeRoadmap(home, repo, text, today = new Date().toISOString().slice(0, 10)) {
  if (!B.validDate(today)) throw new Error('--today must be YYYY-MM-DD');
  const stored = readRoadmap(home, repo);
  const since = stored && stored.since ? stored.since : today;
  const kept = placedIds(parseRoadmap(text));
  const off = new Map(stored ? stored.offRoadmap : []);
  if (stored) for (const id of placedIds(stored)) if (!kept.has(id)) off.set(id, today);
  const backlog = B.readBacklog(home, repo);
  const byId = new Map(backlog.tickets.map((ticket) => [ticket.id, ticket]));
  // A missing backlog file or an unreadable section proves no ticket gone.
  const whole = !backlog.gaps.length && fs.existsSync(B.backlogFile(home, repo));
  const gone = (id) => (byId.has(id) ? TERMINAL.has(byId.get(id).status) : whole);
  const left = [...off].filter(([id]) => !gone(id) && !kept.has(id)).map(([id, date]) => `${id} ${date}`).sort();
  const out = setHeaderField(setHeaderField(dropHeaderField(text, 'off-roadmap'), 'since', since), 'off-roadmap', left.length ? left.join(', ') : null);
  const journal = { id: J.newId(), by: 'lib-roadmap write' };
  const entry = J.writeFileJournaled(home, journal, B.roadmapFile(home, repo), out);
  const result = checkRoadmap(home, repo);
  const dates = new Map(left.map((item) => item.split(' ')));
  const dropped = (stored ? stored.offRoadmapBad : []).map((item) => {
    const date = dates.get((item.match(/[A-Za-z]+-\d+/) || [])[0]);
    return `dropped the malformed off-roadmap item "${item}"; ${date ? `its ticket's off-roadmap date is now ${date}` : 'its ticket keeps no off-roadmap date'}`;
  });
  return { ...result, warnings: [...dropped, ...result.warnings], journal: entry ? journal.id : null };
}

// Plans for every var/store/roadmaps/<token>.md, keyed by the same slug parseDir() puts
// on tickets, so cockpit joins them to its queue.
function loadPlans(home, tickets) {
  const plans = new Map();
  let files = [];
  try { files = fs.readdirSync(B.roadmapDir(home)).filter((f) => f.endsWith('.md')).sort(); } catch (_) { return plans; }
  for (const f of files) {
    const token = f.replace(/\.md$/, '');
    const key = lib.slug(token);
    const roadmap = parseRoadmap(lib.safeRead(path.join(B.roadmapDir(home), f)));
    plans.set(key, { token, roadmap, ...planRoadmap(roadmap, tickets.filter((ticket) => ticket.repo === key)) });
  }
  return plans;
}

// A repo with a roadmap ranks by roadmap order, not by the P0/blocks/red-CI
// heuristic: its current step leads the whole queue, repos without a roadmap
// keep their heuristic order after it, then later roadmap steps, then tickets
// the roadmap leaves out. Blocked tickets stay in rank()'s blocked list. A
// roadmap with problems is not trusted: its repo keeps the heuristic order.
function orderQueue(ranked, plans) {
  const lead = [];
  const unmanaged = [];
  const later = [];
  const unplaced = [];
  for (const ticket of ranked) {
    const plan = plans.get(ticket.repo);
    if (!plan || plan.problems.length) { unmanaged.push(ticket); continue; }
    const at = plan.placement.get(ticket.id);
    if (!at) { unplaced.push({ ...ticket, reason: `not on the ${plan.token} roadmap` }); continue; }
    const isCurrent = at.step === plan.current;
    const entry = {
      ticket: { ...ticket, reason: `roadmap step ${at.step + 1}${isCurrent ? ' (current)' : ''}: ${at.title}` },
      distance: at.step - plan.current, position: at.position,
    };
    (isCurrent ? lead : later).push(entry);
  }
  const byPlace = (a, b) => a.distance - b.distance || a.position - b.position
    || String(a.ticket.repo).localeCompare(String(b.ticket.repo));
  return [
    ...lead.sort(byPlace).map((entry) => entry.ticket),
    ...unmanaged,
    ...later.sort(byPlace).map((entry) => entry.ticket),
    ...unplaced,
  ];
}

function planGaps(plans) {
  const gaps = [];
  for (const [repo, plan] of plans) {
    for (const reason of plan.problems) gaps.push({ repo, heading: `var/store/roadmaps/${plan.token}.md`, reason });
    for (const reason of plan.warnings) gaps.push({ repo, heading: `var/store/roadmaps/${plan.token}.md`, reason: `warning: ${reason}` });
  }
  return gaps;
}

function stepLabel(roadmap, index) {
  return index < 0 ? 'none' : `${index + 1} (${roadmap.steps[index].title})`;
}

function render(result, verb) {
  const lines = [];
  if (result.roadmap) {
    lines.push(`var/store/roadmaps/${result.repo}.md — current step ${stepLabel(result.roadmap, result.current)} · next step ${stepLabel(result.roadmap, result.next)}`);
  }
  const changes = verb === 'apply' ? result.applied : result.changes;
  lines.push(`${verb === 'apply' ? 'pri set' : 'pri drift'}: ${changes.length}`);
  for (const change of changes) lines.push(`- ${change.id} ${change.from} → ${change.to}`);
  lines.push(`problems: ${result.problems.length || 'none'}`);
  for (const problem of result.problems) lines.push(`- ${problem}`);
  lines.push(`warnings: ${result.warnings.length || 'none'}`);
  for (const warning of result.warnings) lines.push(`- ${warning}`);
  if (result.journal) lines.push(`undo: ${J.undoCommand(result.journal)}`);
  return lines.join('\n') + '\n';
}

if (require.main === module) {
  try {
    const usage = 'usage: check|apply --repo <token> [--json] | write --repo <token> --from <draft> [--today <d>] [--json]';
    const [command, ...argv] = process.argv.slice(2);
    if (!['check', 'apply', 'write'].includes(command)) throw new Error(usage);
    const json = argv.includes('--json');
    const args = argv.filter((arg) => arg !== '--json');
    const shape = command === 'write'
      ? args[2] === '--from' && (args.length === 4 || (args.length === 6 && args[4] === '--today'))
      : args.length === 2;
    if (!shape || args[0] !== '--repo') throw new Error(usage);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(args[1])) throw new Error('--repo must be a profile-filename token');
    const home = lib.resolveHome(process.cwd());
    const result = command === 'apply' ? applyRoadmap(home, args[1])
      : command === 'write' ? writeRoadmap(home, args[1], fs.readFileSync(path.resolve(args[3]), 'utf8'), args[5])
        : checkRoadmap(home, args[1]);
    if (json) {
      const { placement, roadmap, ...out } = result;
      process.stdout.write(JSON.stringify({ ...out, goal: roadmap ? roadmap.goal : '' }, null, 2) + '\n');
    } else process.stdout.write(render(result, command));
    const failed = result.problems.length || (command === 'check' && (result.changes.length || result.warnings.length));
    process.exit(failed ? 1 : 0);
  } catch (e) {
    process.stderr.write(`lib-roadmap: ${e.message}\n`);
    process.exit(1);
  }
}

module.exports = { TERMINAL, parseRoadmap, setHeaderField, markLeft, planRoadmap, readRoadmap, checkRoadmap, applyRoadmap, writeRoadmap, loadPlans, orderQueue, planGaps };
