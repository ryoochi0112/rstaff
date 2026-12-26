#!/usr/bin/env node
// UserPromptSubmit: name the one recipe row that fits the prompt, so the agent
// reaches for that row's skill. The keyword rules are word weights learned at run
// time from route-corpus.tsv, example prompts labelled by recipe row. There is no
// model call, no child process and no network: the limit is 0.2 s per prompt.
// It only adds context and never blocks. Any internal error passes the prompt
// with one stderr line. RSTAFF_ROUTER=off silences it.
'use strict';
process.on('uncaughtException', (e) => {
  try { process.stderr.write(`rstaff: route internal error (${e && e.message}); passing without a route\n`); } catch (_) {}
  process.exit(0);
});
const fs = require('fs');
const path = require('path');
const R = require('../scripts/lib-recipes.js');

const CORPUS = path.join(__dirname, '..', 'route-corpus.tsv');
// The corpus label for a prompt that is not a task to route.
const NONE = 'NONE';
// A row whose Skill cell says this is one the human types. The router may pick it,
// or any other row naming the same skill, and then stays silent.
const HUMAN_TYPED = 'typed by the human';
// A subagent's report re-enters the session as a prompt in one of these frames: a
// hand-back, or a background task's notification when the turn had already ended.
// It is the agent's own work coming back, not a new task from the human.
// Status blocks the app puts in front of the human's prompt, e.g. the linked
// sessions. They are never part of the task, so the rules below see the prompt
// without them. Only leading blocks go: the same tag later on is text the human pasted.
const REMINDERS = /^(?:\s*<system-reminder>[\s\S]*?<\/system-reminder>)+/;
// The echo of a shell command the human ran with `!` re-enters in a third frame, and
// the app's report on sessions this one started in a fourth.
const FRAMES = ['<agent-message', '<task-notification>', '<bash-input>', '<side-sessions-event>'];
// A whole prompt that is only a reply, with no task in it.
const REPLY = /^(?:yes|yep|yeah|y|no|nope|n|ok|okay|k|sure|thanks|thank you|thx|ty|go|go ahead|continue|proceed|done|did|lgtm|sounds good|great|nice|cool|perfect|got it)$/;
// A pick from lettered options the agent offered: "A", "B: Fix both", "A + C. no need".
// The punctuation keeps a task that starts with the article "A" routable.
const OPTION = /^[A-H](?:\s*[+&,]\s*[A-H])*(?:\s*[:.,)]|$)/;
// A reply button's label: at most 4 words and 24 characters, as the app draws them.
// No corpus task is this short. A short typed task such as "ci failed" goes silent
// too: in past sessions such prompts were nearly all replies, routed wrong.
const isLabel = (text) => text.length <= 24 && text.split(/\s+/).length <= 4;

const STOP = new Set('a an the to of and or in on for it is this that i we you me my our with be can as at by from do so if are was what'.split(' '));
const stem = (word) => word.replace(/(?:ing|ed|es|s|ly)$/, '');

// A prompt's features: its stemmed words and adjacent word pairs, stop words dropped.
function features(text) {
  const w = String(text).toLowerCase().replace(/[‘’]/g, "'").split(/[^a-z0-9']+/)
    .filter((x) => x && !STOP.has(x)).map(stem);
  return [...new Set([...w, ...w.slice(1).map((x, i) => `${w[i]}_${x}`)])];
}

// Labelled corpus rows [{ label, prompt }], header dropped.
function examples(corpus) {
  return corpus.split('\n').slice(1).filter((l) => l.trim())
    .map((line) => { const [label, prompt = ''] = line.split('\t'); return { label: label.trim(), prompt }; });
}

// Naive Bayes counts per label, labels in recipes.md row order (NONE last) so
// that order breaks a tie: { labels: [{ label, docs, counts, total }], vocab, n }.
function train(corpus, recipes) {
  const order = [...R.rows(recipes).map((r) => r.task), NONE];
  const byLabel = new Map();
  const vocab = new Set();
  const rows = examples(corpus);
  for (const { label, prompt } of rows) {
    if (!byLabel.has(label)) byLabel.set(label, { label, docs: 0, counts: new Map(), total: 0 });
    const c = byLabel.get(label);
    c.docs += 1;
    for (const f of features(prompt)) { c.counts.set(f, (c.counts.get(f) || 0) + 1); c.total += 1; vocab.add(f); }
  }
  const rank = (l) => (order.includes(l) ? order.indexOf(l) : order.length);
  return { labels: [...byLabel.values()].sort((a, b) => rank(a.label) - rank(b.label)), vocab, n: rows.length };
}

// The most likely label for `text` and its posterior share among all labels, or
// undefined when no feature is in the corpus.
const ALPHA = 0.3;
function classify(model, text) {
  const known = features(text).filter((f) => model.vocab.has(f));
  if (!known.length) return undefined;
  const scores = model.labels.map((c) => {
    let s = Math.log(c.docs / model.n);
    for (const f of known) s += Math.log(((c.counts.get(f) || 0) + ALPHA) / (c.total + ALPHA * model.vocab.size));
    return [c.label, s];
  });
  let [best, top] = scores[0];
  for (const [label, s] of scores) if (s > top) [best, top] = [label, s];
  const sum = scores.reduce((acc, [, s]) => acc + Math.exp(s - top), 0);
  return { label: best, p: 1 / sum };
}

// Below this posterior share the router names nothing. The classifier always has a
// top row, even for a prompt no row fits (a settings change, a status question), and
// on real prompts those wrong picks were mostly unsure ones.
const FLOOR = 0.75;

// The router block for `prompt`, or '' when it routes nothing.
function route(prompt, recipes, corpus, opts) {
  const text = String(prompt || '').replace(REMINDERS, '').trim();
  const bare = text.toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text || text.startsWith('/') || FRAMES.some((frame) => text.startsWith(frame))
    || REPLY.test(bare) || OPTION.test(text) || isLabel(text)) return '';
  const pick = classify(train(corpus, recipes), text);
  if (!pick || pick.p < FLOOR || pick.label === NONE) return '';
  const { label } = pick;
  const rows = R.rows(recipes);
  const row = rows.find((r) => r.task === label);
  if (!row) throw new Error(`corpus label "${label}" is not a row of recipes.md`);
  const human = new Set(rows.filter((r) => r.cell.includes(HUMAN_TYPED)).flatMap((r) => r.skills));
  const [skill] = row.skills;
  if (!skill || row.skills.some((s) => human.has(s))) return '';
  // Never order a first call to a skill that this session cannot load.
  if (!R.pluginDir(skill.split(':')[0], opts)) return '';
  const rest = row.cell.split('`').slice(2).join('`').replace(/^[\s,]+/, '').trim();
  // The nudge names the first tool call: a plain "use X before you start" let the
  // model read code first and never come back to the skill.
  const first = 'Make it before you read, search or run anything else';
  const head = `rstaff route: this prompt matches the recipe row "${row.task}".\n`;
  const why = rest ? ` (${rest})` : '';
  const note = recipes.match(/`([^`]*<name>[^`]*)`/);
  if (skill.startsWith('pstack:') && note) {
    const file = R.render(note[1], opts).replace('<name>', skill.slice('pstack:'.length));
    return `${head}Your first tool call is the Read tool on ${file} (the Skill tool refuses pstack: skills; do not read it with Bash). ${first}, then follow \`${skill}\`${why}.`;
  }
  return `${head}Your first tool call is the Skill tool with skill \`${skill}\`. ${first}, then follow the skill${why}.`;
}

module.exports = { CORPUS, NONE, examples, route };

if (require.main === module) {
  if (process.env.RSTAFF_ROUTER === 'off') process.exit(0);
  const { readEventStrict, warn, emitContext } = require('./lib');
  const { event, malformed } = readEventStrict();
  if (malformed) {
    warn('route received a malformed event; passing without a route');
    process.exit(0);
  }
  const block = route(event.prompt || event.user_prompt || '', R.read(), fs.readFileSync(CORPUS, 'utf8'));
  if (block) emitContext('UserPromptSubmit', block);
}
