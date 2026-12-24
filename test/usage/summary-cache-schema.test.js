'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const U = require(path.join(__dirname, '..', '..', 'plugins', 'rstaff-usage', 'scripts', 'usage.js'));

function setup(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const file = path.join(dir, 'usage.jsonl');
  U.appendRecord(file, { id: 'a', timestamp: '2026-07-28T00:00:00Z', measured: false });
  U.appendRecord(file, { id: 'b', timestamp: '2026-07-28T00:00:01Z', measured: false });
  return { dir, file, cacheFile: `${file}.summary-cache.json` };
}

test('a cache from an older release (no schema part) is recomputed', () => {
  const { dir, file, cacheFile } = setup('rstaff-usage-schema-');
  const now = Date.parse('2026-07-28T00:00:00Z');
  try {
    U.summarizeCached(file, now, 30);
    const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    assert.match(cache.fingerprint, /\|schema:/);
    cache.fingerprint = cache.fingerprint.split('|').filter((p) => !p.startsWith('schema:')).join('|');
    delete cache.groups[0].runs;
    fs.writeFileSync(cacheFile, JSON.stringify(cache) + '\n');

    const groups = U.summarizeCached(file, now, 30);
    assert.equal(groups[0].runs, 2);
    const after = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    assert.match(after.fingerprint, /\|schema:/);
    assert.equal(after.groups[0].runs, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a cache with the current key is still reused', () => {
  const { dir, file, cacheFile } = setup('rstaff-usage-schema-reuse-');
  const now = Date.parse('2026-07-28T00:00:00Z');
  try {
    U.summarizeCached(file, now, 30);
    const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    cache.groups[0].sentinel = 'from-cache';
    fs.writeFileSync(cacheFile, JSON.stringify(cache) + '\n');
    assert.equal(U.summarizeCached(file, now, 30)[0].sentinel, 'from-cache');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The schema version only helps if it moves with the shape. Changing a field list
// here without bumping SUMMARY_SCHEMA_VERSION in usage.js lets old caches through.
const SHAPES = {
  1: {
    groups: ['cacheWriteInputTokens', 'cachedInputTokens', 'fiveHourDelta', 'fiveHourRuns', 'inputTokens',
      'measuredRuns', 'outputTokens', 'quotaRuns', 'quotaTokens', 'reasoningOutputTokens', 'route', 'runs',
      'totalTokens', 'unmeasuredRuns', 'weeklyDelta', 'weeklyRuns'],
    verdicts: ['block', 'firstPass', 'firstPassRate', 'firstVerdicts', 'pass', 'passRate', 'verdicts', 'writer'],
  },
};

test('the cached summary shape matches the field list pinned for the schema version', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-usage-schema-shape-'));
  const file = path.join(dir, 'usage.jsonl');
  const now = Date.parse('2026-10-02T00:00:00Z');
  try {
    U.appendRecord(file, { id: 'w', timestamp: '2026-10-01T00:00:00Z', adapter: 'codex', mode: 'execute',
      model: 'x', label: 'r/s/T1/implement', attempt: 1, measured: false });
    U.appendRecord(file, { id: 'v', timestamp: '2026-10-01T00:01:00Z', adapter: 'review', mode: 'verdict',
      model: '-', label: 'r/s/T1', attempt: 1, verdict: 'pass', measured: false });
    const { groups, verdicts } = U.loadSummary(file, now, 30);
    const cache = JSON.parse(fs.readFileSync(`${file}.summary-cache.json`, 'utf8'));
    const version = Number(/\|schema:(\d+)/.exec(cache.fingerprint)[1]);
    const pinned = SHAPES[version];
    const hint = `summary shape changed: bump SUMMARY_SCHEMA_VERSION in usage.js (now ${version}) and pin the new field list here`;
    assert.ok(pinned, hint);
    assert.deepEqual(Object.keys(groups[0]).sort(), pinned.groups, hint);
    assert.deepEqual(Object.keys(verdicts[0]).sort(), pinned.verdicts, hint);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
