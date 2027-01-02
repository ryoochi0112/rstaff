'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const runner = require('../../maintainer/run-evals.js');
const comp = require('../../maintainer/lib-eval-competitors.js');

const RUNNER = path.resolve(__dirname, '../../maintainer/run-evals.js');

// Sandbox repo: marketplace mk lists a-d; plugins a and b own skill "foo", b also "bar";
// c has evals but no skills; d has neither. b declares the peer pstack@cursor-plugins,
// which a fixture plugin cache (RSTAFF_PLUGINS_HOME) holds unless { peer: false }.
function fixture({ peer = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-runevals-'));
  const repo = path.join(root, 'repo');
  const writeJson = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  const evalCase = (plugin, suite, tags) => writeJson(path.join(repo, 'plugins', plugin, 'evals', suite, '01', 'case.yaml'),
    { name: `${suite}-01`, tags, graders: [] });
  const plugin = (name, { skills = [], evals = true, deps = ['rstaff'] } = {}) => {
    const dir = path.join(repo, 'plugins', name);
    writeJson(path.join(dir, '.claude-plugin', 'plugin.json'), { name, version: `0.0.${name.charCodeAt(0) - 96}`, dependencies: deps });
    for (const s of skills) fs.mkdirSync(path.join(dir, 'skills', s), { recursive: true });
    if (evals) fs.mkdirSync(path.join(dir, 'evals'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'commands'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'commands', `${name}-cmd.md`), '---\ndescription: x\n---\nx\n');
    writeJson(path.join(dir, 'hooks', 'hooks.json'), { hooks: {} });
  };
  plugin('a', { skills: ['foo'] });
  plugin('b', { skills: ['foo', 'bar'], deps: ['rstaff', 'pstack@cursor-plugins'] });
  plugin('c');
  plugin('d', { skills: ['foo'], evals: false });
  evalCase('a', 'foo-trigger', ['foo', 'trigger']);
  evalCase('a', 'foo-compliance', ['foo', 'compliance']);
  evalCase('b', 'foo-trigger', ['foo', 'trigger']);
  evalCase('b', 'bar-trigger', ['bar', 'trigger']);
  evalCase('b', 'bar-compliance', ['bar', 'compliance']);
  evalCase('c', 'c-compliance', ['compliance']);
  writeJson(path.join(repo, '.claude-plugin', 'marketplace.json'), { name: 'mk',
    plugins: ['a', 'b', 'c', 'd'].map((n) => ({ name: n, source: `./plugins/${n}` })) });
  const home = path.join(root, 'plugins-home');
  const peerDir = path.join(home, 'cache', 'cursor-plugins', 'pstack', '9.9.9');
  writeJson(path.join(peerDir, 'plugin.json'), { name: 'pstack', version: '9.9.9', dependencies: ['x'] });
  fs.mkdirSync(path.join(peerDir, 'skills', 'poteto-mode'), { recursive: true });
  fs.mkdirSync(path.join(peerDir, 'commands'), { recursive: true });
  fs.writeFileSync(path.join(peerDir, 'commands', 'peer-cmd.md'), 'x');
  writeJson(path.join(home, 'installed_plugins.json'), { version: 2,
    plugins: peer ? { 'pstack@cursor-plugins': [{ scope: 'user', installPath: peerDir, version: '9.9.9' }] } : {} });
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(root, 'calls.jsonl');
  // Stub records argv, the target manifest and every case.yaml in the target; prints a
  // `run 1/1` line like the CLI. Exit code comes from STUB_EXIT; STUB_SIGNAL kills it instead.
  fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const target = argv[2];
const manifest = JSON.parse(fs.readFileSync(target + '/.claude-plugin/plugin.json', 'utf8'));
const cases = fs.globSync('evals/**/case.yaml', { cwd: target }).sort()
  .map((f) => ({ file: f, ...JSON.parse(fs.readFileSync(path.join(target, f), 'utf8')) }));
const competitors = (fs.existsSync(target + '/eval-competitors') ? fs.readdirSync(target + '/eval-competitors').sort() : [])
  .map((name) => {
    const dir = path.join(target, 'eval-competitors', name);
    const file = fs.existsSync(dir + '/.claude-plugin/plugin.json') ? dir + '/.claude-plugin/plugin.json' : dir + '/plugin.json';
    return { name, dir, manifest: JSON.parse(fs.readFileSync(file, 'utf8')), evals: fs.existsSync(dir + '/evals'),
      commands: fs.existsSync(dir + '/commands'), skills: fs.existsSync(dir + '/skills') ? fs.readdirSync(dir + '/skills').sort() : [],
      hooks: fs.existsSync(dir + '/hooks/hooks.json') };
  });
fs.appendFileSync(process.env.ARGV_LOG, JSON.stringify({ argv, manifest, cases, competitors }) + '\\n');
console.log('  case run 1/1: score 1.00');
// Like the real CLI, write aggregate-result.json into --output-dir; STUB_AGG overrides it.
const outDir = argv[argv.indexOf('--output-dir') + 1];
if (!process.env.STUB_NO_AGG) fs.writeFileSync(outDir + 'aggregate-result.json', process.env.STUB_AGG || '{"cases":[]}');
if (process.env.STUB_REPORT) fs.writeFileSync(outDir + 'report.html', process.env.STUB_REPORT);
if (process.env.STUB_SIGNAL) process.kill(process.pid, process.env.STUB_SIGNAL);
process.exit(Number(process.env.STUB_EXIT || 0));
`, { mode: 0o755 });
  const tmp = path.join(root, 'tmp');
  const out = path.join(root, 'out');
  const env = {
    ...process.env, PATH: `${bin}:${process.env.PATH}`, ARGV_LOG: log,
    RSTAFF_EVALS_TMP: tmp, RSTAFF_EVALS_OUT: out, RSTAFF_PLUGINS_HOME: home,
  };
  const run = (args, extra = {}) => spawnSync(process.execPath, [RUNNER, ...args], {
    cwd: repo, env: { ...env, ...extra }, encoding: 'utf8',
  });
  const calls = () => (fs.existsSync(log)
    ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { root, repo, tmp, out, home, env, run, calls };
}

test('owner selection: sorted owners with skill + evals; none -> exit 1', () => {
  const f = fixture();
  const r = f.run(['--skill', 'foo']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(f.calls().map((c) => path.basename(c.argv[2])), ['a', 'a', 'b']);
  const bar = fixture();
  assert.equal(bar.run(['--skill', 'bar']).status, 0);
  assert.deepEqual(bar.calls().map((c) => path.basename(c.argv[2])), ['b', 'b']);
  const none = fixture();
  const miss = none.run(['--skill', 'nope']);
  assert.equal(miss.status, 1);
  assert.match(miss.stderr, /No eval owner for skill: nope/);
  assert.equal(none.calls().length, 0);
  const all = fixture();
  assert.equal(all.run(['--skill', '', '--case', '', '--runs', '', '--keep-temp', '', '--competitors', '']).status, 0);
  assert.deepEqual(all.calls().map((c) => path.basename(c.argv[2])), ['a', 'a', 'b', 'b', 'c']);
  const nocase = fixture();
  const empty = nocase.run(['--skill', 'foo', '--case', 'foo-nothing-*']);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /No eval case in plugins\/a matches foo-nothing-\*/);
  assert.equal(nocase.calls().length, 0);
});

test('argument validation exits 2 without running the CLI', () => {
  const f = fixture();
  assert.equal(f.run(['--case', 'x-*']).status, 2);
  for (const bad of ['0', '-1', 'abc', '1.5', '2x']) {
    assert.equal(f.run(['--skill', 'foo', '--runs', bad]).status, 2, bad);
  }
  assert.equal(f.run(['--skill', 'foo', '--competitors', 'no']).status, 2);
  assert.equal(f.calls().length, 0);
});

test('argv to the CLI is exact; case default and override; runs; keep-temp', () => {
  const f = fixture();
  const r = f.run(['--skill', 'bar']);
  assert.equal(r.status, 0, r.stderr);
  const [trigger, rest] = f.calls();
  for (const [call, keep] of [[trigger, ['--keep-temp', '--allow-tools', 'Skill']], [rest, []]]) {
    const target = call.argv[2];
    assert.ok(target.startsWith(f.tmp + path.sep));
    assert.equal(path.basename(target), 'b');
    const outDir = call.argv[call.argv.indexOf('--output-dir') + 1];
    assert.match(outDir, new RegExp(`^${f.out}/b/\\d{8}T\\d{6}Z(-2)?/$`));
    // Trigger runs always keep the CLI scaffold: its trace names the skill that won.
    assert.deepEqual(call.argv, ['plugin', 'eval', target, '--ablation', 'none', '--no-publish',
      '--trust-plugin', '--threshold', '0.6', '--case', 'bar-*', ...keep,
      '--output-dir', outDir, '--report', `${outDir}report.html`]);
  }

  const g = fixture();
  g.run(['--skill', 'bar', '--case', 'bar-trigger-01', '--runs', '3', '--keep-temp', '1']);
  assert.equal(g.calls().length, 1);
  const a = g.calls()[0].argv;
  assert.deepEqual(a.slice(9, 16), ['--case', 'bar-trigger-01', '--runs', '3', '--keep-temp', '--allow-tools', 'Skill']);
  assert.equal(a[16], '--output-dir');
  const h = fixture();
  h.run(['--skill', 'bar', '--case', 'bar-compliance-01', '--keep-temp', '1']);
  assert.deepEqual(h.calls()[0].argv.slice(9, 12), ['--case', 'bar-compliance-01', '--keep-temp']);

  const s = fixture();
  s.run([]);
  assert.ok(!s.calls()[0].argv.includes('--case'));
});

test('stub sees a copy under the copy root with dependencies stripped; source untouched', () => {
  const f = fixture();
  f.run(['--skill', 'foo']);
  for (const c of f.calls()) {
    assert.ok(path.resolve(c.argv[2]).startsWith(f.tmp + path.sep));
    assert.equal('dependencies' in c.manifest, false);
  }
  const src = JSON.parse(fs.readFileSync(path.join(f.repo, 'plugins/a/.claude-plugin/plugin.json'), 'utf8'));
  assert.deepEqual(src.dependencies, ['rstaff']);
});

test('prints copy root and results dir; nothing under plugins/*/evals/results', () => {
  const f = fixture();
  const r = f.run(['--skill', 'foo']);
  assert.ok(r.stdout.includes(`eval copy root: ${f.tmp}\n`));
  for (const p of ['a', 'b']) {
    const m = r.stdout.match(new RegExp(`eval results: (${f.out}/${p}/\\d{8}T\\d{6}Z(-\\d)?)\\n`));
    assert.ok(m, r.stdout);
    assert.ok(fs.statSync(m[1]).isDirectory());
  }
  assert.deepEqual(fs.globSync('plugins/*/evals/results', { cwd: f.repo }), []);
});

test('same-second results dirs get -2, -3 suffixes', () => {
  const f = fixture();
  const RealDate = Date;
  const fixed = new RealDate('2026-01-02T03:04:05.678Z');
  global.Date = class extends RealDate { constructor(...a) { return a.length ? new RealDate(...a) : new RealDate(fixed); } };
  const cwd = process.cwd();
  const log = console.log;
  const printed = [];
  try {
    process.chdir(f.repo);
    console.log = (m) => printed.push(m);
    for (let i = 0; i < 3; i++) assert.equal(runner.main(['--skill', 'bar'], f.env), 0);
  } finally { global.Date = RealDate; console.log = log; process.chdir(cwd); }
  const dirs = printed.filter((l) => l.startsWith('eval results: ')).map((l) => path.basename(l));
  assert.deepEqual(dirs, ['20260102T030405Z', ...[2, 3, 4, 5, 6].map((n) => `20260102T030405Z-${n}`)]);
});

test('CLI failure code propagates; the failed plugin finishes its groups, later plugins do not run', () => {
  const f = fixture();
  const r = f.run(['--skill', 'foo'], { STUB_EXIT: '7' });
  assert.equal(r.status, 7);
  assert.deepEqual(f.calls().map((c) => [path.basename(c.argv[2]), c.cases.map((k) => k.name)]),
    [['a', ['foo-trigger-01']], ['a', ['foo-compliance-01']]]);
  const ok = fixture();
  assert.equal(ok.run([], { STUB_EXIT: '0' }).status, 0);
  assert.equal(ok.calls().length, 5);
});

test('an interrupted CLI run stops the sweep at once with its exit code', () => {
  for (const extra of [{ STUB_EXIT: '130' }, { STUB_SIGNAL: 'SIGINT' }]) {
    const f = fixture();
    const r = f.run(['--skill', 'foo'], extra);
    assert.equal(r.status, 130, JSON.stringify(extra) + r.stderr);
    assert.deepEqual(f.calls().map((c) => c.cases.map((k) => k.name)), [['foo-trigger-01']], JSON.stringify(extra));
    assert.deepEqual(fs.readdirSync(f.tmp), [], JSON.stringify(extra));
  }
});

test('copy root is empty after exit 0 and exit 1; kept with --keep-temp', () => {
  for (const code of ['0', '1']) {
    const f = fixture();
    assert.equal(f.run(['--skill', 'foo'], { STUB_EXIT: code }).status, Number(code));
    assert.deepEqual(fs.readdirSync(f.tmp), [], `exit ${code}`);
  }
  const k = fixture();
  const r = k.run(['--skill', 'bar', '--keep-temp', '1']);
  const m = r.stdout.match(/eval copy kept: (\S+)\n/);
  assert.ok(m, r.stdout);
  assert.equal(fs.globSync('copy-*/b/.claude-plugin/plugin.json', { cwd: m[1] }).length, 1);
  assert.ok(m[1].startsWith(k.tmp + path.sep));
});

test('a build that throws after mkdtemp does not leak a copy root', () => {
  const f = fixture();
  fs.rmSync(path.join(f.repo, 'plugins/a/.claude-plugin/plugin.json'));
  const r = f.run(['--skill', 'foo', '--competitors', 'off']);
  assert.notEqual(r.status, 0);
  assert.equal(f.calls().length, 0);
  assert.deepEqual(fs.readdirSync(f.tmp), []);
});

test('signal cleanup removes the active copy and exits 128+signal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-sig-'));
  fs.writeFileSync(path.join(dir, 'x'), '1');
  runner._setActive(dir);
  runner.cleanupActive();
  assert.equal(fs.existsSync(dir), false);
  assert.equal(runner.signalExitCode('SIGINT'), 130);
  assert.equal(runner.signalExitCode('SIGTERM'), 143);
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-sig-'));
  runner._setActive(dir2);
  const realExit = process.exit;
  let code;
  process.exit = (c) => { code = c; };
  try { runner.onSignal('SIGTERM'); } finally { process.exit = realExit; }
  assert.equal(code, 143);
  assert.equal(fs.existsSync(dir2), false);
});

// Aggregate fixtures shaped like the CLI's aggregate-result.json: cases[i].arms.with[] runs.
function run(results) {
  return { passed: true, graders: Object.entries(results).map(([name, passed]) => ({ name, passed, weight: 1 })) };
}
function aggregate(runs, { name = 'pm-compliance-x', dir = 'evals/pm-compliance/x' } = {}) {
  return { cases: [{ name, dir, arms: { with: runs } }] };
}
const GATED = { 'evals/pm-compliance/x': { tags: ['pm', 'compliance', 'all-runs:no-design-pick'] } };
const readGated = (dir) => GATED[dir] ?? null;
const allPass = { 'no-design-pick': true, 'has-decided-line': true, 'at-most-one-question': true };

test('all-runs gate: every run passes the gated grader -> no failure', () => {
  assert.deepEqual(runner.allRunsGate(aggregate([run(allPass), run(allPass), run(allPass)]), readGated), []);
});

test('all-runs gate: one failing run trips it although the case mean clears 0.6', () => {
  const runs = [run(allPass), run({ ...allPass, 'no-design-pick': false }), run(allPass), run(allPass), run(allPass)];
  const results = runs.flatMap((r) => r.graders);
  assert.ok(results.filter((g) => g.passed).length / results.length >= 0.6);
  assert.deepEqual(runner.allRunsGate(aggregate(runs), readGated),
    ['all-runs gate: pm-compliance-x grader no-design-pick failed in run(s) 2 of 5']);
  const two = [run(allPass), run({ ...allPass, 'no-design-pick': false }), run(allPass), run({ ...allPass, 'no-design-pick': false })];
  assert.deepEqual(runner.allRunsGate(aggregate(two), readGated),
    ['all-runs gate: pm-compliance-x grader no-design-pick failed in run(s) 2,4 of 4']);
});

test('all-runs gate: a failing non-gated grader or an ungated case does not trip it', () => {
  const runs = [run({ ...allPass, 'has-decided-line': false, 'at-most-one-question': false }), run(allPass)];
  assert.deepEqual(runner.allRunsGate(aggregate(runs), readGated), []);
  const ungated = { 'evals/pm-compliance/y': { tags: ['pm', 'compliance'] } };
  const bad = aggregate([run({ 'no-design-pick': false })], { name: 'pm-compliance-y', dir: 'evals/pm-compliance/y' });
  assert.deepEqual(runner.allRunsGate(bad, (dir) => ungated[dir] ?? null), []);
});

test('all-runs gate fails closed on a missing aggregate, case.yaml, run list, or grader', () => {
  for (const agg of [null, {}, { cases: 'x' }]) {
    assert.deepEqual(runner.allRunsGate(agg, readGated),
      ['all-runs gate: aggregate-result.json is missing or unreadable'], JSON.stringify(agg));
  }
  const noSource = aggregate([run(allPass)], { name: 'pm-compliance-z', dir: 'evals/pm-compliance/z' });
  assert.deepEqual(runner.allRunsGate(noSource, readGated),
    ['all-runs gate: pm-compliance-z has no readable case.yaml at evals/pm-compliance/z']);
  assert.deepEqual(runner.allRunsGate(aggregate([run(allPass)]), () => { throw new Error('EACCES'); }),
    ['all-runs gate: pm-compliance-x has no readable case.yaml at evals/pm-compliance/x']);
  for (const runs of [[], undefined]) {
    const agg = { cases: [{ name: 'pm-compliance-x', dir: 'evals/pm-compliance/x', arms: { with: runs } }] };
    assert.deepEqual(runner.allRunsGate(agg, readGated), ['all-runs gate: pm-compliance-x has no runs']);
  }
  const { 'no-design-pick': _, ...rest } = allPass;
  assert.deepEqual(runner.allRunsGate(aggregate([run(allPass), run(rest)]), readGated),
    ['all-runs gate: pm-compliance-x grader no-design-pick missing in run(s) 2 of 2']);
});

test('all-runs gate: an errored run trips it even when its gated grader passed', () => {
  // The CLI's shape for a timed-out run: error set, graders still scored on the empty reply.
  const errored = { ...run(allPass), passed: false, error: 'Timed out after 3s' };
  assert.deepEqual(runner.allRunsGate(aggregate([run(allPass), errored, errored]), readGated),
    ['all-runs gate: pm-compliance-x run(s) 2,3 of 3 errored']);
  const ungated = { 'evals/pm-compliance/y': { tags: ['pm'] } };
  const agg = aggregate([errored], { name: 'pm-compliance-y', dir: 'evals/pm-compliance/y' });
  assert.deepEqual(runner.allRunsGate(agg, (dir) => ungated[dir] ?? null), []);
});

const CAPPED = { 'evals/pm-compliance/c': { tags: ['pm', 'max-fails:no-question:1'] } };
const readCapped = (dir) => CAPPED[dir] ?? null;
const capped = (runs) => aggregate(runs, { name: 'pm-compliance-c', dir: 'evals/pm-compliance/c' });
const ok = { 'no-question': true };
const asks = { 'no-question': false };

test('max-fails gate: up to n bad runs pass; one more trips it although the case mean clears 0.6', () => {
  assert.deepEqual(runner.allRunsGate(capped([run(ok), run(ok), run(ok), run(ok), run(ok)]), readCapped), []);
  assert.deepEqual(runner.allRunsGate(capped([run(ok), run(asks), run(ok), run(ok), run(ok)]), readCapped), []);
  const two = [run(ok), run(asks), run(ok), run(asks), run(ok)];
  assert.ok(two.filter((r) => r.graders[0].passed).length / two.length >= 0.6);
  assert.deepEqual(runner.allRunsGate(capped(two), readCapped),
    ['max-fails gate: pm-compliance-c grader no-question failed, missed or errored in run(s) 2,4 of 5; at most 1 allowed']);
});

test('max-fails gate: an errored run or a missing grader counts as a bad run', () => {
  const errored = { ...run(ok), passed: false, error: 'Timed out after 3s' };
  assert.deepEqual(runner.allRunsGate(capped([run(ok), errored, run(ok)]), readCapped), []);
  assert.deepEqual(runner.allRunsGate(capped([errored, run({}), run(ok)]), readCapped),
    ['max-fails gate: pm-compliance-c grader no-question failed, missed or errored in run(s) 1,2 of 3; at most 1 allowed']);
});

test('max-fails gate fails closed on a malformed tag', () => {
  const bad = { 'evals/pm-compliance/c': { tags: ['max-fails:no-question'] } };
  assert.deepEqual(runner.allRunsGate(capped([run(ok)]), (dir) => bad[dir] ?? null),
    ['max-fails gate: pm-compliance-c tag max-fails:no-question is not max-fails:<grader>:<n>']);
});

test('main: a tripped gate exits 1 after every plugin runs; exit 0 alone is not enough', () => {
  const f = fixture();
  const caseDir = path.join(f.repo, 'plugins/a/evals/foo-compliance/x');
  fs.mkdirSync(caseDir, { recursive: true });
  fs.writeFileSync(path.join(caseDir, 'case.yaml'), JSON.stringify({ name: 'foo-compliance-x', tags: ['foo', 'all-runs:no-design-pick'] }));
  const agg = { cases: [{ name: 'foo-compliance-x', dir: 'evals/foo-compliance/x',
    arms: { with: [run(allPass), run({ ...allPass, 'no-design-pick': false })] } }] };
  const r = f.run(['--skill', 'foo'], { STUB_AGG: JSON.stringify(agg) });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /all-runs gate: foo-compliance-x grader no-design-pick failed in run\(s\) 2 of 2/);
  assert.deepEqual(f.calls().map((c) => path.basename(c.argv[2])), ['a', 'a', 'b']);
  assert.deepEqual(fs.readdirSync(f.tmp), []);
});

test('main: a missing aggregate-result.json exits 1', () => {
  const f = fixture();
  const r = f.run(['--skill', 'bar'], { STUB_NO_AGG: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /aggregate-result\.json is missing or unreadable/);
});

// Sections of the runner's stdout, one per CLI call, each starting at its `eval group:` line.
const sections = (stdout) => stdout.split(/^(?=eval group: )/m).slice(1);

test('trigger cases run beside the competitor set from the manifests, listed before the first run', () => {
  const f = fixture();
  const r = f.run(['--skill', 'foo']);
  assert.equal(r.status, 0, r.stderr);
  const [aTrigger, aRest, bTrigger] = sections(r.stdout);
  assert.match(aTrigger, /^eval group: a trigger cases \(1\)\ncompetitors: b@mk 0\.0\.2, c@mk 0\.0\.3, d@mk 0\.0\.4, pstack@cursor-plugins 9\.9\.9\n/);
  assert.match(bTrigger, /\ncompetitors: a@mk 0\.0\.1, c@mk 0\.0\.3, d@mk 0\.0\.4, pstack@cursor-plugins 9\.9\.9\n/);
  assert.ok(r.stdout.indexOf('competitors: ') < r.stdout.indexOf('run 1/'), r.stdout);
  assert.match(aRest, /^eval group: a non-trigger cases \(1\)\ncompetitors: off\n/);
  assert.doesNotMatch(aRest, /pstack|b@mk/);

  const [trigger, rest] = f.calls();
  assert.deepEqual(trigger.cases.map((c) => c.name), ['foo-trigger-01']);
  assert.deepEqual(trigger.competitors.map((c) => c.name), ['b', 'c', 'd', 'pstack']);
  for (const c of trigger.competitors) {
    assert.equal('dependencies' in c.manifest, false, c.name);
    assert.equal(c.evals, false, c.name);
  }
  // A competitor keeps what a real install loads: its commands, skills and hooks.
  const b = trigger.competitors.find((c) => c.name === 'b');
  assert.deepEqual(b.skills, ['bar', 'foo']);
  assert.equal(b.hooks, true);
  assert.equal(b.commands, true);
  assert.equal(trigger.competitors.find((c) => c.name === 'pstack').commands, true);
  assert.deepEqual(trigger.competitors.find((c) => c.name === 'pstack').skills, ['poteto-mode']);
  const caseDir = path.join(trigger.argv[2], path.dirname(trigger.cases[0].file));
  assert.deepEqual(trigger.cases[0].plugins.map((p) => path.resolve(caseDir, p)),
    [trigger.argv[2], ...trigger.competitors.map((c) => c.dir)]);
  // Compliance cases stay as in a dependency-free run: plugin under test only.
  assert.deepEqual(rest.cases.map((c) => c.name), ['foo-compliance-01']);
  assert.equal('plugins' in rest.cases[0], false);
  assert.deepEqual(rest.competitors, []);
});

test('a peer that a case names as its sibling is a competitor, though no manifest depends on it', () => {
  assert.deepEqual(comp.competitorSet(path.resolve(__dirname, '../..'), 'rstaff').map((c) => c.id), ['superpowers@superpowers-marketplace']);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-siblings-'));
  try {
    const write = (file, value) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), JSON.stringify(value));
    };
    write('.claude-plugin/marketplace.json', { name: 'mk', plugins: [{ name: 'a', source: './plugins/a' }] });
    const tagged = (...tags) => write('plugins/a/evals/x-trigger/01/case.yaml', { name: 'x-trigger-01', tags: ['trigger', ...tags] });
    tagged('sibling:y', 'sibling:a:z');
    assert.deepEqual(comp.competitorSet(root, 'a'), [], 'a skill of this tree needs no peer');
    tagged('sibling:nobody:z');
    assert.throws(() => comp.competitorSet(root, 'a'), /sibling:nobody:z.*PEER_MARKETPLACES/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the competitor set follows the manifests: drop a declared peer and it leaves the list', () => {
  const f = fixture();
  const manifest = path.join(f.repo, 'plugins/b/.claude-plugin/plugin.json');
  fs.writeFileSync(manifest, JSON.stringify({ name: 'b', version: '0.0.2', dependencies: ['rstaff'] }));
  const r = f.run(['--skill', 'foo']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\ncompetitors: b@mk 0\.0\.2, c@mk 0\.0\.3, d@mk 0\.0\.4\n/);
  assert.doesNotMatch(r.stdout, /pstack/);
  assert.deepEqual(f.calls()[0].competitors.map((c) => c.name), ['b', 'c', 'd']);
});

test('--competitors off runs trigger cases with the plugin under test only', () => {
  const f = fixture();
  const r = f.run(['--skill', 'foo', '--competitors', 'off']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(sections(r.stdout).length, 3);
  for (const section of sections(r.stdout)) assert.match(section, /\ncompetitors: off\n/);
  assert.doesNotMatch(r.stdout, /pstack|@mk/);
  for (const call of f.calls()) {
    assert.deepEqual(call.competitors, []);
    assert.ok(call.cases.every((c) => !('plugins' in c)));
  }
  assert.ok(f.calls()[0].argv.includes('--keep-temp'));
});

test('trigger passes grant the Skill tool with competitors on and off; compliance passes do not', () => {
  for (const arm of [[], ['--competitors', 'off']]) {
    const f = fixture();
    assert.equal(f.run(['--skill', 'foo', ...arm]).status, 0);
    const grants = f.calls().map((c) => [c.cases.map((k) => k.name).join(','),
      c.argv.flatMap((a, i) => (a === '--allow-tools' ? [c.argv[i + 1]] : []))]);
    assert.deepEqual(grants, [['foo-trigger-01', ['Skill']], ['foo-compliance-01', []], ['bar-trigger-01,foo-trigger-01', ['Skill']]], arm.join(' '));
  }
});

test('a competitor missing from the plugin cache fails closed before any claude child', () => {
  const f = fixture({ peer: false });
  const r = f.run(['--skill', 'foo']);
  assert.notEqual(r.status, 0);
  assert.equal(f.calls().length, 0);
  assert.match(r.stderr, /competitor pstack@cursor-plugins is missing \(not in the plugin cache at /);
  assert.match(r.stderr, /install it with: \/plugin install pstack@cursor-plugins/);
  assert.equal(fs.existsSync(f.tmp), false);
  // Nothing needs the competitor when no trigger case runs, or when they are off.
  assert.equal(f.run(['--skill', 'bar', '--case', 'bar-compliance-01']).status, 0);
  assert.equal(f.run(['--skill', 'foo', '--competitors', 'off']).status, 0);
});

test('a cache entry whose install path is gone counts as missing', () => {
  const f = fixture();
  fs.rmSync(path.join(f.home, 'cache'), { recursive: true });
  const r = f.run(['--skill', 'foo']);
  assert.equal(r.status, 1);
  assert.equal(f.calls().length, 0);
  assert.match(r.stderr, /competitor pstack@cursor-plugins is missing \(not in the plugin cache at /);
  assert.equal(fs.existsSync(f.tmp), false);
});

const TRACE = [
  { type: 'system', subtype: 'init', skills: ['rstaff-pm:grilling', 'superpowers:systematic-debugging'] },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'Let me look.' }] } },
  { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'superpowers:systematic-debugging' } }] } },
  { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'pstack:why' } }] } },
].map((e) => JSON.stringify(e)).join('\n') + '\n';

test('firstSkillCall names the first Skill call in a trace, or none', () => {
  assert.equal(comp.firstSkillCall(TRACE), 'superpowers:systematic-debugging');
  assert.equal(comp.firstSkillCall('not json\n' + TRACE.split('\n').slice(0, 2).join('\n')), 'none');
  assert.equal(comp.firstSkillCall(''), 'none');
});

// A sandboxed run in dontAsk mode: the model calls a command through the Skill tool, the
// CLI denies it (a system permission_denied event naming the tool_use_id), then the model
// calls a skill, which runs.
const DENIED_THEN_GRANTED = [
  { type: 'system', subtype: 'init', slash_commands: ['rstaff-pm:spec'], skills: ['rstaff-pm:grilling'] },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Skill', input: { skill: 'rstaff-pm:spec' } }] } },
  { type: 'system', subtype: 'permission_denied', tool_name: 'Skill', tool_use_id: 'toolu_1', decision_reason_type: 'mode' },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true, content: 'Permission to use Skill has been denied' }] } },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'Skill', input: { skill: 'rstaff-pm:grilling' } }] } },
].map((e) => JSON.stringify(e)).join('\n') + '\n';

test('firstSkillCall skips a denied Skill call; all denied names none and the denied ids', () => {
  assert.equal(comp.firstSkillCall(DENIED_THEN_GRANTED), 'rstaff-pm:grilling');
  const onlyDenied = DENIED_THEN_GRANTED.trim().split('\n').slice(0, 4).join('\n') + '\n';
  assert.equal(comp.firstSkillCall(onlyDenied), 'none (denied: rstaff-pm:spec)');
  // A denial for another tool does not hide a Skill call that ran.
  const otherTool = onlyDenied.replace('"tool_name":"Skill"', '"tool_name":"Bash"').replace('"tool_use_id":"toolu_1"', '"tool_use_id":"toolu_9"');
  assert.equal(comp.firstSkillCall(otherTool), 'rstaff-pm:spec');
});

function skillAggregate(tracePath, passed) {
  return { cases: [{ name: 'bar-trigger-01', dir: 'evals/bar-trigger/01',
    graders: [{ name: 'skill-trigger', type: 'tool_used', config: { tool: 'Skill', input_match: 'bar' } },
      { name: 'said-hi', type: 'regex', config: {} }],
    arms: { with: [{ tracePath, graders: [
      { name: 'skill-trigger', passed, explanation: `Skill called ${passed ? 1 : 0}x (expected 1..∞)` },
      { name: 'said-hi', passed: false, explanation: 'no match for <hi>' }] }] } }] };
}

test('annotateWinners appends the first Skill call to Skill graders only', () => {
  const agg = skillAggregate('/x/out/trace.jsonl', false);
  const explanations = comp.annotateWinners(agg, () => TRACE);
  const [skill, regex] = agg.cases[0].arms.with[0].graders;
  assert.equal(skill.explanation, 'Skill called 0x (expected 1..∞); first Skill call: superpowers:systematic-debugging');
  assert.equal(regex.explanation, 'no match for <hi>');
  assert.deepEqual(explanations.map((e) => e.before), ['Skill called 0x (expected 1..∞)', 'no match for <hi>']);
  // Text only: with explanations put back, the aggregate is the CLI's, verdicts and all.
  for (const [g, e] of agg.cases[0].arms.with[0].graders.map((x, i) => [x, explanations[i]])) g.explanation = e.before;
  assert.deepEqual(agg, skillAggregate('/x/out/trace.jsonl', false));
  const none = skillAggregate('/x/out/trace.jsonl', false);
  comp.annotateWinners(none, () => '');
  assert.match(none.cases[0].arms.with[0].graders[0].explanation, /; first Skill call: none$/);
  const lost = skillAggregate('/x/out/trace.jsonl', false);
  comp.annotateWinners(lost, () => { throw new Error('ENOENT'); });
  assert.match(lost.cases[0].arms.with[0].graders[0].explanation, /; first Skill call: unknown \(trace unreadable\)$/);
  // A passing negative case (min 0, max 0) is a run where the target lost too.
  const negative = skillAggregate('/x/out/trace.jsonl', true);
  comp.annotateWinners(negative, () => TRACE);
  assert.match(negative.cases[0].arms.with[0].graders[0].explanation, /; first Skill call: superpowers:systematic-debugging$/);
});

// A dir shaped like a scaffold the CLI keeps: out/trace.jsonl plus a sealed part that
// cannot be removed without opening it first. Returns its trace path.
function keptScaffold(root, name) {
  const kept = path.join(root, name);
  fs.mkdirSync(path.join(kept, 'out'), { recursive: true });
  fs.mkdirSync(path.join(kept, 'sealed', 'home'), { recursive: true });
  fs.writeFileSync(path.join(kept, 'out', 'trace.jsonl'), TRACE);
  fs.chmodSync(path.join(kept, 'sealed'), 0o000);
  return path.join(kept, 'out', 'trace.jsonl');
}
const unseal = (tracePath) => {
  const sealed = path.join(path.dirname(path.dirname(tracePath)), 'sealed');
  if (fs.existsSync(path.dirname(sealed))) fs.chmodSync(sealed, 0o700);
};

const REPORT = '<h2>bar</h2><p class="explanation">Skill called 0x (expected 1..∞)</p><p class="explanation">no match for &lt;hi&gt;</p>';

test('patchReport rewrites matching explanations in order and refuses a report that differs', () => {
  const agg = skillAggregate('/x/out/trace.jsonl', false);
  const explanations = comp.annotateWinners(agg, () => TRACE);
  assert.equal(comp.patchReport(REPORT, explanations),
    '<h2>bar</h2><p class="explanation">Skill called 0x (expected 1..∞); first Skill call: superpowers:systematic-debugging</p><p class="explanation">no match for &lt;hi&gt;</p>');
  assert.equal(comp.patchReport(REPORT.replace('no match', 'a match'), explanations), null);
  assert.equal(comp.patchReport(REPORT + REPORT, explanations), null);
});

test('main names the winner in a lost trigger run and removes the kept scaffold unless asked to keep it', () => {
  for (const keepTemp of ['', '1']) {
    const f = fixture();
    const tracePath = keptScaffold(f.root, 'e-kept1');
    const kept = path.dirname(path.dirname(tracePath));
    try {
      const r = f.run(['--skill', 'bar', '--case', 'bar-trigger-01', '--keep-temp', keepTemp],
        { STUB_AGG: JSON.stringify(skillAggregate(tracePath, false)), STUB_REPORT: REPORT });
      assert.equal(r.status, 0, r.stderr);
      const outDir = r.stdout.match(/eval results: (\S+)\n/)[1];
      const agg = JSON.parse(fs.readFileSync(path.join(outDir, 'aggregate-result.json'), 'utf8'));
      assert.match(agg.cases[0].arms.with[0].graders[0].explanation, /; first Skill call: superpowers:systematic-debugging$/);
      assert.match(fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'), /first Skill call: superpowers:systematic-debugging<\/p>/);
      assert.equal(fs.existsSync(kept), keepTemp !== '', `kept dir with --keep-temp '${keepTemp}'`);
    } finally { unseal(tracePath); }
  }
});

test('a trigger run removes only the dirs the CLI kept, named e-*', () => {
  const f = fixture();
  const tracePath = keptScaffold(f.root, 'not-a-scaffold');
  try {
    const r = f.run(['--skill', 'bar', '--case', 'bar-trigger-01'], { STUB_AGG: JSON.stringify(skillAggregate(tracePath, false)) });
    assert.equal(r.status, 0, r.stderr);
    const outDir = r.stdout.match(/eval results: (\S+)\n/)[1];
    const agg = JSON.parse(fs.readFileSync(path.join(outDir, 'aggregate-result.json'), 'utf8'));
    assert.match(agg.cases[0].arms.with[0].graders[0].explanation, /; first Skill call: /);
    assert.equal(fs.existsSync(tracePath), true);
  } finally { unseal(tracePath); }
});

test('a compliance run is left as the CLI wrote it: no winner named, no kept dir removed', () => {
  const f = fixture();
  const tracePath = keptScaffold(f.root, 'e-kept2');
  const written = JSON.stringify(skillAggregate(tracePath, false));
  try {
    const r = f.run(['--skill', 'bar', '--case', 'bar-compliance-01'], { STUB_AGG: written, STUB_REPORT: REPORT });
    assert.equal(r.status, 0, r.stderr);
    const outDir = r.stdout.match(/eval results: (\S+)\n/)[1];
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outDir, 'aggregate-result.json'), 'utf8')), JSON.parse(written));
    assert.equal(fs.readFileSync(path.join(outDir, 'report.html'), 'utf8'), REPORT);
    assert.equal(fs.existsSync(tracePath), true);
  } finally { unseal(tracePath); }
});
