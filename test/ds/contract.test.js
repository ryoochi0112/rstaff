'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const AGENT = 'plugins/rstaff-ds/agents/analysis-reviewer.md';
const COMMAND = 'plugins/rstaff-ds/commands/review.md';
const SKILL = 'plugins/rstaff-ds/skills/data-science/SKILL.md';

function checklistKeys() {
  const body = read(SKILL).split(/^## Review checklist\s*$/m)[1];
  assert.ok(body, 'SKILL.md has a Review checklist section');
  const section = body.split(/^## /m)[0];
  return [...section.matchAll(/^- `([^`]+)`/gm)].map(m => m[1]);
}

test('checklist has six keys, and SKILL.md and the agent both say six', () => {
  assert.equal(checklistKeys().length, 6);
  assert.match(read(SKILL), /against these six items/);
  assert.match(read(AGENT), /exactly these six keyed items/);
});

test('leakage follows the guideline section and exempts a notebook with no model', () => {
  const skill = read(SKILL);
  assert.match(skill, /^## No data leakage$/m);
  const item = skill.match(/^- `leakage`: (.*)$/m);
  assert.ok(item, 'checklist has a leakage item');
  assert.match(item[1], /"No data leakage"/);
  assert.match(item[1], /trains or evaluates no model passes/);
  const agent = read(AGENT);
  assert.ok(agent.includes('`## No data leakage`'), 'agent reads the guideline section');
  assert.match(agent, /trains or evaluates no model never\s+gets a `leakage` finding/);
});

test('agent is read-only: tools line is exactly Read, Grep, Glob', () => {
  const front = read(AGENT).split(/^---$/m)[1];
  assert.deepEqual(front.match(/^tools:.*$/gm), ['tools: Read, Grep, Glob']);
  assert.match(front, /^name: analysis-reviewer$/m);
});

test('agent body names every checklist key and the verdict contract', () => {
  const body = read(AGENT).split(/^---$/m).slice(2).join('---');
  const listed = body.match(/keyed items: ([^.]*)\./);
  assert.ok(listed, 'agent lists its keyed items');
  assert.deepEqual([...listed[1].matchAll(/`([^`]+)`/g)].map(m => m[1]), checklistKeys());
  assert.ok(body.includes('verdict: pass'));
  assert.ok(body.includes('verdict: fail ('));
  assert.ok(body.includes('cell <n>  <key>: <finding>'));
});

test('command spawns the reviewer fresh, with only the two paths', () => {
  const cmd = read(COMMAND);
  assert.ok(cmd.includes('rstaff-ds:analysis-reviewer'));
  assert.ok(cmd.includes('review did not run'));
  assert.ok(cmd.includes('locate.js" rstaff-ds'));
  const prompt = cmd.match(/^PROMPT: (.*)$/m);
  assert.ok(prompt, 'command has a PROMPT: template line');
  assert.deepEqual(prompt[1].match(/<[a-z-]+>/g), ['<notebook-abs-path>', '<skill-abs-path>']);
  assert.match(cmd, /never pass[^.]*(conversation|reasoning)/i);
});

// Runs the gate command exactly as SKILL.md prints it, from a git repo with no notebooks.
function runGateFromSkill(t, plugins) {
  const block = read(SKILL).match(/```sh\n([\s\S]*?nbgate\.js[\s\S]*?)```/);
  assert.ok(block, 'SKILL.md has a runnable gate block');
  assert.ok(block[1].includes("<this skill's folder>"), 'the block names the skill folder');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-ds-gate-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const name of plugins) fs.cpSync(path.join(ROOT, 'plugins', name), path.join(tmp, 'plugins dir', name), { recursive: true });
  const work = path.join(tmp, 'work');
  fs.mkdirSync(work);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(tmp, 'config') };
  for (const k of ['RSTAFF_HOME', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  spawnSync('git', ['init', '-q'], { cwd: work, env });
  const script = block[1].replaceAll("<this skill's folder>", path.join(tmp, 'plugins dir/rstaff-ds/skills/data-science'));
  return spawnSync('bash', ['-c', script], { cwd: work, env, encoding: 'utf8' });
}

test('the skill\'s own gate command runs with no control repo', (t) => {
  const r = runGateFromSkill(t, ['rstaff', 'rstaff-ds']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), 'nbgate: 0 notebooks');
});

test('without rstaff core the skill\'s gate command fails and names the install', (t) => {
  const r = runGateFromSkill(t, ['rstaff-ds']);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /claude plugin install rstaff@rstaff/);
  assert.doesNotMatch(r.stdout + r.stderr, /Cannot find module/);
});

test('the review command points at the skill section that runs the gate', () => {
  assert.match(read(SKILL), /^## Done means it re-runs$/m);
  assert.ok(read(COMMAND).replace(/\s+/g, ' ').includes('"Done means it re-runs"'));
});
