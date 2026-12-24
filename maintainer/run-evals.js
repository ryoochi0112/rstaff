'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildEvalCopy, removeEvalCopy, copyPlugin } = require('./lib-eval-copy.js');
const comp = require('./lib-eval-competitors.js');

// Runs `claude plugin eval` per owner plugin against a dependency-free copy, once per
// group: trigger cases (beside the competitor set unless --competitors off) and the
// rest (plugin under test only). Results land under var/evals/, never inside plugins/.

let activeRun = null; // per-plugin run dir that holds the live copy

function cleanupActive() {
  if (!activeRun) return;
  const dir = activeRun;
  activeRun = null;
  removeEvalCopy(dir);
}

function signalExitCode(signal) {
  return 128 + (os.constants.signals[signal] || 0);
}

function onSignal(signal) {
  cleanupActive();
  process.exit(signalExitCode(signal));
}

function parseArgs(argv) {
  const opts = { skill: '', case: '', runs: '', 'keep-temp': '', competitors: '' };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!(key in opts) || argv[i] === key) return null;
    opts[key] = argv[i + 1] === undefined ? '' : argv[i + 1];
  }
  return opts;
}

// A --case glob as the CLI reads it: * and ? are wildcards, everything else is literal.
function globRegExp(glob) {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${body}$`);
}

// Every case in a plugin dir: { name, dir (relative to the plugin), trigger }.
function listCases(pluginDir) {
  return fs.globSync('evals/**/case.yaml', { cwd: pluginDir }).sort().map((file) => {
    const source = readJson(path.join(pluginDir, file));
    if (!source || typeof source.name !== 'string') throw new Error(`unreadable case file: ${path.join(pluginDir, file)}`);
    return { name: source.name, dir: path.dirname(file), trigger: (source.tags || []).includes('trigger') };
  });
}

// Leaves only the group's cases in the copy. For trigger cases with competitors, copies
// each competitor under the plugin (case.yaml may only load plugins inside it) and lists
// them in the case's `plugins`. A competitor keeps its commands, skills and hooks, as a
// real install has them.
function shapeGroupCopy(pluginDir, trigger, competitors) {
  const keepDirs = [];
  for (const c of listCases(pluginDir)) {
    if (c.trigger !== trigger) fs.rmSync(path.join(pluginDir, c.dir), { recursive: true, force: true });
    else keepDirs.push(c.dir);
  }
  if (!competitors.length) return;
  const dirs = competitors.map((c) => {
    const dest = path.join(pluginDir, 'eval-competitors', c.name);
    copyPlugin(c.dir, dest, { withEvals: false });
    return dest;
  });
  for (const rel of keepDirs) {
    const caseDir = path.join(pluginDir, rel);
    const file = path.join(caseDir, 'case.yaml');
    const source = JSON.parse(fs.readFileSync(file, 'utf8'));
    const own = source.plugins || [path.relative(caseDir, pluginDir)];
    source.plugins = [...own, ...dirs.map((d) => path.relative(caseDir, d))];
    fs.writeFileSync(file, JSON.stringify(source, null, 2) + '\n');
  }
}

// Names the winning skill in failed Skill graders, then drops the CLI's kept scaffold
// dirs unless the operator asked to keep them.
function annotateTriggerRun(outDir, keep) {
  const aggFile = path.join(outDir, 'aggregate-result.json');
  const aggregate = readJson(aggFile);
  if (!aggregate) return;
  const explanations = comp.annotateWinners(aggregate, (p) => fs.readFileSync(p, 'utf8'));
  fs.writeFileSync(aggFile, JSON.stringify(aggregate, null, 2) + '\n');
  const reportFile = path.join(outDir, 'report.html');
  if (fs.existsSync(reportFile)) {
    const patched = comp.patchReport(fs.readFileSync(reportFile, 'utf8'), explanations);
    if (patched === null) console.error(`report not annotated: its explanations differ from ${aggFile}`);
    else fs.writeFileSync(reportFile, patched);
  }
  if (keep) return;
  for (const c of aggregate.cases || []) {
    for (const run of c.arms?.with || []) {
      const trace = String(run.tracePath || '');
      const kept = path.dirname(path.dirname(trace));
      if (trace.endsWith(`${path.sep}out${path.sep}trace.jsonl`) && path.basename(kept).startsWith('e-')) removeKept(kept);
    }
  }
}

// The CLI seals parts of a kept dir (mode 000, read-only); open it before removing.
function removeKept(dir) {
  try {
    const open = (d) => {
      fs.chmodSync(d, 0o700);
      for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) open(path.join(d, e.name));
    };
    open(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) { if (err.code !== 'ENOENT') console.error(`could not remove kept eval dir ${dir}: ${err.message}`); }
}

function timestamp(now) {
  return now.toISOString().replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '');
}

// Atomic mkdir; a same-second collision gets -2, -3, ...
function makeResultsDir(base, ts) {
  fs.mkdirSync(base, { recursive: true });
  for (let n = 1; ; n++) {
    const dir = path.join(base, n === 1 ? ts : `${ts}-${n}`);
    try { fs.mkdirSync(dir); return dir; } catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// The CLI scores a case by its mean over runs. A case tagged `all-runs:<grader>`
// also needs that grader to pass in every run. A case tagged `max-fails:<grader>:<n>`
// fails when more than n runs fail that grader, miss it, or error.
// Returns one line per failure.
function allRunsGate(aggregate, readCase) {
  if (!aggregate || !Array.isArray(aggregate.cases)) return ['all-runs gate: aggregate-result.json is missing or unreadable'];
  const failures = [];
  for (const c of aggregate.cases) {
    let source = null;
    try { source = readCase(c.dir); } catch { /* fail closed below */ }
    if (!source) { failures.push(`all-runs gate: ${c.name} has no readable case.yaml at ${c.dir}`); continue; }
    const tags = source.tags || [];
    const gated = tags.filter((t) => t.startsWith('all-runs:')).map((t) => t.slice('all-runs:'.length));
    const capped = tags.filter((t) => t.startsWith('max-fails:')).map((t) => /^max-fails:([^:]+):(\d+)$/.exec(t) || t);
    if (gated.length === 0 && capped.length === 0) continue;
    const runs = c.arms?.with;
    if (!Array.isArray(runs) || runs.length === 0) { failures.push(`all-runs gate: ${c.name} has no runs`); continue; }
    const errored = runs.flatMap((run, i) => (run.error == null ? [] : [i + 1]));
    if (gated.length && errored.length) failures.push(`all-runs gate: ${c.name} run(s) ${errored.join(',')} of ${runs.length} errored`);
    for (const grader of gated) {
      const missing = [];
      const failed = [];
      runs.forEach((run, i) => {
        const result = (run.graders || []).find((g) => g.name === grader);
        if (!result) missing.push(i + 1);
        else if (result.passed !== true) failed.push(i + 1);
      });
      if (missing.length) failures.push(`all-runs gate: ${c.name} grader ${grader} missing in run(s) ${missing.join(',')} of ${runs.length}`);
      if (failed.length) failures.push(`all-runs gate: ${c.name} grader ${grader} failed in run(s) ${failed.join(',')} of ${runs.length}`);
    }
    for (const cap of capped) {
      if (typeof cap === 'string') { failures.push(`max-fails gate: ${c.name} tag ${cap} is not max-fails:<grader>:<n>`); continue; }
      const [, grader, max] = cap;
      const bad = runs.flatMap((run, i) => {
        const result = (run.graders || []).find((g) => g.name === grader);
        return run.error == null && result?.passed === true ? [] : [i + 1];
      });
      if (bad.length > Number(max)) {
        failures.push(`max-fails gate: ${c.name} grader ${grader} failed, missed or errored in run(s) ${bad.join(',')} of ${runs.length}; at most ${max} allowed`);
      }
    }
  }
  return failures;
}

function main(argv, env = process.env) {
  const opts = parseArgs(argv);
  if (!opts) { console.error('usage: run-evals.js [--skill s] [--case g] [--runs n] [--keep-temp v] [--competitors on|off]'); return 2; }
  if (opts.case && !opts.skill) { console.error('--case requires --skill'); return 2; }
  if (opts.runs && !/^[1-9][0-9]*$/.test(opts.runs)) { console.error('--runs must be a positive integer'); return 2; }
  if (!['', 'on', 'off'].includes(opts.competitors)) { console.error('--competitors must be on or off'); return 2; }
  const withCompetitors = opts.competitors !== 'off';

  const cwd = process.cwd();
  const tmpRoot = path.resolve(env.RSTAFF_EVALS_TMP || path.join(cwd, 'var', 'evals', 'tmp'));
  const outRoot = path.resolve(env.RSTAFF_EVALS_OUT || path.join(cwd, 'var', 'evals'));
  const plugins = fs.existsSync(path.join(cwd, 'plugins'))
    ? fs.readdirSync(path.join(cwd, 'plugins')).sort() : [];
  const owners = plugins.filter((p) => {
    const dir = path.join(cwd, 'plugins', p);
    return fs.existsSync(path.join(dir, 'evals'))
      && (!opts.skill || fs.existsSync(path.join(dir, 'skills', opts.skill)));
  });
  if (opts.skill && owners.length === 0) { console.error(`No eval owner for skill: ${opts.skill}`); return 1; }

  const keep = Boolean(opts['keep-temp']);
  const caseGlob = opts.case || (opts.skill ? `${opts.skill}-*` : '');
  const selects = caseGlob ? globRegExp(caseGlob) : /^/;

  // Plan every run, and resolve every competitor, before the first claude child starts.
  const plan = [];
  const missing = new Map();
  for (const p of owners) {
    let cases;
    try { cases = listCases(path.join(cwd, 'plugins', p)).filter((c) => selects.test(c.name)); } catch (err) { console.error(err.message); return 1; }
    if (cases.length === 0) { console.error(`No eval case in plugins/${p} matches ${caseGlob || '*'}`); return 1; }
    for (const trigger of [true, false]) {
      const n = cases.filter((c) => c.trigger === trigger).length;
      if (n === 0) continue;
      let competitors = [];
      if (trigger && withCompetitors) {
        let set;
        try { set = comp.competitorSet(cwd, p); } catch (err) { console.error(err.message); return 1; }
        const resolved = comp.resolveCompetitors(set, comp.pluginsHome(env));
        for (const m of resolved.missing) missing.set(m.id, m);
        competitors = resolved.found;
      }
      plan.push({ plugin: p, trigger, n, competitors });
    }
  }
  if (missing.size) {
    for (const line of comp.missingMessage([...missing.values()])) console.error(line);
    return 1;
  }

  fs.mkdirSync(tmpRoot, { recursive: true });
  console.log(`eval copy root: ${tmpRoot}`);

  const sigs = ['SIGINT', 'SIGTERM'];
  const handlers = sigs.map((s) => [s, () => onSignal(s)]);
  for (const [s, h] of handlers) process.on(s, h);
  let gateFailed = false;
  let failedCode = 0; // a failed CLI run stops the sweep once its plugin's groups are done
  try {
    for (const [i, { plugin: p, trigger, n, competitors }] of plan.entries()) {
      if (failedCode && plan[i - 1].plugin !== p) return failedCode;
      // Own run dir per group, so a build that throws after mkdtemp cannot leak.
      activeRun = fs.mkdtempSync(path.join(tmpRoot, 'run-'));
      try {
        const { pluginDir } = buildEvalCopy(path.join(cwd, 'plugins', p), activeRun);
        shapeGroupCopy(pluginDir, trigger, competitors);
        console.log(`eval group: ${p} ${trigger ? 'trigger' : 'non-trigger'} cases (${n})`);
        console.log(`competitors: ${trigger && withCompetitors ? comp.describe(competitors) || 'none' : 'off'}`);
        const outDir = makeResultsDir(path.join(outRoot, p), timestamp(new Date()));
        console.log(`eval results: ${outDir}`);
        const args = ['plugin', 'eval', pluginDir, '--ablation', 'none', '--no-publish', '--trust-plugin', '--threshold', '0.6'];
        if (caseGlob) args.push('--case', caseGlob);
        if (opts.runs) args.push('--runs', opts.runs);
        // Trigger runs keep the scaffold so the trace can name the skill that won.
        if (keep || trigger) args.push('--keep-temp');
        // Trigger runs let commands run through the Skill tool, as a real install does, so
        // the CLI's own grader scores the run and nothing here regrades it.
        if (trigger) args.push('--allow-tools', 'Skill');
        args.push('--output-dir', `${outDir}/`, '--report', path.join(outDir, 'report.html'));
        const res = spawnSync('claude', args, { stdio: 'inherit', env });
        if (res.error) { console.error(`claude: ${res.error.message}`); return 127; }
        const code = res.status === null ? signalExitCode(res.signal) : res.status;
        // A CLI killed by a signal (Ctrl-C reaches the whole group) ends the sweep now.
        if (code >= 128) return code;
        if (trigger) annotateTriggerRun(outDir, keep);
        const failures = allRunsGate(readJson(path.join(outDir, 'aggregate-result.json')),
          (dir) => readJson(path.join(cwd, 'plugins', p, dir, 'case.yaml')));
        for (const line of failures) console.error(line);
        if (code !== 0) failedCode ||= code;
        if (failures.length) gateFailed = true;
      } finally {
        if (keep) { console.log(`eval copy kept: ${activeRun}`); activeRun = null; } else cleanupActive();
      }
    }
    return failedCode || (gateFailed ? 1 : 0);
  } finally {
    for (const [s, h] of handlers) process.removeListener(s, h);
  }
}

module.exports = { main, allRunsGate, globRegExp, cleanupActive, signalExitCode, onSignal, _setActive: (d) => { activeRun = d; } };

if (require.main === module) process.exitCode = main(process.argv.slice(2), process.env);
