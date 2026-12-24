#!/usr/bin/env node
// rstaff backlog parser, validator, ranker, and CLI — Node built-ins only.
// Reads ledger-shaped ticket sections; summary tables remain human-facing.
'use strict';
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const lib = require(path.join(__dirname, '..', 'hooks', 'lib.js'));
const fs = lib.fs;

const FIELDS = ['status', 'pri', 'route', 'deps', 'source', 'filed', 'falsifier', 'cheapest-test', 'links', 'context'];
// Read when present, never required: a ticket without the line is still valid.
// touched: the last day a person changed the ticket through this CLI (or undid a
// steward edit); the prune pass reads max(touched, filed) as "last touched".
const OPTIONAL_FIELDS = ['unattended', 'touched'];
const STATUS = new Set(['open', 'in-progress', 'blocked', 'done', 'wontfix']);
const PRIORITY = new Set(['P0', 'P1', 'P2']);
const ROUTE = new Set(['spec', 'plan', 'experiment', 'build', 'none']);
const SOURCE = new Set(['hand', 'interview']);

// ---- the store -----------------------------------------------------------------
// The live backlog and roadmaps of a control repo live under <home>/var/store/:
// ignored, never committed or pushed. git stash -a, git clean -x and rm -rf var
// remove it (so does git stash -u on a commit that does not ignore var/); the
// git-dir marker below then reports it lost. Every reader and writer finds a
// file through these. The tracked backlog/ (and any untracked roadmaps/) at the
// root is the frozen legacy copy that migrate-store copies into var/store/ once.
const STORE = path.join('var', 'store');
const KINDS = ['backlog', 'roadmaps'];
function storeDir(home) { return path.join(home, STORE); }
function backlogDir(home) { return path.join(home, STORE, 'backlog'); }
function roadmapDir(home) { return path.join(home, STORE, 'roadmaps'); }
function backlogFile(home, repo) { return path.join(backlogDir(home), `${repo}.md`); }
function roadmapFile(home, repo) { return path.join(roadmapDir(home), `${repo}.md`); }
function isDir(dir) { try { return fs.statSync(dir).isDirectory(); } catch (_) { return false; } }

// migrate-store writes { from: <commit or null>, at } twice: first to
// <git dir>/rstaff-store-migrated, which no working-tree operation (stash -a,
// clean -x, rm -rf var) can remove, then to var/store/.migrated. Either one means
// "migrated", so a store that vanished with its in-tree marker is still known lost.
// The git dir is the checkout's own (a linked worktree has one under the common
// dir), so it moves with the folder and no worktree reads another's marker. A home
// with no git dir has only the in-tree marker. A control repo without a legacy
// backlog/ (made by setup) needs no marker.
const MARKER = '.migrated';
const GIT_MARKER = 'rstaff-store-migrated';
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}
// <home>/.git, or the git dir a linked worktree's .git file names. No git spawn.
function gitDir(home) {
  const dotgit = path.join(home, '.git');
  try {
    if (fs.statSync(dotgit).isDirectory()) return dotgit;
    return path.resolve(home, fs.readFileSync(dotgit, 'utf8').match(/^gitdir:\s*(.+)$/m)[1].trim());
  } catch (_) { return null; }
}
// The store-snapshot hook copies var/store/ into a new generation folder here
// before a Bash call whenever the store changed; generation names sort oldest first.
const SNAPSHOTS = 'rstaff-store-snapshots';
function snapshotDir(home) {
  const dir = gitDir(home);
  return dir ? path.join(dir, SNAPSHOTS) : null;
}
function snapshotGenerations(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
  } catch (_) { return []; }
}
const shellQuote = (s) => `'${s.replace(/'/g, "'\\''")}'`;
function gitMarkerFile(home) {
  const dir = gitDir(home);
  return dir ? path.join(dir, GIT_MARKER) : null;
}
function readMarker(home) {
  const file = gitMarkerFile(home);
  return readJson(path.join(storeDir(home), MARKER)) || (file && readJson(file)) || null;
}
function migrateCommand() { return `node "${__filename}" migrate-store`; }

// Why nothing may read or write the store yet, or null. Until the marker is
// written the legacy backlog/ is the only store: a write would land in a folder
// the copy then refuses.
function storeProblem(home) {
  const marker = readMarker(home);
  if (marker) {
    if (isDir(backlogDir(home))) return null;
    const markers = ['var/store/.migrated', gitMarkerFile(home)].filter(Boolean).join(' and ');
    const snaps = snapshotDir(home);
    const newest = snaps && snapshotGenerations(snaps).pop();
    const ways = [
      newest && `copy back the newest snapshot, the store as it was before the Bash call that removed it: run mkdir -p ${shellQuote(storeDir(home))} `
        + `&& rsync -a --ignore-existing ${shellQuote(path.join(snaps, newest) + '/')} ${shellQuote(storeDir(home) + '/')} `
        + `(it keeps every file still in var/store/, so a write since the loss survives; older generations are in ${snaps}, newest name last)`,
      `if git stash -a or -u took it, in the control repo (${home}) run `
        + 'git stash list --format=\'%H %gs\', find the entry holding it with git show --stat "<sha>^3" -- var/store '
        + '(quoted, since zsh with extendedglob reads ^ as a glob; a stash without untracked files prints fatal: bad revision), then '
        + 'git stash apply <sha> (by sha, since other sessions share the stash list; apply, not pop, so the stash is kept); apply may print "could not restore '
        + 'untracked files from stash" and exit non-zero when a session start has already rewritten var/sessions/, yet var/store/ '
        + 'still comes back',
      'otherwise put var/store/ back from a copy (another clone\'s var/store/, a disk backup)',
      `last, to start again from the legacy copy and accept the loss, delete ${markers} and rerun migrate-store`,
    ].filter(Boolean).map((way, i) => `${i + 1}) ${way}`).join('; ');
    return `store lost: the store was migrated on ${marker.at} but var/store/backlog/ is gone (git stash -a, git clean -x `
      + 'or rm -rf var removes it, and so does git stash -u on a commit that does not ignore var/), so every ticket change since is gone too. migrate-store will not copy the stale legacy '
      + `backlog/ over that. Ways back, first to last: ${ways}`;
  }
  if (!isDir(path.join(home, 'backlog'))) return null;
  if (fs.existsSync(storeDir(home))) {
    return 'var/store/ exists without var/store/.migrated (a cut-off migrate-store, or a write before it): '
      + 'move it aside with mv var/store var/store.aside-$(date +%s), then rerun migrate-store';
  }
  return `the backlog is not migrated to var/store/ yet: in the control repo, on its default branch and pulled, run ${migrateCommand()}`;
}
function assertMigrated(home) {
  const problem = storeProblem(home);
  if (problem) throw Object.assign(new Error(problem), { code: 'EUNMIGRATED' });
}

// route and the <TYPE> id prefix are display + validation only. The T3 ranker
// must never read either for ordering: the prefix is a human affordance and
// route says where work goes next; gating rank on them would let the two drift.
// deps, links, filed, status, and pri are retained for that later ranker; id,
// title, route, and context are also render inputs added by T3/T4.
// deps and links are multi-valued: consumers accept `,` or `;`, trim whitespace,
// and drop empty values; producers emit `;`.

function parseSection(heading, lines) {
  const hm = heading.match(/^##\s+([A-Za-z]+-\d+):\s*(\S.*)$/);
  if (!hm) {
    const im = heading.match(/^##\s+([A-Za-z]+-\d+)/);
    return { gap: { id: im ? im[1] : null, heading, reason: 'unparseable heading' } };
  }

  const values = {};
  let continuation = null;
  for (const line of lines) {
    const fm = line.match(/^-\s+([a-z-]+):\s*(.*)$/);
    if (fm) {
      continuation = null;
      if (!FIELDS.includes(fm[1]) && !OPTIONAL_FIELDS.includes(fm[1])) continue;
      if (Object.prototype.hasOwnProperty.call(values, fm[1])) {
        return { gap: { id: hm[1], reason: `duplicate field: ${fm[1]}` } };
      }
      values[fm[1]] = fm[2].trim();
      if (fm[1] === 'context') continuation = 'context';
    } else if (continuation === 'context') {
      values.context += `\n${line.trim()}`;
    }
  }

  for (const field of FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(values, field)
      || (field === 'context' && !values[field].trim())) {
      return { gap: { id: hm[1], reason: `missing required field: ${field}` } };
    }
  }
  values.context = values.context.trim();
  return { ticket: { id: hm[1], title: hm[2].trim(), ...values } };
}

// Parse sections as the source of truth. Malformed sections are named, never
// allowed to hide the well-formed sections that follow them.
function parse(text) {
  const out = { tickets: [], gaps: [] };
  try {
    const lines = String(text || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!/^##\s+/.test(lines[i])) continue;
      const heading = lines[i].trim();
      const body = [];
      while (++i < lines.length && !/^##\s+/.test(lines[i])) body.push(lines[i]);
      i--;
      const parsed = parseSection(heading, body);
      if (parsed.ticket) out.tickets.push(parsed.ticket);
      else out.gaps.push(parsed.gap);
    }
  } catch (_) {}
  return out;
}

function parseDir(home) {
  const out = { tickets: [], gaps: [] };
  const problem = storeProblem(home);
  if (problem) out.gaps.push({ heading: 'var/store/backlog/', reason: problem });
  const dir = backlogDir(home);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch (_) { return out; }
  for (const f of files) {
    const repo = lib.slug(f.replace(/\.md$/, ''));
    const parsed = parse(lib.safeRead(path.join(dir, f)));
    out.tickets.push(...parsed.tickets.map((ticket) => ({ ...ticket, repo })));
    out.gaps.push(...parsed.gaps.map((gap) => ({ ...gap, repo })));
  }
  return out;
}

function validDate(value) {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime())
    && date.getUTCFullYear() === Number(m[1])
    && date.getUTCMonth() + 1 === Number(m[2])
    && date.getUTCDate() === Number(m[3]);
}

function validate(tickets) {
  const errors = [];
  const seen = new Map();
  if (!Array.isArray(tickets)) return ['(unknown): tickets must be an array'];
  for (const ticket of tickets) {
    const t = ticket && typeof ticket === 'object' ? ticket : {};
    const id = String(t.id || '(unknown)');
    const repo = String(t.repo || '');
    const key = `${repo}\0${id}`;
    if (seen.has(key)) errors.push(`${id}: duplicate id within repo${repo ? ` ${repo}` : ''}`);
    else seen.set(key, true);
    if (!STATUS.has(t.status)) errors.push(`${id}: invalid status: ${String(t.status || '')}`);
    if (!PRIORITY.has(t.pri)) errors.push(`${id}: invalid pri: ${String(t.pri || '')}`);
    if (!ROUTE.has(t.route)) errors.push(`${id}: invalid route: ${String(t.route || '')}`);
    if (!SOURCE.has(t.source)) errors.push(`${id}: invalid source: ${String(t.source || '')}`);
    if (!validDate(t.filed)) errors.push(`${id}: invalid filed date: ${String(t.filed || '')}`);
    if (!String(t.context || '').trim()) errors.push(`${id}: context must be non-empty`);
    if (t.source === 'interview') {
      if (!String(t.falsifier || '').trim() || t.falsifier === '-') errors.push(`${id}: interview source requires falsifier`);
      if (!String(t['cheapest-test'] || '').trim() || t['cheapest-test'] === '-') errors.push(`${id}: interview source requires cheapest-test`);
    }
  }
  return errors;
}

const CI_BAD = new Set(['failure', 'cancelled', 'timed_out', 'startup_failure', 'action_required']);
const DAY_MS = 24 * 60 * 60 * 1000;

function repoKey(ticket) {
  return ticket && Object.prototype.hasOwnProperty.call(ticket, 'repo')
    ? String(ticket.repo) : '';
}

function dependencyIds(value) {
  if (!value || value === '-') return [];
  return [...new Set(String(value).split(/[\s,;]+/).filter(Boolean))];
}

function dispatchSlugs(value) {
  if (!value || value === '-') return [];
  return String(value).split(/[,;]/).map((part) => part.trim()).filter(Boolean).map((part) => {
    const m = part.match(/^dispatch:(.+)$/);
    return m ? m[1].trim() : null;
  }).filter(Boolean);
}

function clockMs(now) {
  if (now === undefined || now === null || now === ''
    || (typeof now !== 'string' && typeof now !== 'number')) {
    throw new Error('now parameter is required and must be an ISO-8601 string or epoch-ms number');
  }
  const ms = typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(ms)) {
    throw new Error('now parameter must be a parseable ISO-8601 string or epoch-ms number');
  }
  return ms;
}

function compareTickets(a, b) {
  // Malformed filed dates are validation errors, but rank() remains deterministic
  // when called directly: they sort after dated tickets and receive a named reason.
  const aFiled = validDate(a.filed) ? Date.parse(`${a.filed}T00:00:00Z`) : Infinity;
  const bFiled = validDate(b.filed) ? Date.parse(`${b.filed}T00:00:00Z`) : Infinity;
  return aFiled - bFiled
    || String(a.id).localeCompare(String(b.id))
    || repoKey(a).localeCompare(repoKey(b));
}

// The ground-truth repo key is the profile-filename token used by parseDir(),
// not cockpit.js's later owner/name reassignment. T6 must preserve that token
// when it constructs this argument or these joins will deliberately not match.
function rank(tickets, groundTruth, now) {
  const nowMs = clockMs(now);
  const input = Array.isArray(tickets) ? tickets : [];
  const truth = groundTruth && typeof groundTruth === 'object' ? groundTruth : {};
  // Dispatch is local ground truth and remains available without gh; only CI is
  // gated by ghAvailable. Missing signal arrays are handled independently.
  const dispatch = Array.isArray(truth.dispatch) ? truth.dispatch : [];
  const repos = truth.ghAvailable === true && Array.isArray(truth.repos) ? truth.repos : [];

  const unique = [];
  const gaps = [];
  const byKey = new Map();
  for (const ticket of input) {
    const key = `${repoKey(ticket)}\0${String(ticket && ticket.id)}`;
    if (byKey.has(key)) {
      gaps.push({
        id: ticket.id,
        repo: repoKey(ticket),
        reason: 'duplicate id within repo; kept first occurrence',
      });
      continue;
    }
    byKey.set(key, ticket);
    unique.push(ticket);
  }

  const depsByKey = new Map();
  for (const ticket of unique) {
    depsByKey.set(`${repoKey(ticket)}\0${ticket.id}`, dependencyIds(ticket.deps));
  }

  // Only open tickets participate in the ready graph. done/wontfix tickets
  // satisfy or terminate dependency edges; in-progress/blocked tickets remain
  // unavailable, but none of those four statuses belongs in either output list.
  const openKeys = new Set(unique.filter((ticket) => ticket.status === 'open')
    .map((ticket) => `${repoKey(ticket)}\0${ticket.id}`));
  const cyclePathByKey = new Map();
  const state = new Map();
  const stack = [];
  const visit = (key) => {
    if (state.get(key) === 2) return;
    if (state.get(key) === 1) {
      const start = stack.indexOf(key);
      const cycle = stack.slice(start);
      for (let i = 0; i < cycle.length; i++) {
        const rotated = cycle.slice(i).concat(cycle.slice(0, i), cycle[i]);
        cyclePathByKey.set(cycle[i], rotated.map((item) => byKey.get(item).id).join('→'));
      }
      return;
    }
    state.set(key, 1);
    stack.push(key);
    const ticket = byKey.get(key);
    const nextKeys = (depsByKey.get(key) || [])
      .map((id) => `${repoKey(ticket)}\0${id}`)
      .filter((depKey) => openKeys.has(depKey))
      .sort();
    for (const nextKey of nextKeys) visit(nextKey);
    stack.pop();
    state.set(key, 2);
  };
  for (const key of [...openKeys].sort()) visit(key);

  const fanOut = new Map();
  for (const ticket of unique) {
    // A done or wontfix ticket no longer waits on a dependency. Explicitly
    // blocked and in-progress tickets still count because the dependency is live.
    if (ticket.status === 'done' || ticket.status === 'wontfix') continue;
    for (const depId of dependencyIds(ticket.deps)) {
      const depKey = `${repoKey(ticket)}\0${depId}`;
      if (!byKey.has(depKey) || depKey === `${repoKey(ticket)}\0${ticket.id}`) continue;
      const ids = fanOut.get(depKey) || [];
      ids.push(ticket.id);
      fanOut.set(depKey, ids);
    }
  }
  for (const ids of fanOut.values()) ids.sort();

  const ranked = [];
  const blocked = [];
  for (const ticket of unique) {
    if (ticket.status !== 'open') continue;
    const key = `${repoKey(ticket)}\0${ticket.id}`;
    if (cyclePathByKey.has(key)) {
      blocked.push({ ...ticket, reason: `cycle: ${cyclePathByKey.get(key)}` });
      continue;
    }
    const unmet = dependencyIds(ticket.deps).filter((id) => {
      const dep = byKey.get(`${repoKey(ticket)}\0${id}`);
      return !dep || dep.status !== 'done';
    }).sort();
    if (unmet.length) {
      blocked.push({ ...ticket, reason: `waiting on ${unmet.join(', ')}` });
      continue;
    }

    let rule = 6;
    let reason = '';
    const linkedDispatch = dispatchSlugs(ticket.links).map((slug) =>
      dispatch.find((entry) => entry && lib.slug(entry.slug) === lib.slug(slug)
        && String(entry.repo) === repoKey(ticket)
        && /^needs_human\b/.test(String(entry.state || ''))))
      .find(Boolean);
    if (linkedDispatch) {
      rule = 1;
      const next = String(linkedDispatch.next || '').trim();
      reason = `dispatch ${linkedDispatch.slug} at needs_human — ${next && next !== 'none' ? next : 'review parked tasks'}`;
    } else if (ticket.pri === 'P0') {
      rule = 2;
      reason = 'unblocked P0';
    } else if ((fanOut.get(key) || []).length) {
      rule = 3;
      const ids = fanOut.get(key);
      reason = `blocks ${ids.length} ticket(s): ${ids.join(', ')}`;
    } else {
      const repo = repos.find((entry) => entry && String(entry.slug) === repoKey(ticket));
      if (repo && repo.ci && CI_BAD.has(repo.ci.conclusion)) {
        rule = 4;
        reason = `red CI on ${repo.branch}`;
      } else if (ticket.pri === 'P1') {
        rule = 5;
        reason = 'unblocked P1';
      } else {
        const filedMs = Date.parse(`${ticket.filed}T00:00:00Z`);
        if (Number.isFinite(filedMs)) {
          const days = Math.max(0, Math.floor((nowMs - filedMs) / DAY_MS));
          reason = `oldest unblocked (filed ${days}d ago)`;
        } else {
          reason = 'oldest unblocked (filed date unknown)';
        }
      }
    }
    ranked.push({ ...ticket, reason, _rule: rule });
  }

  ranked.sort((a, b) => a._rule - b._rule || compareTickets(a, b));
  blocked.sort(compareTickets);
  return {
    ranked: ranked.map(({ _rule, ...ticket }) => ticket),
    blocked,
    gaps,
  };
}

const COMMAND_OPTIONS = {
  list: new Set(['repo', 'json']),
  rank: new Set(['repo', 'now', 'json']),
  add: new Set(['repo', 'type', 'id', 'title', 'pri', 'route', 'deps', 'links', 'source',
    'filed', 'falsifier', 'cheapest-test', 'context', 'json']),
  close: new Set(['repo', 'resolution', 'status', 'json']),
  set: new Set(['repo', 'pri', 'status', 'route', 'deps', 'links', 'json']),
  validate: new Set(['repo', 'json']),
  'migrate-store': new Set(['home', 'json']),
};

function parseArgs(argv) {
  const input = Array.isArray(argv) ? argv : [];
  const command = input[0];
  if (!Object.prototype.hasOwnProperty.call(COMMAND_OPTIONS, command)) {
    throw new Error('command must be one of: list, rank, add, close, set, validate, migrate-store');
  }
  const out = { command, json: false };
  const seen = new Set();
  let first = 1;
  if ((command === 'close' || command === 'set') && input[1] !== undefined && !/^--/.test(input[1])) {
    out.id = input[1];
    first = 2;
  }
  for (let i = first; i < input.length; i++) {
    const token = input[i];
    if (!/^--[a-z-]+$/.test(token)) throw new Error(`unexpected argument: ${token}`);
    const name = token.slice(2);
    if (!COMMAND_OPTIONS[command].has(name)) throw new Error(`${command} does not accept --${name}`);
    if (seen.has(name)) throw new Error(`--${name} may only be specified once`);
    seen.add(name);
    if (name === 'json') {
      out.json = true;
      continue;
    }
    if (i + 1 >= input.length || /^--[a-z-]+$/.test(input[i + 1])) {
      throw new Error(`--${name} requires a value`);
    }
    out[name] = input[++i];
  }

  if (out.repo !== undefined) validateRepoToken(out.repo);
  if ((command === 'close' || command === 'set') && out.id === undefined) {
    throw new Error(`${command} requires a ticket id: ${command} <ID> --repo <token>`);
  }
  if (command === 'rank' && out.now !== undefined && !Number.isFinite(Date.parse(out.now))) {
    throw new Error('--now must be a parseable ISO-8601 value');
  }
  if (command === 'add') {
    for (const name of ['repo', 'title', 'pri', 'route', 'context']) {
      if (!String(out[name] || '').trim()) throw new Error(`add requires --${name}`);
    }
    const hasType = out.type !== undefined;
    const hasId = out.id !== undefined;
    if (hasType === hasId) throw new Error('add requires exactly one of --type or --id');
    if (hasType && !/^[A-Z]+$/.test(out.type)) throw new Error('--type must contain uppercase letters only');
    if (hasId && !/^[A-Za-z]+-\d+$/.test(out.id)) throw new Error('--id must match [A-Za-z]+-\\d+');
    for (const name of ['title', 'pri', 'route', 'deps', 'links', 'source', 'filed',
      'falsifier', 'cheapest-test']) {
      if (out[name] !== undefined && /[\r\n]/.test(out[name])) {
        throw new Error(`--${name} must be a single line`);
      }
    }
  }
  return out;
}

function validateRepoToken(repo) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(String(repo || ''))) {
    throw new Error('--repo must be a profile-filename token');
  }
  return String(repo);
}

function readBacklog(home, repo) {
  if (!repo) return parseDir(home);
  const token = validateRepoToken(repo);
  const parsed = parse(lib.safeRead(backlogFile(home, token)));
  const key = lib.slug(token);
  const problem = storeProblem(home);
  const gaps = problem ? [{ heading: 'var/store/backlog/', reason: problem }] : [];
  return {
    tickets: parsed.tickets.map((ticket) => ({ ...ticket, repo: key })),
    gaps: [...gaps, ...parsed.gaps].map((gap) => ({ ...gap, repo: key })),
  };
}

function idsInText(text) {
  return [...String(text || '').matchAll(/^##\s+([A-Za-z]+-\d+):/gm)].map((match) => match[1]);
}

function renderSection(ticket) {
  const context = String(ticket.context).split(/\r?\n/);
  const lines = [
    `## ${ticket.id}: ${ticket.title}`,
    `- status: ${ticket.status}`,
    `- pri: ${ticket.pri}`,
    `- route: ${ticket.route}`,
    `- deps: ${ticket.deps}`,
    `- source: ${ticket.source}`,
    `- filed: ${ticket.filed}`,
    `- falsifier: ${ticket.falsifier}`,
    `- cheapest-test: ${ticket['cheapest-test']}`,
    `- links: ${ticket.links}`,
    `- context: ${context.shift()}`,
    ...context.map((line) => `  ${line}`),
  ];
  return lines.join('\n') + '\n';
}

function addTicket(home, options, now, seams = {}) {
  const repo = validateRepoToken(options && options.repo);
  const type = String(options.type || '');
  const requestedId = String(options.id || '');
  const title = String(options.title || '').trim();
  const hasType = options && options.type !== undefined;
  const hasId = options && options.id !== undefined;
  if (hasType === hasId) throw new Error('add requires exactly one of --type or --id');
  if (hasType && !/^[A-Z]+$/.test(type)) throw new Error('--type must contain uppercase letters only');
  if (hasId && !/^[A-Za-z]+-\d+$/.test(requestedId)) throw new Error('--id must match [A-Za-z]+-\\d+');
  if (!title || /[\r\n]/.test(title)) throw new Error('--title must be a non-empty single line');
  const nowMs = clockMs(now);
  assertMigrated(home);
  const file = backlogFile(home, repo);
  let initial = '';
  try { initial = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  let id = requestedId;
  if (hasType) {
    const numbers = idsInText(initial).map((existingId) => {
      const match = existingId.match(/^([A-Za-z]+)-(\d+)$/);
      return match && match[1].toUpperCase() === type ? Number(match[2]) : null;
    }).filter((number) => number !== null);
    const next = numbers.length ? Math.max(...numbers) + 1 : 1;
    id = `${type}-${String(next).padStart(3, '0')}`;
  }
  const ticket = {
    id,
    title,
    status: 'open',
    pri: options.pri,
    route: options.route,
    deps: options.deps === undefined ? '-' : options.deps,
    source: options.source === undefined ? 'hand' : options.source,
    filed: options.filed === undefined ? new Date(nowMs).toISOString().slice(0, 10) : options.filed,
    falsifier: options.falsifier === undefined ? '-' : options.falsifier,
    'cheapest-test': options['cheapest-test'] === undefined ? '-' : options['cheapest-test'],
    links: options.links === undefined ? '-' : options.links,
    context: String(options.context || '').trim(),
    repo: lib.slug(repo),
  };
  const errors = validate([ticket]);
  if (errors.length) throw new Error(errors.join('; '));
  for (const field of ['pri', 'route', 'deps', 'source', 'filed', 'falsifier', 'cheapest-test', 'links']) {
    if (/[\r\n]/.test(String(ticket[field]))) throw new Error(`${field} must be a single line`);
  }
  const text = renderSection(ticket);
  const roundTrip = parse(text);
  const roundTripErrors = validate(roundTrip.tickets);
  if (roundTrip.gaps.length || roundTripErrors.length || roundTrip.tickets.length !== 1) {
    throw new Error(`refusing to write an invalid ticket: ${roundTripErrors.join('; ') || 'section did not parse'}`);
  }

  if (typeof seams.beforeWrite === 'function') seams.beforeWrite({ file, id, text });
  let current = '';
  let exists = true;
  try { current = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    exists = false;
  }
  if (idsInText(current).some((existing) => existing.toUpperCase() === id.toUpperCase())) {
    throw new Error(`${id} was taken before write; re-run add`);
  }

  const prefix = current
    ? `${current.endsWith('\n') ? '' : '\n'}\n`
    : `# Backlog — ${repo}\n\n`;
  if (typeof seams.beforeReplace === 'function') seams.beforeReplace();
  // Right before the file is replaced it must still be the text just read.
  let latest = null;
  try { latest = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (latest !== (exists ? current : null)) throw new Error(`${id} may have been taken before write; re-run add`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, current + prefix + text);
  return { file, ticket };
}

function writeAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function contentHash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

// The line range [start, end) of ticket <id>'s section, or a reason it has none.
function sectionRange(lines, id) {
  const starts = lines.flatMap((line, i) => ((line.match(/^##\s+([A-Za-z]+-\d+):/) || [])[1] === id ? [i] : []));
  if (starts.length !== 1) return { error: starts.length ? `${id} appears ${starts.length} times` : `unknown ticket ${id}` };
  let end = starts[0] + 1;
  while (end < lines.length && !/^##\s+/.test(lines[end])) end++;
  return { start: starts[0], end };
}

// Sets `- touched: <date>` in a section's lines: in place, else right after filed.
function touchLines(section, date) {
  const line = `- touched: ${date}`;
  const at = section.findIndex((entry, i) => i > 0 && /^-\s+touched:/.test(entry));
  if (at > 0) return section.map((entry, i) => (i === at ? line : entry));
  const filed = section.findIndex((entry, i) => i > 0 && /^-\s+filed:/.test(entry));
  return filed > 0 ? [...section.slice(0, filed + 1), line, ...section.slice(filed + 1)] : section;
}

// Rewrites field lines inside one ticket section and leaves every other byte of
// the file alone. Callers pass trimmed values. Writing status drops any old
// resolution line; a close puts its own back right after status. The whole
// result must parse and validate before it is written. options.expect (a
// contentHash) refuses with code ECHANGED when the file is no longer the one the
// caller decided on; options.touched stamps the section with that date;
// options.beforeWrite({ before, after }) runs right before the write (a journal
// records the edit there, so a crash never leaves an unrecorded one). The file is
// re-read and compared right before it is replaced through a temp file + rename.
function editTicket(home, options, fields, resolution) {
  const repo = validateRepoToken(options && options.repo);
  const id = String(options.id || '');
  const values = resolution === undefined ? fields : { ...fields, resolution };
  for (const [name, value] of Object.entries(values)) {
    if (!value || /[\r\n\u2028\u2029]/.test(value)) {
      throw new Error(`--${name} must be a non-empty single line`);
    }
  }
  assertMigrated(home);
  const file = backlogFile(home, repo);
  const rel = path.relative(home, file);
  let before = '';
  try { before = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (options.expect !== undefined && contentHash(before) !== options.expect) {
    throw Object.assign(new Error(`${rel} changed since it was read`), { code: 'ECHANGED' });
  }
  const lines = before.split('\n');
  const range = sectionRange(lines, id);
  if (range.error) throw new Error(`${range.error} in ${rel}`);
  const { start, end } = range;
  let section = lines.slice(start, end);
  const fieldLine = (name) => section.findIndex((line, i) => i > 0 && new RegExp(`^-\\s+${name}:`).test(line));
  if (fields.status !== undefined) section = section.filter((line, i) => i === 0 || !/^-\s+resolution:/.test(line));
  for (const [name, value] of Object.entries(fields)) {
    const i = fieldLine(name);
    if (i > 0) section[i] = `- ${name}: ${value}`;
  }
  if (resolution !== undefined) {
    const status = fieldLine('status');
    if (status < 0) throw new Error(`${id} has no status line in ${rel}`);
    section.splice(status + 1, 0, `- resolution: ${resolution}`);
  }
  if (options.touched !== undefined) {
    if (!validDate(options.touched)) throw new Error('touched must be YYYY-MM-DD');
    section = touchLines(section, options.touched);
  }
  const after = [...lines.slice(0, start), ...section, ...lines.slice(end)].join('\n');
  const parsed = parse(after);
  const errors = [...gapErrors(parsed.gaps), ...validate(parsed.tickets)];
  if (errors.length) throw new Error(`refusing to write an invalid backlog: ${errors.join('; ')}`);
  const change = { hash: contentHash(after), section: { before: lines.slice(start, end).join('\n'), after: section.join('\n') } };
  if (typeof options.beforeWrite === 'function') options.beforeWrite(change.section);
  let current = '';
  try { current = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (current !== before) {
    throw Object.assign(new Error(`${rel} changed since it was read`), { code: 'ECHANGED' });
  }
  writeAtomic(file, after);
  const ticket = { ...parsed.tickets.find((t) => t.id === id), repo: lib.slug(repo) };
  return resolution === undefined ? { file, ticket, ...change } : { file, ticket, resolution, ...change };
}

// ---- migrate-store: the one-time copy of the legacy store into var/store/ ----------
// No commit, index or branch change; the only git-dir write is the marker, and
// the legacy files are never changed. Under a lock, and only while var/store/
// does not exist: every backlog/*.md and roadmaps/*.md is copied byte for byte
// (uncommitted edits included) into var/migrate-store/<pid>/, seeded with
// `- touched:` from read-only git blame, and each kind is renamed into var/store/.
// The git-dir marker, then var/store/.migrated, are the last writes before the
// stage folder is removed. Writers stay blocked until then.
const STAGE_DIR = ['var', 'migrate-store'];
function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// Removes each file in dir named <prefix><pid> whose pid is neither this process
// nor a live one: the temp file of a run killed before its rename. A file that
// cannot be removed (a read-only dir) stays: clean-up never fails the run.
function removeDeadPidFiles(dir, prefix) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) {}
  for (const entry of entries) {
    const rest = entry.name.startsWith(prefix) ? entry.name.slice(prefix.length) : '';
    const pid = /^\d+$/.test(rest) ? Number(rest) : 0;
    if (!entry.isFile() || !pid || pid === process.pid || pidAlive(pid)) continue;
    try { fs.rmSync(path.join(dir, entry.name), { force: true }); } catch (_) {}
  }
}
// Each run stages in var/migrate-store/<pid>/; a folder whose pid is gone was
// left by a cut-off run. An emptied var/migrate-store/ goes too.
function removeDeadStages(home) {
  const stages = path.join(home, ...STAGE_DIR);
  let left = [];
  try { left = fs.readdirSync(stages); } catch (_) {}
  for (const name of left) if (Number(name) === process.pid || !pidAlive(Number(name))) fs.rmSync(path.join(stages, name), { recursive: true, force: true });
  try { fs.rmdirSync(stages); } catch (_) {}
}

function mdFiles(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => e.name).sort(); } catch (_) { return []; }
}

// Per ticket, the last day a person changed a line of its section, by author
// date (git dates an uncommitted line now), steward( commits excluded. null when
// git cannot blame the file (untracked, no repo).
function blameTouched(home, rel) {
  const r = spawnSync('git', ['-C', home, 'blame', '--line-porcelain', '--', rel], {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  });
  if (r.status !== 0) return null;
  const touched = {};
  let header = {};
  let id = null;
  for (const raw of String(r.stdout).split('\n')) {
    if (!raw.startsWith('\t')) {
      if (/^[0-9a-f]{40} \d+ \d+/.test(raw)) header = {};
      else if (raw.startsWith('author-time ')) header.time = Number(raw.slice(12));
      else if (raw.startsWith('summary ')) header.summary = raw.slice(8);
      continue;
    }
    const heading = raw.slice(1).match(/^##\s+(\S+)/);
    if (heading) id = (heading[1].match(/^([A-Za-z]+-\d+):$/) || [])[1] || null;
    if (!id || /^steward\(/.test(header.summary || '')) continue;
    const date = new Date(header.time * 1000).toISOString().slice(0, 10);
    if (!touched[id] || touched[id] < date) touched[id] = date;
  }
  return touched;
}

// text with `- touched: <date>` added to each ticket a person changed after it
// was filed; a ticket that already has the line keeps it.
function seedTouched(text, dates) {
  let lines = text.split('\n');
  const tickets = parse(text).tickets;
  for (const ticket of tickets) {
    const date = dates[ticket.id];
    if (ticket.touched || !date || !(date > ticket.filed)) continue;
    const range = sectionRange(lines, ticket.id);
    if (range.error) continue;
    lines = [...lines.slice(0, range.start), ...touchLines(lines.slice(range.start, range.end), date), ...lines.slice(range.end)];
  }
  return lines.join('\n');
}

function git(home, args) {
  const r = spawnSync('git', ['-C', home, ...args], { encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  return r.status === 0 ? String(r.stdout).trim() : null;
}

// The commit the legacy files are copied from, or a refusal. When git tracks
// backlog/, HEAD must be the default branch with backlog/ and roadmaps/ equal to
// its upstream's: a feature branch or a stale checkout may hold an old copy.
function migrationSource(home) {
  const head = git(home, ['rev-parse', 'HEAD']);
  if (!head || !git(home, ['ls-files', '--', 'backlog'])) return { from: head };
  const branch = git(home, ['symbolic-ref', '--short', 'HEAD']);
  const remoteHead = git(home, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  const main = remoteHead ? remoteHead.replace(/^origin\//, '') : 'main';
  const where = `${branch || 'a detached HEAD'} at ${head.slice(0, 12)}`;
  if (branch !== main) return { refusal: `the control repo is on ${where}, not ${main}: check out ${main} and pull, then rerun` };
  // A repo with no remote has nothing newer to be behind.
  if (!git(home, ['remote'])) return { from: head };
  const upstream = git(home, ['rev-parse', '--abbrev-ref', '@{u}']);
  if (!upstream) return { refusal: `${main} has no upstream to compare with: set one and pull, then rerun` };
  const r = spawnSync('git', ['-C', home, 'diff', '--quiet', 'HEAD', '@{u}', '--', 'backlog', 'roadmaps'], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  if (r.status !== 0) return { refusal: `backlog/ on ${where} differs from ${upstream}: pull (or push) first, then rerun` };
  return { from: head };
}

// One migrate-store at a time: var/migrate-store.lock holds the owner's pid. A
// lock whose pid is not a live process (or is empty or unparsable) is stale: it is
// moved aside by a rename and checked to be the one judged stale, as the steward
// lock is. The pid is written to a temp file first and linked into place, so a
// live lock is never seen empty; a killed run's temp file is removed once the
// next run holds the lock. release() removes the lock only while it is still
// this run's.
function takeMigrateLock(home) {
  const lock = path.join(home, 'var', 'migrate-store.lock');
  const rel = path.relative(home, lock);
  const tmp = `${lock}.${process.pid}`;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(tmp, String(process.pid));
      try { fs.linkSync(tmp, lock); } finally { fs.rmSync(tmp, { force: true }); }
      const ino = fs.statSync(lock).ino;
      return () => {
        try { if (fs.statSync(lock).ino === ino && fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.rmSync(lock); } catch (_) {}
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let stat;
      let pid;
      try { stat = fs.statSync(lock); pid = Number(String(fs.readFileSync(lock, 'utf8')).trim() || NaN); } catch (_) { continue; }
      if (pidAlive(pid)) throw new Error(`another migrate-store (pid ${pid}) holds ${rel}; nothing was changed`);
      const aside = `${lock}.stale-${process.pid}-${Date.now()}`;
      try { fs.renameSync(lock, aside); } catch (_) { continue; }
      if (fs.statSync(aside).ino !== stat.ino) {
        try { fs.renameSync(aside, lock); } catch (_) {}
        throw new Error(`${rel} changed while a stale lock was taken over; nothing was changed`);
      }
      fs.rmSync(aside, { force: true });
    }
  }
  throw new Error(`could not take ${rel}; nothing was changed`);
}

function migrateStore(home, { today = new Date().toISOString().slice(0, 10), now = new Date() } = {}) {
  const release = takeMigrateLock(home);
  let pending = null;
  try {
    const dotgit = gitDir(home);
    if (dotgit) removeDeadPidFiles(dotgit, `${GIT_MARKER}.tmp-`);
    removeDeadPidFiles(path.join(home, 'var'), 'migrate-store.lock.');
    const marker = readMarker(home);
    if (marker) {
      if (!isDir(backlogDir(home))) throw new Error(`refusing: ${storeProblem(home)}; nothing was changed`);
      // A git dir that lost its marker, or never got it, gets it back.
      const outside = gitMarkerFile(home);
      if (outside && !readJson(outside)) {
        try { writeAtomic(outside, JSON.stringify(marker) + '\n'); } catch (e) { throw gitMarkerRefusal(home, outside, e); }
      }
      // A run cut off after the git-dir marker left its stage folder and no in-tree marker.
      try { removeDeadStages(home); } catch (_) {}
      // The git-dir marker is in place by now, so the in-tree one is a second copy:
      // a store that refuses it is named and the run still succeeds.
      const inside = path.join(storeDir(home), MARKER);
      if (!readJson(inside)) {
        try { writeAtomic(inside, JSON.stringify(marker) + '\n'); } catch (e) {
          return { already: marker, warning: `could not restore var/store/${MARKER} (${e.code || e.message}); ${outside} still records the migration. Make var/store/ writable and rerun to restore it` };
        }
      }
      return { already: marker };
    }
    if (!isDir(path.join(home, 'backlog'))) return { nothing: true };
    if (fs.existsSync(storeDir(home))) throw new Error(`refusing: ${storeProblem(home)}; nothing was changed`);
    const source = migrationSource(home);
    if (source.refusal) throw new Error(`refusing: ${source.refusal}; nothing was changed`);
    // The git-dir marker is written to a temporary file before anything is staged:
    // a git dir that refuses it stops the run with nothing changed.
    const written = { from: source.from || null, at: now.toISOString() };
    const outside = gitMarkerFile(home);
    pending = outside && `${outside}.tmp-${process.pid}`;
    if (pending) {
      try { fs.writeFileSync(pending, JSON.stringify(written) + '\n'); } catch (e) { throw gitMarkerRefusal(home, outside, e); }
    }
    removeDeadStages(home);
    const stages = path.join(home, ...STAGE_DIR);
    const stage = path.join(stages, String(process.pid));
    const copied = [];
    for (const kind of KINDS) {
      fs.mkdirSync(path.join(stage, kind), { recursive: true });
      for (const name of mdFiles(path.join(home, kind))) {
        const from = path.join(home, kind, name);
        const to = path.join(stage, kind, name);
        fs.copyFileSync(from, to);
        if (kind === 'backlog') {
          const text = fs.readFileSync(to, 'utf8');
          // A file git cannot blame counts every ticket as touched today.
          const dates = blameTouched(home, `${kind}/${name}`)
            || Object.fromEntries(parse(text).tickets.map((ticket) => [ticket.id, today]));
          const seeded = seedTouched(text, dates);
          if (seeded !== text) fs.writeFileSync(to, seeded);
        }
        // A roadmap's age is its file's mtime; keep it.
        const stat = fs.statSync(from);
        fs.utimesSync(to, stat.atime, stat.mtime);
        copied.push(`var/store/${kind}/${name}`);
      }
    }
    for (const kind of KINDS) {
      const target = path.join(storeDir(home), kind);
      // Right before each rename: nothing else may have made the target.
      if (fs.existsSync(target)) throw new Error(`refusing: var/store/${kind}/ appeared during the copy; the copy is in ${path.relative(home, stage)}/`);
      fs.mkdirSync(storeDir(home), { recursive: true });
      fs.renameSync(path.join(stage, kind), target);
    }
    if (pending) { fs.renameSync(pending, outside); pending = null; }
    writeAtomic(path.join(storeDir(home), MARKER), JSON.stringify(written) + '\n');
    fs.rmSync(stage, { recursive: true, force: true });
    try { fs.rmdirSync(stages); } catch (_) {}
    return { copied, from: written.from };
  } finally {
    if (pending) fs.rmSync(pending, { force: true });
    release();
  }
}
function gitMarkerRefusal(home, file, e) {
  const dir = path.dirname(file);
  // A linked worktree's .git file names a git dir that is gone: its main checkout
  // moved (with or without it), or its admin dir was pruned.
  const fix = e.code !== 'ENOENT' ? 'Make the git dir writable'
    : `${dir} does not exist: this worktree's .git file names a git dir that is gone. In the main checkout, run `
      + `git worktree repair ${home}; if git answers that the .git file does not reference a repository, the worktree `
      + 'was pruned: add it again with git worktree add';
  return new Error(`refusing: cannot write ${file} (${e.code || e.message}): without it a removed var/store/ would go unnoticed `
    + `and be copied again from the stale legacy backlog/. ${fix}, then rerun; nothing was changed`);
}

function closeTicket(home, options) {
  const status = options.status === undefined ? 'done' : String(options.status).trim();
  if (status !== 'done' && status !== 'wontfix') throw new Error('close --status must be done or wontfix');
  return editTicket(home, options, { status }, String(options.resolution || '').trim());
}

const SET_FIELDS = ['pri', 'status', 'route', 'deps', 'links'];

function setTicket(home, options) {
  const fields = {};
  for (const name of SET_FIELDS) if (options[name] !== undefined) fields[name] = String(options[name]).trim();
  if (!Object.keys(fields).length) throw new Error('set requires at least one of --pri, --status, --route, --deps, --links');
  if (fields.status === 'done' || fields.status === 'wontfix') {
    throw new Error(`use close to set ${fields.status}; it records the resolution`);
  }
  return editTicket(home, options, fields);
}

function gapErrors(gaps) {
  return gaps.map((gap) => {
    const name = gap.id || gap.heading || '(unknown section)';
    return `${gap.repo ? `${gap.repo} ` : ''}${name}: ${gap.reason}`;
  });
}

function renderList(parsed) {
  const lines = parsed.tickets.length
    ? parsed.tickets.map((ticket) => `${ticket.repo || '-'}  ${ticket.id}  ${ticket.pri}  ${ticket.status}  ${ticket.title}`)
    : ['no tickets'];
  for (const gap of parsed.gaps) lines.push(`gap: ${gap.repo || '-'} ${gap.id || gap.heading || '(unknown)'} — ${gap.reason}`);
  return lines.join('\n') + '\n';
}

function renderRanked(result) {
  const lines = ['Ranked'];
  if (!result.ranked.length) lines.push('- none');
  for (const ticket of result.ranked) lines.push(`- ${ticket.repo || '-'} ${ticket.id} ${ticket.pri} ${ticket.title} — ${ticket.reason}`);
  lines.push('', 'Blocked');
  if (!result.blocked.length) lines.push('- none');
  for (const ticket of result.blocked) lines.push(`- ${ticket.repo || '-'} ${ticket.id} — ${ticket.reason}`);
  lines.push('', 'Gaps');
  if (!result.gaps.length) lines.push('- none');
  for (const gap of result.gaps) lines.push(`- ${gap.repo || '-'} ${gap.id || gap.heading || '(unknown)'} — ${gap.reason}`);
  return lines.join('\n') + '\n';
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const home = args.home ? path.resolve(args.home) : lib.resolveHome(process.cwd());
    // A close or set from this CLI is a person's edit: it stamps touched.
    const touched = new Date().toISOString().slice(0, 10);
    const writers = {
      add: ['Filed', (h, o) => addTicket(h, o, Date.now())],
      close: ['Closed', (h, o) => closeTicket(h, { ...o, touched })],
      set: ['Updated', (h, o) => setTicket(h, { ...o, touched })],
    };
    if (args.command === 'migrate-store') {
      if (!fs.existsSync(path.join(home, 'rstaff.json'))) throw new Error(`${home} has no rstaff.json: not a control repo`);
      const result = migrateStore(home);
      const from = (commit) => (commit ? `commit ${commit.slice(0, 12)}` : 'files git does not track');
      if (args.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      else if (result.already) process.stdout.write(`Already migrated (from ${from(result.already.from)}, ${result.already.at}). Nothing changed.\n`);
      else if (result.nothing) process.stdout.write('Nothing to migrate: this control repo has no legacy backlog/.\n');
      else process.stdout.write(`Copied ${result.copied.length ? result.copied.join(', ') : 'no files'} from ${from(result.from)} into var/store/. The legacy files are unchanged.\n`);
      if (result.warning) process.stderr.write(`lib-backlog: ${result.warning}.\n`);
    } else if (Object.prototype.hasOwnProperty.call(writers, args.command)) {
      const [verb, write] = writers[args.command];
      const result = write(home, args);
      if (args.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      else process.stdout.write(`${verb} ${result.ticket.id} in ${path.relative(home, result.file)}.\n`);
    } else {
      const parsed = readBacklog(home, args.repo);
      if (args.command === 'list') {
        if (args.json) process.stdout.write(JSON.stringify(parsed, null, 2) + '\n');
        else process.stdout.write(renderList(parsed));
      } else if (args.command === 'rank') {
        const backlogRoot = require('./locate.js').locate('rstaff-backlog');
        const state = backlogRoot ? require(path.join(backlogRoot, 'scripts', 'lib-state.js')) : null;
        const ranked = rank(parsed.tickets, {
          dispatch: state ? state.collectDispatch(home).filter((d) => d.live !== false)
            .map((d) => ({ ...d, repo: lib.slug(d.repo) })) : [],
          repos: [], ghAvailable: false,
        }, args.now === undefined ? Date.now() : args.now);
        ranked.gaps = [...parsed.gaps, ...ranked.gaps];
        if (args.json) process.stdout.write(JSON.stringify(ranked, null, 2) + '\n');
        else process.stdout.write(renderRanked(ranked));
      } else {
        const errors = [...gapErrors(parsed.gaps), ...validate(parsed.tickets)];
        if (args.json) process.stdout.write(JSON.stringify({ errors }, null, 2) + '\n');
        else if (errors.length) process.stdout.write(errors.join('\n') + '\n');
        if (errors.length) process.exit(1);
      }
    }
  } catch (e) {
    process.stderr.write(`lib-backlog: ${e.message}\n`);
    process.exit(1);
  }
}

module.exports = {
  parse, parseDir, validate, rank, parseArgs, readBacklog, renderSection, addTicket,
  closeTicket, setTicket, renderList, renderRanked, contentHash, sectionRange, touchLines, validDate, writeAtomic,
  storeDir, backlogDir, roadmapDir, backlogFile, roadmapFile, readMarker, gitDir, gitMarkerFile, snapshotDir, snapshotGenerations, storeProblem, assertMigrated, migrateStore,
};
