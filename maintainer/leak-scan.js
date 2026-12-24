#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { TextDecoder } = require('node:util');
const HASHED_TERMS = require('./leak-terms.json');

const ALLOWLIST = ['ryoochi0112'];
const MODEL_ID = /\b(?:gpt-\d+(?:\.\d+)?-[a-z0-9][a-z0-9._-]*|o\d+(?:-[a-z0-9][a-z0-9._-]*)?|claude-[a-z0-9][a-z0-9._-]*|gemini-[a-z0-9][a-z0-9._-]*|deepseek-[a-z0-9][a-z0-9._-]*|llama-[a-z0-9][a-z0-9._-]*|mistral-[a-z0-9][a-z0-9._-]*|qwen-[a-z0-9][a-z0-9._-]*)\b/gi;
const TERMS = [
  [['/Users', 'ryoochi'].join('/'), /\/Users\/ryoochi/gi],
  ['PROCESS-', /\bPROCESS-\d+\b/gi],
  ['SKILL-', /\bSKILL-\d+\b/gi],
  ['LEARNINGS L', /\bLEARNINGS\s+L\d+\b/gi],
];
const TICKET_PREFIXES = ['PROCESS', 'SKILL', 'TP', 'FEAT', 'MAINT', 'EXP', 'BLK', 'OD', 'SPIKE', 'INTEGRATION', 'AP', 'AI', 'DS', 'PM', 'ENG'];
const TICKET_ID = new RegExp(`\\b(${TICKET_PREFIXES.join('|')})-\\d+\\b`, 'gi');
const EMAIL = /\b[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})\b/gi;
// anthropic.com: the public co-author address Claude Code puts on commits it helped write.
const PUBLIC_EMAIL_DOMAINS = new Set(['users.noreply.github.com', 'example.invalid', 'anthropic.com']);

function sha256(text) {
  return crypto.hash ? crypto.hash('sha256', text, 'hex')
    : crypto.createHash('sha256').update(text).digest('hex');
}

function hashTerm(term) {
  const lower = term.toLowerCase();
  return { length: lower.length, sha256: sha256(lower) };
}

function hashTable(table = {}) {
  const digests = table.sha256 || [];
  return {
    lengths: [...new Set(table.lengths || [])],
    hashes: new Set(digests),
    labels: new Map(digests.map((digest, index) => [digest, index])),
    wordBounded: new Set(table.wordBounded || []),
    allowed: table.allowed || [],
  };
}

function hashedMatches(text, table, label = 'private-term') {
  const matches = new Set();
  const lower = text.toLowerCase();
  for (const length of table.lengths) {
    for (let start = 0; start + length <= lower.length; start++) {
      const digest = sha256(lower.slice(start, start + length));
      if (!table.hashes.has(digest)) continue;
      if (table.wordBounded.has(digest)
        && (/(?<=[\p{L}\p{N}_])$/u.test(lower.slice(0, start))
          || /^[\p{L}\p{N}_]/u.test(lower.slice(start + length)))) continue;
      matches.add(`${label}#${table.labels.get(digest)}`);
    }
  }
  return matches;
}

// Blanks every exact allowed text, matched by digest like the terms themselves.
function maskHashed(text, allowed) {
  let lower = text.toLowerCase();
  for (const { length, sha256: digest } of allowed) {
    for (let start = 0; start + length <= lower.length; start++) {
      if (sha256(lower.slice(start, start + length)) !== digest) continue;
      lower = lower.slice(0, start) + ' '.repeat(length) + lower.slice(start + length);
    }
  }
  return lower;
}

function maskAllowlisted(text, table) {
  let masked = text;
  for (const value of ALLOWLIST) {
    masked = masked.replace(new RegExp(value, 'gi'), (match) => ' '.repeat(match.length));
  }
  return masked.replace(MODEL_ID, (match) => {
    TICKET_ID.lastIndex = 0;
    return TICKET_ID.test(match)
      || TERMS.some(([, pattern]) => { pattern.lastIndex = 0; return pattern.test(match); })
      || hashedMatches(match, table).size
      ? match : ' '.repeat(match.length);
  });
}

function decodeText(buffer) {
  if (buffer.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch (_) {
    return null;
  }
}

function collectFiles(dir, files) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, files);
    else if (entry.isFile()) files.push(full);
  }
}

// The per-line rule set, built once per hash table. Returns the terms the scan
// would flag on one line of text. The shipped table applies only to shipped
// plugin text: plugins/** and the marketplace manifest.
function termMatcher(hashedTerms) {
  const table = hashTable(hashedTerms);
  const shipped = hashTable(hashedTerms.shipped);
  return (line, isShipped = false) => {
    const searchable = maskAllowlisted(line, table);
    const terms = hashedMatches(searchable, table);
    if (isShipped) {
      for (const term of hashedMatches(maskHashed(line, shipped.allowed), shipped, 'shipped-term')) terms.add(term);
    }
    for (const [term, pattern] of TERMS) {
      pattern.lastIndex = 0;
      if (pattern.test(searchable)) terms.add(term);
    }
    TICKET_ID.lastIndex = 0;
    for (const match of searchable.matchAll(TICKET_ID)) terms.add(`${match[1].toUpperCase()}-`);
    for (const match of line.matchAll(EMAIL)) {
      if (!PUBLIC_EMAIL_DOMAINS.has(match[1].toLowerCase())) terms.add('@company-email');
    }
    return terms;
  };
}

const lineTerms = termMatcher(HASHED_TERMS);

// Overrides replace the seed table; termsFile takes precedence over an injected table.
function scan(root, { all = false, hashedTerms = HASHED_TERMS, termsFile } = {}) {
  if (termsFile) hashedTerms = JSON.parse(fs.readFileSync(termsFile, 'utf8'));
  const base = path.resolve(root || process.cwd());
  const files = [];
  if (all) collectFiles(base, files);
  else {
    collectFiles(path.join(base, 'plugins'), files);
    const marketplace = path.join(base, '.claude-plugin', 'marketplace.json');
    if (fs.existsSync(marketplace) && fs.statSync(marketplace).isFile()) files.push(marketplace);
  }

  const terms = termMatcher(hashedTerms);
  const hits = [];
  for (const file of files.sort()) {
    const text = decodeText(fs.readFileSync(file));
    if (text === null) continue;
    const relative = path.relative(base, file).split(path.sep).join('/');
    const isShipped = relative.startsWith('plugins/') || relative === '.claude-plugin/marketplace.json';
    text.split(/\r?\n/).forEach((line, index) => {
      for (const term of terms(line, isShipped)) hits.push({ file: relative, line: index + 1, term });
    });
  }
  return hits;
}

function formatHits(hits) {
  return hits.map(hit => `${hit.file}:${hit.line} ${hit.term}\n`).join('');
}

function main(argv) {
  if (argv.length === 2 && argv[0] === '--hash') {
    process.stdout.write(`${JSON.stringify(hashTerm(argv[1]))}\n`);
    return 0;
  }
  let root = process.cwd();
  let all = false;
  let hasRoot = false;
  let termsFile;
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--all' && !all) all = true;
    else if (argv[index] === '--root' && !hasRoot && argv[index + 1]
      && !argv[index + 1].startsWith('--')) {
      root = argv[++index];
      hasRoot = true;
    } else if (argv[index] === '--terms' && !termsFile && argv[index + 1]
      && !argv[index + 1].startsWith('--')) {
      termsFile = argv[++index];
    } else {
      process.stderr.write('Usage: node maintainer/leak-scan.js [--root <dir>] [--all] [--terms <file>] | --hash <term>\n');
      return 2;
    }
  }

  const hits = scan(root, { all, termsFile });
  if (hits.length) {
    process.stdout.write(formatHits(hits));
    return 1;
  }
  process.stdout.write(`leak-scan: no hits in ${all ? 'all files' : 'plugins/** or .claude-plugin/marketplace.json'}\n`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { scan, lineTerms, TICKET_ID, hashTerm, formatHits };
