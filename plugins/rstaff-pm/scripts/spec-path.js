'use strict';
// Picks the /spec path for a backlog ticket: refused when it is closed, the fast path when a
// fresh interview already answered it, else the full interview. Prints the first line of the reply.

const FRESH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLOSED = new Set(['done', 'wontfix']);

const empty = value => { const text = String(value ?? '').trim(); return text === '' || text === '-'; };

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Checked in order; the first rule that returns a reason sends the ticket to the full interview.
const FULL_INTERVIEW_RULES = [
  ticket => ticket.source !== 'interview' && `source is ${empty(ticket.source) ? '-' : ticket.source}, not interview`,
  ticket => empty(ticket.falsifier) && 'falsifier is empty',
  ticket => empty(ticket['cheapest-test']) && 'cheapest-test is empty',
  (ticket, seen) => !seen.date && 'no valid filed or touched date',
  (ticket, seen) => seen.days > FRESH_DAYS
    && `last touched ${seen.date}, ${seen.days} days ago (over ${FRESH_DAYS})`,
];

function specPath(ticket, today) {
  if (CLOSED.has(ticket.status)) return { path: 'refused', line: `${ticket.id} is ${ticket.status}; reopen it before /spec.` };
  // A date later than today counts as today, so a ticket is never a negative number of days old.
  const [filed, touched] = [ticket.filed, ticket.touched].map(value => (validDate(value) ? (value > today ? today : value) : null));
  const date = [filed, touched].filter(Boolean).sort().pop() || null;
  const seen = { date, days: date && Math.round((Date.parse(today) - Date.parse(date)) / DAY_MS) };
  for (const rule of FULL_INTERVIEW_RULES) {
    const reason = rule(ticket, seen);
    if (reason) return { path: 'full', line: `Full interview: ${ticket.id} — ${reason}.` };
  }
  const label = touched && (!filed || touched > filed)
    ? `${filed ? `interviewed ${filed}, ` : ''}last touched ${touched}`
    : `interviewed ${filed}`;
  return { path: 'fast', line: `Fast path: ${ticket.id} — ${label}, ${seen.days} days ago.` };
}

module.exports = { specPath };

if (require.main === module) {
  const fail = message => { process.stderr.write(`spec-path: ${message}\n`); process.exitCode = 1; };
  const args = process.argv.slice(2);
  const id = args[0];
  const todayAt = args.indexOf('--today');
  const today = todayAt >= 0 ? args[todayAt + 1] : new Date().toISOString().slice(0, 10);
  if (!id || id.startsWith('--')) fail('usage: spec-path.js <ID> [--today YYYY-MM-DD] < list.json');
  else if (!validDate(today)) fail(`--today must be YYYY-MM-DD, got ${today}`);
  else {
    let input = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => { input += chunk; });
    process.stdin.on('end', () => {
      let tickets;
      try { tickets = JSON.parse(input).tickets; } catch (_) { return fail('cannot read the backlog list JSON on stdin'); }
      if (!Array.isArray(tickets)) return fail('backlog list JSON has no tickets array');
      const ticket = tickets.find(entry => entry && entry.id === id);
      if (!ticket) return fail(`${id} is not in the backlog`);
      const { path, line } = specPath(ticket, today);
      if (path === 'refused') return fail(line);
      process.stdout.write(`${line}\n`);
    });
  }
}
