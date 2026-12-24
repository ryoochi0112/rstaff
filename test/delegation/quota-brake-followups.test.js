'use strict';
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const ROUTE = path.join(__dirname, '../..', 'plugins', 'rstaff-delegation', 'scripts', 'route.js');
const R = require(ROUTE);
const NOW = Date.parse('2026-11-20T00:00:00Z');
const SENTENCE = 'brake (rstaff.json codexQuota.weeklyBrakePercent)';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function home(lines) {
  const h = tmp('rstaff-followup-');
  fs.mkdirSync(path.join(h, 'var'));
  fs.writeFileSync(path.join(h, 'rstaff.json'), JSON.stringify({ codexQuota: { weeklyBrakePercent: 85 } }));
  fs.writeFileSync(path.join(h, 'var', 'usage.jsonl'), lines.join('\n') + '\n');
  return h;
}
const row = (ts, end, resetsAt) => JSON.stringify({
  id: `codex:${ts}:${end}`, timestamp: new Date(ts).toISOString(), adapter: 'codex',
  quota: { secondary: { start: end, end, ...(resetsAt === undefined ? {} : { resetsAt }), reset: false } },
});

test('both axes braked: the brake sentence appears once in reason', () => {
  const quotaBrake = { tripped: true, percent: 90, threshold: 85, resetsAt: null,
    reason: `codex weekly quota 90% >= 85% ${SENTENCE}` };
  const t = R.resolveRoute({ risk: 'low', impl: 'auto', reviewer: 'auto', codexAvailable: true, quotaBrake });
  assert.equal(t.reason.split(SENTENCE).length - 1, 1);
  assert.ok(t.implReason.includes(SENTENCE));
});

test('a codex reading without resetsAt goes stale after 24 hours', () => {
  const ts = NOW - 30 * 3600 * 1000;
  const h = home([row(ts, 95)]);
  assert.equal(R.readQuotaBrake({ home: h, nowMs: ts + 25 * 3600 * 1000 }), null);
  const fresh = R.readQuotaBrake({ home: h, nowMs: ts + 3600 * 1000 });
  assert.equal(fresh.tripped, true);
  // A reading that has a future resetsAt keeps braking however old it is.
  const old = ts + 72 * 3600 * 1000;
  const withReset = R.readQuotaBrake({ home: home([row(ts, 95, old / 1000 + 3600)]), nowMs: old });
  assert.equal(withReset.tripped, true);
});

test('equal timestamps: the later line wins', () => {
  const ts = NOW - 1000;
  const reset = NOW / 1000 + 3600;
  const a = row(ts, 50, reset);
  const b = row(ts, 90, reset);
  assert.equal(R.readQuotaBrake({ home: home([a, b]), nowMs: NOW }).percent, 90);
  assert.equal(R.readQuotaBrake({ home: home([b, a]), nowMs: NOW }).percent, 50);
});

test('resolve with no control repo warns once about RSTAFF_HOME', () => {
  const dir = tmp('rstaff-followup-run-');
  const ledger = path.join(dir, 'ledger.md');
  fs.writeFileSync(ledger, '# Tasks\nimpl: auto\nreviewer: auto\n\n## T1: One\n- status: pending\n- risk: low\n- route: pending\n');
  const product = tmp('rstaff-followup-product-');
  const run = (extra) => {
    const env = { ...process.env, HOME: tmp('rstaff-followup-home-'), RSTAFF_CODEX_HOME: tmp('rstaff-followup-codex-'), ...extra };
    if (!extra.RSTAFF_HOME) delete env.RSTAFF_HOME;
    return spawnSync(process.execPath, [ROUTE, 'resolve', '--ledger', ledger, '--task', 'T1'], { cwd: product, env, encoding: 'utf8' });
  };
  const bare = run({});
  assert.equal(bare.status, 0, bare.stderr);
  assert.equal(bare.stderr.split('RSTAFF_HOME').length - 1, 1, bare.stderr);
  JSON.parse(bare.stdout);
  const withHome = tmp('rstaff-followup-ctl-');
  fs.writeFileSync(path.join(withHome, 'rstaff.json'), '{}\n');
  const ok = run({ RSTAFF_HOME: withHome });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(!ok.stderr.includes('RSTAFF_HOME'), ok.stderr);
});
