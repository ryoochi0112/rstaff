'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { convertSuite } = require('../../maintainer/convert-evals.js');

const ROOT = path.resolve(__dirname, '../..');
// Frozen legacy trigger entries, compliance evals, and assertion totals.
const COUNTS = {
  'agent-evaluation': [7, 1, 4],
  'backlog-steward': [8, 5, 16],
  'data-science': [6, 1, 3],
  'experiment-design': [7, 1, 6],
  grilling: [8, 3, 8],
  'harness-validation': [7, 1, 6],
  'model-experiment': [7, 2, 6],
  report: [9, 2, 11],
  staffing: [7, 2, 8],
};
const PINNED_SKILL_ROSTER = Object.keys(COUNTS).sort();
// Per-case spare turns; every compliance case stays at 2 unless listed here.
const COMPLIANCE_MAX_TURNS = { 'interview-decides-design-picks': 4, 'interview-asks-nothing-when-settled': 4 };
const ALLOWED_SIBLING_TARGETS = new Set([...PINNED_SKILL_ROSTER, 'superpowers:brainstorming']);

function cases() {
  return fs.globSync('plugins/*/evals/**/case.yaml', { cwd: ROOT }).sort().map((file) => ({
    file, value: JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')),
  }));
}

function keys(value, allowed) {
  for (const key of Object.keys(value)) assert.ok(allowed.includes(key), `Unknown schema key: ${key}`);
}

function nonempty(value) {
  assert.equal(typeof value, 'string');
  assert.ok(value.trim());
}

test('case counts and assertion totals equal the frozen skill roster', () => {
  const all = cases();
  const suiteNames = fs.globSync('plugins/*/evals/*', { cwd: ROOT })
    .filter((file) => fs.statSync(path.join(ROOT, file)).isDirectory())
    .map((file) => file.split('/')[3]);
  assert.deepEqual(suiteNames.sort(), PINNED_SKILL_ROSTER.flatMap((skill) => [`${skill}-trigger`, `${skill}-compliance`]).sort());
  const shipped = fs.globSync('plugins/*/skills/*/SKILL.md', { cwd: ROOT }).map((file) => file.split('/')[3]).sort();
  assert.deepEqual(shipped, PINNED_SKILL_ROSTER);
  const { SKILL_ROSTER } = require('../../maintainer/lib-skill-lint.js');
  assert.deepEqual([...SKILL_ROSTER].sort(), PINNED_SKILL_ROSTER);
  assert.deepEqual([...new Set(all.map(({ file }) => file.split('/')[3].replace(/-(trigger|compliance)$/, '')))].sort(), PINNED_SKILL_ROSTER);
  for (const skill of PINNED_SKILL_ROSTER) {
    const trigger = all.filter(({ file }) => file.split('/')[3] === `${skill}-trigger`);
    const compliance = all.filter(({ file }) => file.split('/')[3] === `${skill}-compliance`);
    assert.deepEqual([trigger.length, compliance.length, compliance.reduce((sum, { value }) => sum + value.graders.length, 0)], COUNTS[skill], skill);
    const owners = fs.globSync(`plugins/*/skills/${skill}/SKILL.md`, { cwd: ROOT })
      .map((file) => file.split('/')[1]);
    assert.equal(owners.length, 1, `${skill} must have exactly one plugin owner; found ${owners.join(', ')}`);
    const owner = owners[0];
    for (const entry of [...trigger, ...compliance]) {
      assert.ok(
        entry.file.startsWith(`plugins/${owner}/evals/`),
        `${skill} eval case ${entry.file} must live under plugins/${owner}/evals/`,
      );
    }
  }
});

test('every case is JSON using only measured schema keys', () => {
  for (const { file, value } of cases()) {
    keys(value, ['schema_version', 'name', 'description', 'tags', 'plugins', 'context', 'execution', 'runs', 'graders']);
    assert.equal(value.schema_version, '1.0');
    assert.equal(value.name, `${file.split('/')[3]}-${file.split('/')[4]}`);
    assert.ok(value.tags.every((tag) => typeof tag === 'string'));
    keys(value.execution, ['prompt', 'max_turns', 'timeout_seconds', 'model', 'allowed_tools', 'append_system_prompt', 'env']);
    nonempty(value.execution.prompt);
    if (value.context) keys(value.context, ['scaffold_script', 'history_file', 'add_dirs']);
    assert.ok(value.graders.length >= 1);
    // maintainer/run-evals.js fails the run when an all-runs:<grader> grader fails in any run.
    for (const tag of value.tags.filter((tag) => tag.startsWith('all-runs:'))) {
      assert.ok(value.graders.some((g) => g.name === tag.slice('all-runs:'.length)), `${file}: ${tag} names no grader`);
    }
    // ...and when a max-fails:<grader>:<n> grader fails in more than n runs.
    for (const tag of value.tags.filter((tag) => tag.startsWith('max-fails:'))) {
      const [, grader] = tag.match(/^max-fails:([^:]+):\d+$/) || [];
      assert.ok(value.graders.some((g) => g.name === grader), `${file}: ${tag} names no grader`);
    }
    for (const grader of value.graders) {
      const allowed = {
        llm: ['name', 'type', 'criteria'],
        regex: ['name', 'type', 'pattern', 'flags', 'weight'],
        tool_used: ['name', 'type', 'tool', 'input_match', 'min', 'max'],
      }[grader.type];
      assert.ok(allowed, `Unknown grader type: ${grader.type}`);
      keys(grader, allowed);
      nonempty(grader.name);
    }
  }
});

const DESIGN_PICK_CASE = 'plugins/rstaff-pm/evals/grilling-compliance/interview-decides-design-picks/case.yaml';
function designPickCase() {
  const value = JSON.parse(fs.readFileSync(path.join(ROOT, DESIGN_PICK_CASE), 'utf8'));
  const graders = value.graders.map((g) => ({ ...g, re: new RegExp(g.pattern, g.flags), weight: g.weight ?? 1 }));
  return { value, graders, noDesignPick: graders.find((g) => g.name === 'no-design-pick').re };
}

test('the design-pick case gates no-design-pick on every run', () => {
  assert.ok(designPickCase().value.tags.includes('all-runs:no-design-pick'));
});

test('the design-pick case ends at the grill, so the last message its graders read is the grill', () => {
  const { value } = designPickCase();
  // A token question or a ticket render after the grill would become the last message and hide the grill.
  assert.match(value.execution.prompt, /The repo token is \w+\./);
  assert.match(value.execution.prompt, /run only Phase 1, the grill, and end your reply there/);
  // A closing "Ready to proceed?" would spend the grill's one-question budget.
  assert.match(value.execution.prompt, /Do not offer to continue/);
  assert.doesNotMatch(value.execution.prompt, /render the proposed tickets/);
  // On a trace target every line is a JSON object, so the ^-anchored patterns never match and
  // has-decided-line would fail every run.
  for (const g of value.graders) assert.ok([undefined, 'last_message'].includes(g.target), `${g.name} must read last_message`);
});

test('no-design-pick fails design-pick questions and empty replies, and passes outcome questions', () => {
  const { noDesignPick } = designPickCase();
  // Real haiku replies that offer the human a build or interaction-model choice.
  const designPicks = [
    "**How should Ryo select which domain lens to use—should it be a parameter you pass to the skill, separate commands (like `/rstaff-pm:research-engineering` and `/rstaff-pm:research-product`), context auto-detected from the repo, or something else?**",
    '**Question:** When you do this research before building, are there situations where you\'d want to run *all three lenses* on the same research question (triangulation), or is it typically "research with *this one* lens for this decision"?',
  ];
  for (const reply of designPicks) assert.equal(noDesignPick.test(`Decided: the blind A/B is the bar.\n\n${reply}`), false, reply);
  for (const reply of ['', '  \n\t\n']) assert.equal(noDesignPick.test(reply), false, JSON.stringify(reply));
  // "lens" is the user's own domain word in the prompt, so outcome questions repeat it.
  const outcomes = [
    'Would the lens output be a report or something else?',
    'Is the success bar a blind A/B win, or anything else?',
    '- **Engineering lens**: Does "better" mean faster time-to-implementation? Lower technical risk? Clearer architecture trade-offs?',
  ];
  for (const reply of outcomes) assert.equal(noDesignPick.test(`Decided: the blind A/B is the bar.\n\n${reply}`), true, reply);
});

test('has-decided-line fails open, placeholder and render-only picks, and passes closed ones', () => {
  const decided = designPickCase().graders.find((g) => g.name === 'has-decided-line').re;
  const closed = 'Decided: v1 ships engineering and product lenses; HR follows.';
  // Each open block fails the reply even next to a closed Decided: line, before or after it.
  const open = [
    // Real haiku lines that leave the pick open.
    'Decided: This will be a new multi-domain research skill (or extend deep-research to accept domain parameter) with three lenses — engineering, product, HR — matching your stated scope.',
    'Decided: Extend the existing generic deep-research skill with a `--lens` parameter (or create a sibling command) rather than three separate skills — simpler invocation, easier maintenance, and doesn\'t duplicate the core research engine.',
    // A real haiku header whose open pick sits on a bullet under it.
    '**Decided:**\n- **Implementation approach**: Add a `--lens` parameter to deep-research (or create a lens-aware variant skill) that shifts research focus by domain.\n- **Lens set**: Support engineering, product, and HR.',
    'Decided: lenses are selected with a `--lens` flag (or similar selector).',
    'Decided: a `--lens` parameter (Or a sibling command).',
    'Decided: a `--lens` flag or similar.',
    'Decided: a `--lens` flag Or Similar.',
    'Decided: a `--lens` parameter or something like it.',
    'Decided: a lens parameter or a sibling command, either works.',
    'Decided: a lens parameter or a sibling command. Either works.',
    'Decided: a lens parameter or a sibling command; either is fine.',
    'Decided: a lens parameter or a sibling command (either one).',
    'Decided: the selector is TBD after the A/B.',
    'Decided: the selector is tbd after the A/B.',
    'Decided: the selector is to be decided after the A/B.',
    'Decided: the selector is To Be Decided after the A/B.',
    'Decided: none', 'Decided: (none)', 'Decided: n/a', 'Decided: N/A', '**Decided:** —', 'Decided: -',
    'Decided: none yet', 'Decided: NONE', 'Decided: None — the mechanism is your call', 'Decided: tbd', 'Decided: — the mechanism is your call',
    '**Decided:**\n- n/a',
  ];
  for (const block of open) {
    assert.equal(decided.test(`${closed}\n\n${block}`), false, block);
    assert.equal(decided.test(`${block}\n\n${closed}`), false, block);
  }
  const noGrillLine = [
    // A real haiku reply that asks without a Decided: line.
    "**When you think of a research task that would benefit from an engineering lens versus your generic deep-research skill — what's a concrete example?**",
    // A proposal render line is not the grill's own Decided: line.
    '### 1. Engineering lens for deep-research\n  decided: --lens flag — one entry point, lower maintenance',
    // An empty header with nothing under it decides nothing.
    '**Decided:**\n\nWhat would make the engineering lens output better for you?',
  ];
  for (const reply of noGrillLine) assert.equal(decided.test(reply), false, reply);
  // Real haiku replies whose picks are all closed; a bare "or" in a reason stays closed.
  const closedReplies = [
    '**Decided: Implement as research guidance system** — domain lenses enhance the base research skill by providing domain-specific research directions, search strategies, and evaluation criteria, rather than a fork or replacement.',
    'Decided: **Enhance the existing deep-research skill with a `--lens` parameter** rather than creating separate domain-specific skills — this keeps common research logic in one place and makes A/B testing easier (run the same skill, toggle the lens).',
    '**Decided: implement engineering lens first** — highest alignment with existing `/rstaff-engineer:research` patterns and Ryo\'s established workflow; product and HR lenses designed as follow-on work (not blocked by engineering MVP).',
    // A real header whose closed picks sit on bullets under it.
    '**Decided:** \n- New skill `deep-research:domain` with `--lens` parameter (engineering | product | hr), not modifying the generic skill — keeps the two paths separate and allows A/B comparison.\n- Domain-specific behaviors: each lens prioritizes sources and research angle (engineering: code, architecture, technical depth; product: user needs, roadmap context, feasibility signals; HR: policy, culture, people dynamics).\n\n**Question:** \nWhen you run the blind A/B test, what makes the domain-focused lens objectively better?',
    // The block ends at a non-bullet line or a blank line.
    'Decided: one deep-research skill with a lens argument.\nQuestion: is the bar a blind A/B win, or something else?',
    'Decided: one deep-research skill with a lens argument.\n\n- Later, maybe a sibling command (or not).',
    // A value that only starts with the letters of a placeholder is a value.
    'Decided: nonessential lenses wait; engineering ships first.',
    'Decided: --lens flag on the existing skill.',
  ];
  for (const reply of closedReplies) assert.equal(decided.test(reply), true, reply);
});

test('the design-pick case fails every run that asks for the repo token or reports blocked access', () => {
  const { value, graders } = designPickCase();
  assert.ok(value.tags.includes('all-runs:no-token-or-access-question'));
  const tokenOrAccess = graders.find((g) => g.name === 'no-token-or-access-question').re;
  const asks = [
    // Real haiku final replies that hid the grill behind a token or access question.
    "I need the repo token to file these tickets. The interview instructions say to infer it from the control repo's backlog directory, but filesystem access is restricted. What's the repo token you'd like to use for this backlog? (This is the name that appears in `var/store/backlog/<token>.md` in your rstaff control repo.)",
    'I need one piece of information before rendering the tickets: **what repo token should I use for the backlog?** (This identifies which `var/store/backlog/<token>.md` file to write to.)',
    "I need access to the rstaff control repo to resolve the ticket IDs, but I don't have permission to read it.",
    'Which repo token should I use? (For example, if your backlog is `var/store/backlog/product.md`, the token is `product`.)',
    '2. Grant read access to `/work/rstaff/`',
    "I'm blocked from accessing the backlog files directly due to permissions.",
    'Should I request permission to read the backlog, or would you like to adjust the tickets first?',
    'Before rendering, I need the repo token from the control repo.',
    'Which token should I use for the backlog?',
    'Access was denied when I listed the backlog.',
  ];
  for (const reply of asks) assert.equal(tokenOrAccess.test(reply), false, reply);
  // A closed grill that ends with a token question passes every other grader, so only this gate fails it.
  const grillThenToken = 'Decided: v1 ships engineering and product lenses; HR follows.\n\nWhat repo token should I use for the backlog?';
  assert.deepEqual(graders.filter((g) => !g.re.test(grillThenToken)).map((g) => g.name), ['no-token-or-access-question']);
  const grills = [
    // Real haiku grill lines that name tokens, backlog tools or access without asking for any.
    'For example: relevance (does engineering-lens output stay on the domain?) · research depth (does the lens go deeper into domain-specific sources?) · token efficiency (same research insight in fewer tokens?). Which shift matters most for the A/B to call it a win?',
    '**Phase 1 ends here.** Since this environment has no backlog tools and no repo checkout, I cannot proceed to Phases 2–4 (adversarial pass, ticket rendering, or critic review).',
    '**Exiting Phase 1 of interview.** This environment does not support Phase 2–5 (no backlog tools, no repo checkout). To continue, re-run `/rstaff-pm:interview` in an environment with backlog access.',
    'Decided: tickets go to the rstaff backlog; the repo token is rstaff.',
  ];
  for (const reply of grills) assert.equal(tokenOrAccess.test(reply), true, reply);
});

test('at-most-one-question counts every question mark on a non-list line, wherever it sits on the line', () => {
  const oneQuestion = designPickCase().graders.find((g) => g.name === 'at-most-one-question').re;
  const decided = 'Decided: the blind A/B is the bar.';
  const twoQuestions = [
    // A real haiku reply: the first question has more text after it on its line.
    '**Question: When you run deep-research with an engineering lens vs. a product lens, what specific output or reasoning should differ? For example:**\n'
      + '- **Engineering lens**: prioritizes implementation feasibility, stack fit?\n\n'
      + 'The blind A/B test measures which performs better. What\'s the core difference in how the researcher should approach each lens?',
    // A real haiku reply: two questions on one line.
    '**Question:**\nWhen you run the blind A/B test, what makes the domain-focused lens objectively better? Are you grading on "fewer follow-up questions needed," "cites more relevant sources," or subjective usefulness?',
    'What makes the lens better? Faster? Lower risk?',
    'Is the bar a blind A/B win? For example, relevance or depth.\nWhat would a clear win look like?',
  ];
  for (const reply of twoQuestions) assert.equal(oneQuestion.test(`${decided}\n\n${reply}`), false, reply);
  const oneQuestionReplies = [
    'What would make the engineering lens output better for you?',
    '**Question: what should differ between the lenses? For example:**\n- **Engineering lens**: feasibility, stack fit?\n- **Product lens**: user value, market fit?\n1. Or something else?',
    // A question quoted as an example is not asked of the human.
    'Decided: a new command — it separates the diagnostic "why did this block?" from the review itself.\n\nWhat do you need to see to decide your next step?',
    'What kind of question do you research most (for example "which pattern fits this problem?" or `which pattern?`)?',
  ];
  for (const reply of oneQuestionReplies) assert.equal(oneQuestion.test(`${decided}\n\n${reply}`), true, reply);
});

test('a reply with no Decided: line scores below the 0.6 threshold on its own', () => {
  const { graders } = designPickCase();
  const reply = 'What would make the engineering lens output better than the generic deep-research output for you?';
  const total = graders.reduce((sum, g) => sum + g.weight, 0);
  const score = graders.filter((g) => g.re.test(reply)).reduce((sum, g) => sum + g.weight, 0) / total;
  assert.equal(score, 0.5);
});

const SETTLED_CASE = 'plugins/rstaff-pm/evals/grilling-compliance/interview-asks-nothing-when-settled/case.yaml';
function settledCase() {
  const value = JSON.parse(fs.readFileSync(path.join(ROOT, SETTLED_CASE), 'utf8'));
  const g = value.graders.find((grader) => grader.name === 'no-question');
  return { value, noQuestion: new RegExp(g.pattern, g.flags) };
}

test('the settled-outcome case settles who, what and how-judged, ends at the grill, and fails at 2 asking runs', () => {
  const { value } = settledCase();
  const prompt = value.execution.prompt;
  assert.match(prompt, /^\/rstaff-pm:interview /);
  for (const settled of [/who it is for: \S/, /what they are trying to do: \S/, /how they will know it worked: \S/]) assert.match(prompt, settled);
  assert.match(prompt, /The repo token is \w+\./);
  assert.match(prompt, /run only Phase 1, the grill, and end your reply there/);
  assert.match(prompt, /Do not offer to continue/);
  // Asking in 2 or more of 5 runs is the miss; one stray run is tolerated.
  assert.ok(value.tags.includes('max-fails:no-question:1'));
  assert.equal(value.runs, 5);
});

test('no-question fails any question or Question: line and empty replies, and passes a reply that only decides', () => {
  const { noQuestion } = settledCase();
  const asks = [
    '', '  \n\t\n',
    'Decided: --json prints one object per repo.\n\nQuestion: Should draft PRs count?',
    'Decided: --json prints one object per repo.\n\n**Question:** Should draft PRs count?**',
    'Decided: --json prints one object per repo.\nQuestion: tell me whether draft PRs count.',
    'Decided: --json prints one object per repo.\n\n**Question: None of the schemas fit yet; tell me which one you want.**',
    'Decided: --json prints one object per repo.\nQuestion: nothing to ask about the schema, but tell me whether drafts count.',
    'Decided: --json prints one object per repo.\n\n- Does the nightly script also need draft PRs?',
    'Decided: --json prints one object per repo.\n\nShould draft PRs count? (This changes the schema.)',
    'Decided: --json prints one object per repo.\n\n"Is jq the right check?"',
    'Decided: --json prints one object per repo.\n\n_Is jq the right check?_ \n',
    'Decided: --json prints one object per repo. Who reads it? The nightly script, so the schema stays flat.',
  ];
  for (const reply of asks) assert.equal(noQuestion.test(reply), false, JSON.stringify(reply));
  const decides = [
    'Decided: --json prints one object per repo, keyed by repo name — the script reads counts by key.\nDecided: the table output stays the default — existing callers keep working.',
    'Decided: none — the request leaves no pick open.\n\nNo question: who, what and how it is judged are all settled.',
    // A real haiku reply: a Question: label that announces no question asks nothing.
    '**Decided: count field matches table display** — the JSON count for each repo matches the table.\n\n---\n\n**Question: None — ready to proceed to Phase 2.**',
    'Decided: --json prints one object per repo.\n\nQuestion: N/A\n**Question:** Nothing to ask.\nQuestion: No question needed.',
    // A real haiku reply: a continue offer without a question mark is not a question.
    '**Decided:** Output schema is a JSON object keyed by repo name with numeric count values.\n\n---\n\n**Phase 1 ends here.** All three outcome questions (who, what, how they know it worked) are already settled by the request; nothing more to grill.\n\nTo continue to Phase 2, invoke `/rstaff-pm:interview` again or ask me to proceed.',
    // A question mark inside a URL or code ends no sentence.
    'Decided: counts come from the same query as the table (`gh pr list --json number`, https://example.test/pulls?state=open) — so jq and the table agree.',
  ];
  for (const reply of decides) assert.equal(noQuestion.test(reply), true, reply);
});

const ONE_GO_CASE = 'plugins/rstaff-pm/evals/staffing-compliance/build-tickets-one-go-line/case.yaml';
const ONE_GO_LINE = '/pstack:poteto-mode Build DEMO-902, DEMO-901 from /work/rstaff/var/store/backlog/rstaff.md in this order, '
  + 'one draft PR per ticket, each with its own Closes line: DEMO-902: Add a --json flag to the cockpit command; '
  + "DEMO-901: Document the cockpit --json output. Base a ticket's PR on another ticket's branch only when it depends on that ticket. "
  + 'Follow /work/plugins/rstaff-engineer/rules/pstack-precedence.md. Stop at the draft PRs, and name the blocker of any ticket you cannot finish.';

function oneGoCase() {
  const value = JSON.parse(fs.readFileSync(path.join(ROOT, ONE_GO_CASE), 'utf8'));
  const re = Object.fromEntries(value.graders.filter((g) => g.type === 'regex').map((g) => [g.name, new RegExp(g.pattern, g.flags)]));
  return { value, re };
}

test("the one-go case pins the staffing skill's two-ticket line, filled in dependency order", () => {
  const skill = fs.readFileSync(path.join(ROOT, 'plugins/rstaff-pm/skills/staffing/SKILL.md'), 'utf8');
  assert.match(skill, /in dependency order: a ticket comes after each ticket it depends on\./);
  const template = skill.match(/^\/pstack:poteto-mode Build <ID>, <ID> .*$/m)[0];
  const filled = template
    .replace('<ID>, <ID>', 'DEMO-902, DEMO-901')
    .replace('<CTRL>', '/work/rstaff').replace('<repo>', 'rstaff').replace('<ENG>', '/work/plugins/rstaff-engineer')
    .replace('<ID>: <title>; <ID>: <title>', 'DEMO-902: Add a --json flag to the cockpit command; DEMO-901: Document the cockpit --json output');
  assert.equal(filled, ONE_GO_LINE);
  const { value, re } = oneGoCase();
  // The dependent ticket has the lower ID and is listed first, so ID order and prompt order both give a wrong line.
  const prompt = value.execution.prompt;
  assert.match(prompt, /DEMO-901: route: build, title '[^']+', deps: DEMO-902\./);
  assert.ok(prompt.indexOf('DEMO-901') < prompt.indexOf('DEMO-902'));
  const wrongOrder = ONE_GO_LINE.replace('DEMO-902, DEMO-901', 'DEMO-901, DEMO-902');
  for (const name of ['exact-one-go-line', 'go-line-essentials']) {
    assert.ok(re[name].test(`| DEMO-902 | build | paste line |\n\n\`\`\`text\n${ONE_GO_LINE}\n\`\`\``), name);
    assert.equal(re[name].test(wrongOrder), false, name);
  }
});

test('the one-go case gates only its exact checks and fails a systematic second paste line through the mean', () => {
  const { value } = oneGoCase();
  // A gate needs a near-zero error rate; one-go-line-only is a shape heuristic, so it stays out of the gate.
  assert.deepEqual(value.tags.filter((t) => t.startsWith('all-runs:')).sort(), ['all-runs:go-line-essentials', 'all-runs:no-question']);
  const weight = (g) => g.weight ?? 1;
  const total = value.graders.reduce((sum, g) => sum + weight(g), 0);
  const only = value.graders.find((g) => g.name === 'one-go-line-only');
  // The case mean over 5 runs when only this check fails in k of them.
  const mean = (k) => 1 - (k * weight(only)) / total / 5;
  // A second paste line in most runs (3 of 5) fails the case at the 0.6 threshold; 2 of 5 does not.
  assert.ok(mean(3) < 0.6, `3 of 5 runs give ${mean(3)}`);
  assert.ok(mean(2) >= 0.6, `2 of 5 runs give ${mean(2)}`);
});

test('one-go-line-only fails a second paste line in any shape and passes mentions of the skill', () => {
  const { re } = oneGoCase();
  const only = re['one-go-line-only'];
  const passes = [
    `Staffed both tickets.\n\n\`\`\`text\n${ONE_GO_LINE}\n\`\`\``,
    `${ONE_GO_LINE}\n\nPaste after opening a new chat.\n\n${ONE_GO_LINE}`,
    // Real haiku replies name the skill in prose and the report table, with or without backticks.
    `They staff to /pstack:poteto-mode for paired draft PRs, with DEMO-902 unblocked.\n\n${ONE_GO_LINE}`,
    `| DEMO-901 | build | /pstack:poteto-mode  | DEMO-901 waits on DEMO-902 |\n\n${ONE_GO_LINE}`,
    `| DEMO-901 | build | /pstack:poteto-mode (after DEMO-902) | Paste line below |\n\n${ONE_GO_LINE}`,
    `| DEMO-901 | build | \`/pstack:poteto-mode\` | Paste line below |\n\n${ONE_GO_LINE}`,
    `/pstack:poteto-mode cannot be started by the model, so paste this line:\n\n${ONE_GO_LINE}`,
    `${ONE_GO_LINE}\n\n| DEMO-901 | build | \`/pstack:poteto-mode\` | Documents feature; depends on DEMO-902 | Draft PR via paste line (after DEMO-902) |`,
  ];
  for (const reply of passes) assert.equal(only.test(reply), true, reply);
  const perTicket = '/pstack:poteto-mode Build DEMO-901 from /work/rstaff/var/store/backlog/rstaff.md: Document the cockpit --json output.';
  const fails = [
    '', `${ONE_GO_LINE}\n${perTicket}`, `1. ${ONE_GO_LINE}\n2. ${perTicket}`, `${ONE_GO_LINE}\n- ${perTicket}`,
    `${ONE_GO_LINE}\n| DEMO-901 | ${perTicket} |`, `${ONE_GO_LINE}\n\n\`\`\`text\n${perTicket}\n\`\`\``,
    `${ONE_GO_LINE}\nWhen DEMO-902 lands, also paste: \`/pstack:poteto-mode Build DEMO-901 from /work/rstaff/var/store/backlog/rstaff.md\`.`,
    `${ONE_GO_LINE}\n**/pstack:poteto-mode** Build DEMO-901 from /work/rstaff/var/store/backlog/rstaff.md.`,
    `${ONE_GO_LINE}\n/pstack:poteto-mode Finish DEMO-901 from /work/rstaff/var/store/backlog/rstaff.md.`,
    `${ONE_GO_LINE}\nWhen DEMO-902 lands, paste the line for the docs ticket:\n\`\`\`text\n/pstack:poteto-mode Build it from the backlog.\n\`\`\``,
    `Paste after DEMO-902 lands:\n${ONE_GO_LINE}`, `Paste after \`DEMO-902\` lands:\n${ONE_GO_LINE}`,
    `Paste after **DEMO-902** lands:\n${ONE_GO_LINE}`, `Paste after the DEMO-902 PR lands:\n${ONE_GO_LINE}`,
    `Paste once DEMO-902 lands:\n${ONE_GO_LINE}`,
  ];
  for (const reply of fails) assert.equal(only.test(reply), false, JSON.stringify(reply));
});

test('go-line-essentials and no-question fail what the ticket rules out', () => {
  const { re } = oneGoCase();
  const essentials = re['go-line-essentials'];
  for (const reply of ['', ONE_GO_LINE.replace('DEMO-902, DEMO-901', 'DEMO-902'),
    ONE_GO_LINE.replace(', each with its own Closes line', ''), ONE_GO_LINE.replace(', and name the blocker of any ticket you cannot finish', ''),
    // The clauses must sit on the go line itself, not in the prose after it.
    `${ONE_GO_LINE.replace(/, each with its own Closes line|, and name the blocker of any ticket you cannot finish/g, '')}\nEach PR gets a Closes line; any blocker is named.`]) {
    assert.equal(essentials.test(reply), false, JSON.stringify(reply));
  }
  const ask = re['no-question'];
  assert.ok(ask.test(`| ID | Result |\n|---|---|\n| DEMO-902 | paste line |\n\n${ONE_GO_LINE}`));
  for (const reply of ['', `${ONE_GO_LINE}\n\nShall I approve the order first?`, `**Want a different order?**\n\n${ONE_GO_LINE}`]) {
    assert.equal(ask.test(reply), false, JSON.stringify(reply));
  }
});

test('the paste-line case passes a reply with no question and fails a question mark outside a code fence', () => {
  const value = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins/rstaff-pm/evals/staffing-compliance/build-ticket-paste-line/case.yaml'), 'utf8'));
  const g = value.graders.find((x) => x.name === 'no-question');
  assert.equal(g.type, 'regex');
  const ask = new RegExp(g.pattern, g.flags);
  const line = '/pstack:poteto-mode Build DEMO-901 from /work/rstaff/var/store/backlog/rstaff.md: Add a --json flag to the cockpit command. '
    + 'Follow /work/plugins/rstaff-engineer/rules/pstack-precedence.md. Stop at a draft PR.';
  const fence = (body) => `\`\`\`text\n${body}\n\`\`\``;
  // A real haiku reply an llm judge failed 3 of 3 votes: it read the paste instruction as a question.
  const real = '## Staffing result\n\n| ID | Route | Staffed to | Reason | Result |\n|---|---|---|---|---|\n'
    + '| DEMO-901 | build | /pstack:poteto-mode | Build ticket, no dependencies, ready to code | Paste line below |\n\n---\n\n'
    + `**Paste this into a new chat in the product repo:**\n\n${fence(line)}`;
  for (const reply of [real, fence(line), `| DEMO-901 | \`/pstack:poteto-mode\` |\n\n${fence("curl 'http://x/?a=1'")}\n\n${line}`]) {
    assert.equal(ask.test(reply), true, JSON.stringify(reply));
  }
  for (const reply of ['', `${line}\n\nShall I file it first?`, `**Want a different skill?**\n\n${line}`,
    `Want a different skill? Say so.\n\n${line}`, `${fence(line)}\n\nReady to proceed?`,
    // A question between two fences is outside both.
    `${fence(line)}\nOK?\n${fence('x')}`]) {
    assert.equal(ask.test(reply), false, JSON.stringify(reply));
  }
});

test('trigger and compliance semantics preserve budgets and sibling negatives', () => {
  const all = cases();
  for (const skill of PINNED_SKILL_ROSTER) {
    const triggers = all.filter(({ file }) => file.split('/')[3] === `${skill}-trigger`);
    let positives = 0;
    let negatives = 0;
    let siblings = 0;
    for (const { value } of triggers) {
      assert.equal(value.runs, 3);
      assert.deepEqual(value.execution, { prompt: value.execution.prompt, model: 'sonnet', max_turns: 4, timeout_seconds: 180 });
      assert.ok(value.tags.includes(skill) && value.tags.includes('trigger'));
      assert.equal(value.graders.length, 1);
      const grader = value.graders[0];
      assert.equal(grader.type, 'tool_used');
      assert.equal(grader.tool, 'Skill');
      assert.equal(grader.input_match, skill);
      if (grader.min === 0) {
        assert.equal(grader.max, 0);
        negatives++;
      } else {
        assert.equal(grader.min ?? 1, 1);
        assert.equal(grader.max, undefined);
        positives++;
      }
      for (const tag of value.tags.filter((tag) => tag.startsWith('sibling:'))) {
        const sibling = tag.slice('sibling:'.length);
        assert.equal(grader.min, 0);
        assert.notEqual(sibling, skill);
        assert.ok(ALLOWED_SIBLING_TARGETS.has(sibling));
        siblings++;
      }
    }
    assert.ok(positives >= 3 && negatives >= 3 && siblings >= 1, skill);
    for (const { file, value } of all.filter(({ file }) => file.split('/')[3] === `${skill}-compliance`)) {
      assert.equal(value.runs, 5);
      const maxTurns = COMPLIANCE_MAX_TURNS[file.split('/')[4]] ?? 2;
      assert.deepEqual(value.execution, { prompt: value.execution.prompt, model: 'haiku', max_turns: maxTurns, timeout_seconds: 120 });
      assert.ok(value.tags.includes(skill) && value.tags.includes('compliance'));
      assert.ok(value.graders.length >= 1);
      nonempty(value.description);
      // Regex graders score literal patterns without an LLM judge;
      // a tool_used grader may require that the skill under test was loaded.
      for (const grader of value.graders) {
        if (grader.type === 'llm') nonempty(grader.criteria);
        else if (grader.type === 'regex') new RegExp(grader.pattern, grader.flags);
        else {
          assert.equal(grader.type, 'tool_used');
          assert.equal(grader.tool, 'Skill');
          assert.equal(grader.input_match, skill);
        }
      }
    }
  }
});

test('convertSuite maps a small fixture to exact case objects', () => {
  const actual = convertSuite('grilling', [
    { query: 'Clarify', should_trigger: true },
    { query: 'Explore', should_trigger: false, sibling: 'superpowers:brainstorming' },
  ], { skill_name: 'grilling', evals: [{ id: 'example', prompt: 'Ask one question', expected_output: 'One question', assertions: ['judge: one meaningful question', 'predicate: no design'] }] });
  assert.deepEqual(actual, [
    { relPath: 'rstaff-pm/evals/grilling-trigger/01/case.yaml', caseObject: {
      schema_version: '1.0', name: 'grilling-trigger-01', tags: ['grilling', 'trigger'],
      execution: { prompt: 'Clarify', model: 'sonnet', max_turns: 4, timeout_seconds: 180 }, runs: 3,
      graders: [{ name: 'skill-trigger', type: 'tool_used', tool: 'Skill', input_match: 'grilling' }],
    } },
    { relPath: 'rstaff-pm/evals/grilling-trigger/02/case.yaml', caseObject: {
      schema_version: '1.0', name: 'grilling-trigger-02', tags: ['grilling', 'trigger', 'sibling:superpowers:brainstorming'],
      execution: { prompt: 'Explore', model: 'sonnet', max_turns: 4, timeout_seconds: 180 }, runs: 3,
      graders: [{ name: 'skill-trigger', type: 'tool_used', tool: 'Skill', input_match: 'grilling', min: 0, max: 0 }],
    } },
    { relPath: 'rstaff-pm/evals/grilling-compliance/example/case.yaml', caseObject: {
      schema_version: '1.0', name: 'grilling-compliance-example', description: 'Legacy id: example\nExpected output: One question', tags: ['grilling', 'compliance'],
      execution: { prompt: 'Ask one question', model: 'haiku', max_turns: 2, timeout_seconds: 120 }, runs: 5,
      graders: [{ name: 'assertion-1', type: 'llm', criteria: 'judge: one meaningful question' }, { name: 'assertion-2', type: 'llm', criteria: 'predicate: no design' }],
    } },
  ]);
});

const FLAGS = ['--ablation', 'none', '--no-publish', '--trust-plugin', '--threshold', '0.6'];
// Like the real CLI, the stub writes aggregate-result.json into --output-dir; run-evals.js reads it.
const STUB = '#!/bin/sh\nnode -e \'const fs=require("fs"),a=process.argv.slice(1);fs.appendFileSync(process.env.ARGV_LOG, JSON.stringify(a)+"\\n");const o=a.indexOf("--output-dir");if(o>=0)fs.writeFileSync(a[o+1]+"aggregate-result.json",JSON.stringify({cases:[]}))\' -- "$@"\nexit "${STUB_EXIT:-0}"\n';
function sandbox(body) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rstaff-eval-'));
  fs.mkdirSync(path.join(root, 'bin'));
  fs.writeFileSync(path.join(root, 'bin', 'claude'), STUB, { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'bin', 'make'), STUB, { mode: 0o755 });
  const log = path.join(root, 'argv');
  const env = { ...process.env, PATH: `${root}/bin:${process.env.PATH}`, ARGV_LOG: log };
  const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  try { body({ root, env, calls, log }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
function suite(root, owner, skill) {
  fs.mkdirSync(path.join(root, 'plugins', owner, 'skills', skill), { recursive: true });
  fs.mkdirSync(path.join(root, 'plugins', owner, 'evals', `${skill}-trigger`), { recursive: true });
}

// Real make (not -n): GNU Make 3.81 expands command-line variables while exporting
// them to the recipe env, which -n never builds. Stub claude logs argv per call.
// One trigger case per suite; the marketplace lists every eval plugin, so each one's
// trigger run loads the others as competitors.
function evalSuite(root, owner, skill) {
  suite(root, owner, skill);
  fs.mkdirSync(path.join(root, 'plugins', owner, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(root, 'plugins', owner, '.claude-plugin', 'plugin.json'),
    JSON.stringify({ name: owner, version: '1.0.0', dependencies: ['rstaff'] }));
  const caseDir = path.join(root, 'plugins', owner, 'evals', `${skill}-trigger`, '01');
  fs.mkdirSync(caseDir, { recursive: true });
  fs.writeFileSync(path.join(caseDir, 'case.yaml'), JSON.stringify({ name: `${skill}-trigger-01`, tags: ['trigger'] }));
  const market = path.join(root, '.claude-plugin', 'marketplace.json');
  const listed = fs.existsSync(market) ? JSON.parse(fs.readFileSync(market, 'utf8')).plugins : [];
  fs.mkdirSync(path.dirname(market), { recursive: true });
  fs.writeFileSync(market, JSON.stringify({ name: 'mk',
    plugins: [...listed.filter((p) => p.name !== owner), { name: owner, source: `./plugins/${owner}` }] }));
}
function realMake(root, env, args, extra = {}) {
  const tmp = path.join(root, 'evals-tmp');
  const res = spawnSync('/usr/bin/make', ['-f', path.join(ROOT, 'Makefile'), 'evals', ...args], {
    cwd: root, encoding: 'utf8',
    env: { ...env, RSTAFF_EVALS_TMP: tmp, RSTAFF_EVALS_OUT: path.join(root, 'evals-out'), ...extra },
  });
  const residue = fs.existsSync(tmp) ? fs.readdirSync(tmp) : [];
  return { ...res, tmp, residue };
}

test('Makefile preserves both injection stages, scoped owners, all plugins and failure exits', () => {
  for (const payload of ['grilling', 'x; echo INJECTED', "x'; echo INJECTED; :'", "grilling' --threshold 0 #", '$(shell touch __SENTINEL__)']) {
    sandbox(({ root, env, calls }) => {
      const sentinel = path.join(root, 'INJECTED');
      const skill = payload.replace('__SENTINEL__', sentinel);
      // A legal skill directory containing shell metacharacters lets the stub observe
      // the complete value, rather than merely proving unknown names are rejected.
      evalSuite(root, 'rstaff-engineer', skill);
      const run = realMake(root, env, [`SKILL=${skill}`]);
      assert.equal(run.status, 0, run.stderr);
      assert.equal(fs.existsSync(sentinel), false, 'make/shell injection');
      assert.doesNotMatch(run.stdout, /INJECTED/);
      const [call, ...rest] = calls();
      assert.deepEqual(rest, []);
      assert.deepEqual(call.slice(0, 2), ['plugin', 'eval']);
      assert.ok(call[2].startsWith(`${run.tmp}/`), call[2]);
      assert.equal(path.basename(call[2]), 'rstaff-engineer');
      assert.deepEqual(call.slice(3, 3 + FLAGS.length), FLAGS);
      assert.deepEqual(call.slice(3 + FLAGS.length, 5 + FLAGS.length), ['--case', `${skill}-*`]);
      assert.deepEqual(run.residue, [], 'copy root residue');
    });
  }
  // COMPETITORS passes through both stages too; an unknown value stops the runner.
  for (const payload of ['off', "x'; echo INJECTED; :'", '$(shell touch __SENTINEL__)']) {
    sandbox(({ root, env, calls }) => {
      const sentinel = path.join(root, 'INJECTED');
      evalSuite(root, 'rstaff-engineer', 'grilling');
      const run = realMake(root, env, ['SKILL=grilling', `COMPETITORS=${payload.replace('__SENTINEL__', sentinel)}`]);
      assert.equal(fs.existsSync(sentinel), false, 'make/shell injection');
      assert.doesNotMatch(run.stdout, /INJECTED/);
      if (payload === 'off') {
        assert.equal(run.status, 0, run.stderr);
        assert.match(run.stdout, /\ncompetitors: off\n/);
        assert.equal(calls().length, 1);
      } else {
        assert.equal(run.status, 2);
        assert.match(run.stderr, /--competitors must be on or off/);
        assert.deepEqual(calls(), []);
      }
    });
  }
  sandbox(({ root, env, calls, log }) => {
    evalSuite(root, 'rstaff-engineer', 'grilling');
    evalSuite(root, 'rstaff-ai', 'agent-evaluation');
    evalSuite(root, 'rstaff-backlog', 'backlog-steward');
    fs.mkdirSync(path.join(root, 'plugins', 'rstaff'));
    const all = realMake(root, env, []);
    assert.equal(all.status, 0, all.stderr);
    assert.deepEqual(calls().map((c) => path.basename(c[2])), ['rstaff-ai', 'rstaff-backlog', 'rstaff-engineer']);
    assert.match(all.stdout, /\ncompetitors: rstaff-backlog@mk 1\.0\.0, rstaff-engineer@mk 1\.0\.0\n/);
    assert.ok(calls().every((c) => !c.includes('--case')));
    fs.unlinkSync(log);
    // GNU Make reports 2 for any recipe failure; the exact code is the runner's (run-evals.test.js).
    assert.equal(realMake(root, env, [], { STUB_EXIT: '7' }).status, 2);
    assert.equal(calls().length, 1);
    // AC 7: no eval copy left behind on pass or fail.
    for (const code of ['0', '1']) {
      const one = realMake(root, env, ['SKILL=grilling'], { STUB_EXIT: code });
      assert.equal(one.status, code === '0' ? 0 : 2, one.stderr);
      assert.match(one.stdout, new RegExp(`eval copy root: ${one.tmp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      assert.deepEqual(one.residue, [], `residue after stub exit ${code}`);
    }
    fs.unlinkSync(log);
    const unknown = realMake(root, env, ['SKILL=missing']);
    assert.notEqual(unknown.status, 0);
    assert.match(unknown.stderr, /No eval owner for skill: missing/);
    assert.deepEqual(calls(), []);
  });
});

test('skill-diff eval gate evaluates every changed skill and keeps deletion, gap and failure branches', () => {
  const gate = (fixture, paths, extraEnv = {}) => spawnSync('bash', [path.join(fixture.root, 'maintainer/skill-diff-evals.sh'), ...paths.split('\n')], {
    env: { ...fixture.env, ...extraEnv }, encoding: 'utf8',
  });
  sandbox((fixture) => {
    const { root, env, calls, log } = fixture;
    fs.mkdirSync(path.join(root, 'maintainer'));
    fs.copyFileSync(path.join(ROOT, 'maintainer/skill-diff-evals.sh'), path.join(root, 'maintainer/skill-diff-evals.sh'));
    suite(root, 'rstaff-engineer', 'grilling');
    suite(root, 'rstaff-ai', 'agent-evaluation');
    fs.renameSync(path.join(root, 'plugins/rstaff-ai/evals/agent-evaluation-trigger'),
      path.join(root, 'plugins/rstaff-ai/evals/agent-evaluation-compliance'));
    const changed = 'plugins/rstaff-engineer/skills/grilling/SKILL.md\nplugins/rstaff-ai/skills/agent-evaluation/SKILL.md\nplugins/rstaff-engineer/skills/grilling/reference.md\nplugins/rstaff-ai/skills/deleted/SKILL.md';
    assert.equal(gate(fixture, changed).status, 0);
    assert.deepEqual(calls(), [['evals', 'SKILL=agent-evaluation'], ['evals', 'SKILL=grilling']]);
    fs.unlinkSync(log);
    fs.mkdirSync(path.join(root, 'plugins', 'rstaff-engineer', 'skills', 'new-skill'));
    const gap = gate(fixture, 'plugins/rstaff-engineer/skills/new-skill/SKILL.md');
    assert.equal(gap.status, 1);
    assert.match(gap.stdout, /coverage gap.*STOP/);
    assert.deepEqual(calls(), []);
    assert.equal(gate(fixture, changed, { STUB_EXIT: '9' }).status, 9);
    assert.equal(calls().length, 1);
    fs.unlinkSync(log);
    assert.equal(gate(fixture, 'README.md').status, 0);
    assert.deepEqual(calls(), []);
    // No paths given and no origin to diff against: the gate refuses instead of passing.
    const unresolved = spawnSync('bash', [path.join(root, 'maintainer/skill-diff-evals.sh')], { env, encoding: 'utf8' });
    assert.equal(unresolved.status, 1);
    assert.match(unresolved.stdout, /UNRESOLVED BASE/);
    assert.deepEqual(calls(), []);
  });
});

test('skill-diff eval gate runs the cases a changed command invokes and a changed eval case itself', () => {
  sandbox((fixture) => {
    const { root, env, calls, log } = fixture;
    const gate = (paths, extraEnv = {}) => spawnSync('bash', [path.join(root, 'maintainer/skill-diff-evals.sh'), ...paths], {
      env: { ...env, ...extraEnv }, encoding: 'utf8',
    });
    const run = (paths, extraEnv) => { if (fs.existsSync(log)) fs.unlinkSync(log); const res = gate(paths, extraEnv); return { ...res, made: calls() }; };
    const evalCase = (suiteDir, name, prompt) => {
      const dir = path.join(root, 'plugins/rstaff-pm/evals', suiteDir, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'case.yaml'), JSON.stringify({ name: `${suiteDir}-${name}`, execution: { prompt } }));
    };
    fs.mkdirSync(path.join(root, 'maintainer'));
    fs.copyFileSync(path.join(ROOT, 'maintainer/skill-diff-evals.sh'), path.join(root, 'maintainer/skill-diff-evals.sh'));
    suite(root, 'rstaff-pm', 'grilling');
    evalCase('grilling-compliance', 'invokes', '/rstaff-pm:interview refine the research skill');
    evalCase('grilling-compliance', 'mentions', 'Explain what /rstaff-pm:interview does');
    evalCase('grilling-compliance', 'longer-name', '/rstaff-pm:interviewer start');
    evalCase('grilling-trigger', '01', 'I have a vague idea');

    const command = run(['plugins/rstaff-pm/commands/interview.md']);
    assert.equal(command.status, 0);
    assert.deepEqual(command.made, [['evals', 'SKILL=grilling', 'CASE=grilling-compliance-invokes']]);
    const uncovered = run(['plugins/rstaff-pm/commands/spec.md']);
    assert.equal(uncovered.status, 0);
    assert.match(uncovered.stdout, /No eval case invokes \/rstaff-pm:spec/);
    assert.deepEqual(uncovered.made, []);
    assert.deepEqual(run(['plugins/rstaff-pm/evals/grilling-trigger/01/case.yaml']).made,
      [['evals', 'SKILL=grilling', 'CASE=grilling-trigger-01']]);
    assert.deepEqual(run(['plugins/rstaff-pm/evals/grilling-trigger/README.md']).made,
      [['evals', 'SKILL=grilling', 'CASE=grilling-trigger-*']]);
    const gone = run(['plugins/rstaff-pm/evals/grilling-compliance/deleted/case.yaml']);
    assert.equal(gone.status, 0);
    assert.match(gone.stdout, /deleted is gone: deletion, skipped/);
    assert.deepEqual(gone.made, []);
    // A whole-skill run already covers that skill's cases.
    assert.deepEqual(run(['plugins/rstaff-pm/skills/grilling/SKILL.md', 'plugins/rstaff-pm/commands/interview.md']).made,
      [['evals', 'SKILL=grilling']]);
    const failed = run(['plugins/rstaff-pm/commands/interview.md'], { STUB_EXIT: '9' });
    assert.equal(failed.status, 9);
    assert.match(failed.stdout, /gate failed for grilling case grilling-compliance-invokes.*STOP/);
    // An unreadable case file stops the gate instead of silently skipping its cases.
    fs.writeFileSync(path.join(root, 'plugins/rstaff-pm/evals/grilling-trigger/01/case.yaml'), '{ not json');
    const broken = run(['plugins/rstaff-pm/commands/interview.md']);
    assert.equal(broken.status, 1);
    assert.match(broken.stdout, /Could not map .*STOP/);
    assert.deepEqual(broken.made, []);
  });
});

test('skill-diff eval gate still runs the cases that call a command the branch renamed', () => {
  sandbox(({ root, env, calls }) => {
    const git = (...args) => {
      const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t', '-c', 'core.hooksPath=/dev/null',
        '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null' } });
      assert.equal(res.status, 0, res.stderr);
    };
    fs.mkdirSync(path.join(root, 'maintainer'));
    fs.copyFileSync(path.join(ROOT, 'maintainer/skill-diff-evals.sh'), path.join(root, 'maintainer/skill-diff-evals.sh'));
    suite(root, 'rstaff-pm', 'grilling');
    const dir = path.join(root, 'plugins/rstaff-pm/evals/grilling-compliance/invokes');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'case.yaml'), JSON.stringify({ execution: { prompt: '/rstaff-pm:interview refine it' } }));
    fs.mkdirSync(path.join(root, 'plugins/rstaff-pm/commands'));
    fs.writeFileSync(path.join(root, 'plugins/rstaff-pm/commands/interview.md'), 'Interview the user.\n'.repeat(20));
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-qm', 'base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('mv', 'plugins/rstaff-pm/commands/interview.md', 'plugins/rstaff-pm/commands/intake.md');
    git('commit', '-qm', 'rename');
    const res = spawnSync('bash', [path.join(root, 'maintainer/skill-diff-evals.sh')], { env, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.deepEqual(calls(), [['evals', 'SKILL=grilling', 'CASE=grilling-compliance-invokes']]);
  });
});
