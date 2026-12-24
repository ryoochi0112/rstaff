'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

function frontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'frontmatter must exist');
  return Object.fromEntries(match[1].split('\n').map(line => {
    const colon = line.indexOf(':');
    return [line.slice(0, colon), line.slice(colon + 1).trim()];
  }));
}

test('critic is a named read-only agent with exactly the contracted tools', () => {
  const critic = frontmatter(read('plugins/rstaff-pm/agents/critic.md'));
  assert.equal(critic.name, 'critic');
  assert.deepEqual(critic.tools.split(',').map(tool => tool.trim()), ['Read', 'Grep', 'Glob']);
});

test('interview reviews rendered tickets before confirmation and fails closed', () => {
  const interview = read('plugins/rstaff-pm/commands/interview.md');
  assert.ok(frontmatter(interview)['allowed-tools'].split(',').map(tool => tool.trim()).includes('Task'));
  const headings = [...interview.matchAll(/^## .*$/gm)];
  const index = word => headings.find(heading => heading[0].includes(word))?.index ?? -1;
  const render = index('Render');
  const critic = index('Critic');
  const confirm = index('Confirm');
  assert.ok(render >= 0 && critic >= 0 && confirm >= 0, 'Render, Critic and Confirm headings must exist');
  assert.ok(render < critic && critic < confirm, 'phase order must be Render < Critic < Confirm');
  const criticPhase = interview.slice(critic, confirm);
  for (const required of ['rstaff-pm:critic', 'Critic (fresh context):', '  pass', '  reject: ']) {
    assert.ok(criticPhase.includes(required), `critic phase missing ${JSON.stringify(required)}`);
  }
  assert.match(criticPhase, /file[s]? nothing/i);
  assert.ok(interview.includes('list --repo'));
  assert.ok(interview.includes('--json'));
  assert.match(interview, /superpowers:brainstorming[^\n]{0,120}installed/);
});

test('interview grill decides design picks and asks at most one outcome question', () => {
  const interview = read('plugins/rstaff-pm/commands/interview.md');
  const flat = text => text.replace(/\s+/g, ' ');
  const grill = flat(interview.slice(interview.indexOf('## Phase 1'), interview.indexOf('## Phase 2')));
  for (const rule of [
    'Invoke the **grilling** skill with the Skill tool first, and follow it.',
    'Once the skill has loaded, apply these overrides; they win over the grilling skill:',
    'Decide each design pick yourself: a choice between ways to build or shape the work, such as where the code lives, which mechanism, a new skill versus an existing command, or which part ships first.',
    'Never ask the human one, and never ask a question to settle one.',
    'Test the question before you send it.',
    'If every answer would change only how the work is built, such as one mode or several, or which interaction model, it is a design pick: decide it and drop the question.',
    'At most 1 question reaches the human in this phase.',
    'Spend it only on the outcome: who the work is for, what they are trying to do, or how they would know it worked.',
    'Ask nothing when the request, the context the human gave, or the repo already settles all three.',
    'Your first message in this phase opens with the `Decided:` lines, one per pick, whether or not a question follows, and even when the answer might change a pick, so the human can overrule one in the same reply.',
    'Each `Decided:` line names exactly one choice. Never write "or", "or similar", or a second option in parentheses.',
    'When you are unsure, pick one and put what would change it in the reason.',
    'Write `Decided: none` only when the idea leaves no pick open.',
    '```text Decided: <one pick> — <reason>. Question: <the one outcome question; leave this line out when you ask nothing> ```',
  ]) assert.ok(grill.includes(rule), `Phase 1 lost: ${rule}`);
  const render = interview.slice(interview.indexOf('## Phase 3'), interview.indexOf('## Phase 4'));
  const example = render.slice(render.indexOf('Proposed 3 tickets'), render.indexOf('Not filed:'));
  const tickets = example.match(/^<TYPE>-<NNN> +P\d +route:/gm) || [];
  assert.ok(tickets.length >= 3, 'the render example shows at least three tickets');
  assert.equal((example.match(/^ {2}decided: \S/gm) || []).length, tickets.length, 'every example ticket has a decided: line');
  assert.ok(flat(render).includes('Each `decided:` line names every design pick you made for that ticket, or `none`.'));
  assert.ok(flat(interview).includes('Put each `decided:` pick in `--context` as `Decided: <pick> — <reason>.`, before any `Staffed:` line.'));
});

test('spec supports ticket lookup and repo-less PM token resolution', () => {
  const spec = read('plugins/rstaff-pm/commands/spec.md');
  assert.ok(frontmatter(spec)['allowed-tools'].split(',').map(tool => tool.trim()).includes('Task'),
    'spec allowed-tools must include Task');
  assert.ok(spec.includes('^[A-Z]+-\\d+$'));
  assert.ok(spec.includes('list --repo <token> --json'));
  assert.match(spec, /profile token[\s\S]*exactly one `var\/store\/backlog\/\*\.md`[\s\S]*ask the human once/);
  assert.ok(spec.includes('$CTRL/var/specs/<token>/<slug>.md'));
  assert.match(spec, /no product checkout[\s\S]*skip codebase/);
});

test('spec keeps brainstorming and the located precedence citation optional', () => {
  const spec = read('plugins/rstaff-pm/commands/spec.md');
  assert.match(spec, /superpowers:brainstorming[^\n]{0,120}installed/);
  assert.ok(spec.includes('$(node "${CLAUDE_PLUGIN_ROOT}/scripts/locate.js" rstaff-engineer)/rules/superpowers-precedence.md'));
  assert.ok(spec.includes('(when rstaff-engineer is installed)'));
  assert.ok(!spec.includes('${CLAUDE_PLUGIN_ROOT}/rules/'));
});

test('spec reviews only numbered criteria after writing and reports unreviewed failures', () => {
  const spec = read('plugins/rstaff-pm/commands/spec.md');
  const write = spec.indexOf('## Write the spec');
  const critic = spec.indexOf('## Critic');
  assert.ok(write >= 0 && critic > write, 'spec must be written before critic review');
  const criticPhase = spec.slice(critic, spec.indexOf('## Hand off'));
  for (const required of ['rstaff-pm:critic', 'fresh Task', 'only the written spec\'s',
    'numbered acceptance criteria, keyed by criterion number', '<number>  pass',
    '<number>  reject: <reason>', 'Critic (fresh context):',
    'Criteria the critic cannot falsify: <numbers or none>', 'rejected criterion']) {
    assert.ok(criticPhase.includes(required), `spec critic phase missing ${JSON.stringify(required)}`);
  }
  assert.match(criticPhase, /Task fails[\s\S]*spec is written but unreviewed/);
  assert.match(criticPhase, /Never claim it was\s+reviewed/);
});

test('spec picks the fast or full path from spec-path.js and reports the questions asked', () => {
  const spec = read('plugins/rstaff-pm/commands/spec.md');
  const section = (start, end) => spec.slice(spec.indexOf(start), spec.indexOf(end));
  assert.ok(spec.includes('list --repo <token> --json | node "${CLAUDE_PLUGIN_ROOT}/scripts/spec-path.js" <ID>'));
  assert.match(spec, /`spec-path\.js` exits non-zero, stop, report the lookup\s+failure, and write no spec/);
  assert.match(spec, /first line of the first message that reaches the human in\s+this run, unchanged, whether that message is a question or the final report[\s\S]*`Fast path:` follows\s+\*\*Fast path\*\*[\s\S]*`Full interview:` follows \*\*Interrogate\*\*/);
  assert.match(spec, /rough idea\. Print no `Fast path:` line, seed nothing from\s+any ticket, and never match the idea to a ticket by title or meaning/);
  const fast = section('## Fast path', '## Interrogate');
  assert.ok(fast.length > 0, 'Fast path section must precede Interrogate');
  assert.match(spec, /exactly one `var\/store\/backlog\/\*\.md`[\s\S]*for a ticket ID, the name without `\.md` of the one backlog file that\s+holds it[\s\S]*ask the human\s+once/);
  assert.ok(spec.includes(`grep -l '^## <ID>:' "$CTRL"/var/store/backlog/*.md`));
  assert.match(spec, /A token question is not\s+one of the fast path's questions; the path line opens the message after it/);
  for (const required of ['no brainstorming', 'and no grilling', 'At most 1 question reaches the human before the spec file exists',
    'never offers an option marked recommended or default', '`Needs a human call before engineering`',
    '`falsifier` appears\nverbatim', '`cheapest-test` appears verbatim in the test of\nat least one criterion']) {
    assert.ok(fast.includes(required), `fast path missing ${JSON.stringify(required)}`);
  }
  const interrogate = section('## Interrogate', '## Write the spec');
  assert.ok(interrogate.includes('`Full interview:`') && interrogate.includes('rough idea'));
  assert.ok(interrogate.includes('Call the Skill tool with `rstaff-pm:grilling`'));
  const write = section('## Write the spec', '## Critic');
  assert.ok(write.includes('`Decided by the spec writer (the human may overrule)`'));
  assert.ok(write.includes('`Needs a human call before engineering`'));
  assert.ok(write.indexOf('report in this order: the path line') >= 0
    && write.indexOf('the path line') < write.indexOf('Spec written: <path>'), 'report must open with the path line');
  assert.ok(write.indexOf('Spec written: <path>') < write.indexOf('`Questions asked: <n>`')
    && write.indexOf('`Questions asked: <n>`') < write.indexOf('Critic block'), 'report order must end Questions asked → Critic');
  assert.match(write, /`Spec written: <path>`, then the line\n`This spec is local: var\/ is gitignored, so git never tracks it\. \/pstack:poteto-mode and \/rstaff-engineer:review read it from this path\.`,\nthen `Decided by/,
    'the local-spec line must come right after Spec written and name its readers');
});

test('README PM quick start says specs stay local and need no commit', () => {
  const readme = read('README.md');
  const start = readme.indexOf('\n## PM quick start\n');
  assert.ok(start >= 0, 'README must have a PM quick start section');
  const end = readme.indexOf('\n## ', start + 1);
  const section = readme.slice(start, end < 0 ? undefined : end);
  for (const required of ['var/specs/', 'gitignored', '/rstaff-engineer:review', 'Nothing in the control repo needs a commit.']) {
    assert.ok(section.includes(required), `PM quick start missing ${JSON.stringify(required)}`);
  }
  assert.deepEqual(section.split('\n').filter(line => line.includes('commit')), ['Nothing in the control repo needs a commit.']);
});
