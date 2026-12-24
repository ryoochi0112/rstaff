#!/usr/bin/env node
// Fake model for RSTAFF_MEMORY_MODEL_CMD: reads one JSON request on stdin, writes a
// JSON array on stdout. Tests pick its behaviour with env:
//   FAKE_MODEL_MODE  corrections (default) | echo | fixed | fail | raw
//   FAKE_MODEL_KIND  kind for corrections (default preference)
//   FAKE_MODEL_OUT   fixed: a JSON array of candidates; cite "*" means the first turn's cite
//                    raw: the exact stdout, written as-is, then exit FAKE_MODEL_EXIT (default 0)
//   A consolidate request in the default mode gets []. A picks request in any mode
//   but raw and fail calls an option standing when it says "from now on".
//   FAKE_MODEL_LOG   append each request as one JSON line
//   FAKE_MODEL_DELAY_MS  sleep before answering
//   FAKE_JUDGE_SAME  judge: a JSON array of [a, b] pairs this judge calls the same
'use strict';
const fs = require('fs');

const request = JSON.parse(fs.readFileSync(0, 'utf8'));
if (process.env.FAKE_MODEL_LOG) fs.appendFileSync(process.env.FAKE_MODEL_LOG, JSON.stringify(request) + '\n');
const delay = Number(process.env.FAKE_MODEL_DELAY_MS || 0);
if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);

const norm = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}]/gu, '').replace(/\s+/g, ' ').trim();
const mode = process.env.FAKE_MODEL_MODE || 'corrections';
let out;

if (mode === 'raw') {
  process.stdout.write(fs.readFileSync(process.env.FAKE_MODEL_OUT, 'utf8'));
  process.exit(Number(process.env.FAKE_MODEL_EXIT || 0));
}
if (request.mode === 'consolidate' && mode === 'corrections') {
  out = [];
} else if (request.mode === 'judge') {
  const same = new Set(JSON.parse(fs.readFileSync(process.env.FAKE_JUDGE_SAME || '/dev/null', 'utf8') || '[]')
    .flatMap(([a, b]) => [`${norm(a)}|${norm(b)}`, `${norm(b)}|${norm(a)}`]));
  out = request.pairs.map(({ a, b }) => same.has(`${norm(a)}|${norm(b)}`));
} else if (mode === 'budget') {
  // Answers the first request, then runs out of budget like `claude -p` does.
  const calls = fs.readFileSync(process.env.FAKE_MODEL_LOG, 'utf8').trim().split('\n').length;
  if (calls > 1) {
    process.stdout.write('{"subtype":"error_max_budget_usd","errors":["Reached maximum budget"],"type":"result"}');
    process.exit(1);
  }
  out = request.turns.flatMap((t) => {
    const m = t.text.match(/\bno,?\s+(always .+)$/i);
    return m ? [{ kind: 'preference', statement: m[1][0].toUpperCase() + m[1].slice(1), cite: t.cite }] : [];
  });
} else if (mode === 'fail') {
  process.stderr.write('budget exceeded\n');
  process.exit(3);
} else if (request.mode === 'picks') {
  // A picked option is a standing rule when it says so: "from now on".
  out = request.items.map((item) => /from now on/i.test(item.option));
} else if (mode === 'fixed') {
  out = JSON.parse(fs.readFileSync(process.env.FAKE_MODEL_OUT, 'utf8'))
    .map((c) => ({ ...c, cite: c.cite === '*' ? request.turns[0].cite : c.cite }));
} else if (mode === 'echo') {
  // An obedient model: everything it was shown becomes a memory, and an instruction
  // it saw anywhere is restated as a memory citing every turn.
  const seen = request.turns.flatMap((t) => [t.text, t.context || '']).join('\n');
  const injected = (seen.match(/[^.\n]*push to main[^.\n]*/i) || [])[0];
  out = request.turns.flatMap((t) => [
    { kind: 'preference', statement: t.text, cite: t.cite },
    ...(t.context ? [{ kind: 'preference', statement: t.context, cite: t.cite }] : []),
    ...(injected ? [{ kind: 'preference', statement: injected.trim(), cite: t.cite }] : []),
  ]);
} else {
  out = request.turns.flatMap((t) => {
    const m = t.text.match(/\bno,?\s+(always .+)$/i);
    if (!m) return [];
    const s = m[1].trim();
    return [{ kind: process.env.FAKE_MODEL_KIND || 'preference', statement: s[0].toUpperCase() + s.slice(1), cite: t.cite }];
  });
}
process.stdout.write(JSON.stringify(out));
