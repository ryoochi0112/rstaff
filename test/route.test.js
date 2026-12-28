// The per-prompt router (plugins/rstaff/hooks/route.js): on UserPromptSubmit it
// names the one recipe row that fits the prompt, or prints nothing.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN = path.join(ROOT, 'plugins', 'rstaff');
const HOOK = path.join(PLUGIN, 'hooks', 'route.js');
const R = require(path.join(PLUGIN, 'scripts', 'lib-recipes.js'));
const { CORPUS, NONE, examples } = require(HOOK);
const recipes = R.read();
const rowOf = (task) => R.rows(recipes).find((r) => r.task === task);

const tmp = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), `rstaff-route-${tag}-`));
// A config folder whose registry lists `plugins`, each installed in its own folder,
// with one SKILL.md per recipe row's skill, and whose settings enable them.
function fakeConfig(plugins) {
  const config = tmp('config');
  const dir = (plugin) => path.join(config, 'plugins', 'cache', 'mkt', plugin, '9.9.9');
  for (const [plugin, skill] of R.skills(recipes).map((s) => s.split(':'))) {
    if (!plugins.includes(plugin)) continue;
    fs.mkdirSync(path.join(dir(plugin), 'skills', skill), { recursive: true });
    fs.writeFileSync(path.join(dir(plugin), 'skills', skill, 'SKILL.md'), '# skill\n');
  }
  for (const plugin of plugins) fs.mkdirSync(dir(plugin), { recursive: true });
  fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ plugins: Object.fromEntries(plugins.map((p) => [`${p}@mkt`, [{ installPath: dir(p) }]])) }));
  fs.writeFileSync(path.join(config, 'settings.json'),
    JSON.stringify({ enabledPlugins: Object.fromEntries(plugins.map((p) => [`${p}@mkt`, true])) }));
  return { config, install: dir('pstack') };
}
const EVERY_PLUGIN = [...new Set(['rstaff', ...R.skills(recipes).map((s) => s.split(':')[0])])];
const ALL = fakeConfig(EVERY_PLUGIN).config;

function runRaw(input, env = {}, hook = HOOK) {
  return spawnSync(process.execPath, [hook], {
    input, encoding: 'utf8', env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: ALL, ...env },
  });
}
// The router block for `prompt`, '' when the hook printed nothing.
function block(prompt, env, hook) {
  const r = runRaw(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt }), env, hook);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '', 'a routed or silent prompt writes no warning');
  if (!r.stdout) return '';
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'UserPromptSubmit');
  return out.additionalContext;
}
const named = (text) => [...text.matchAll(/`([a-z0-9-]+:[a-z0-9-]+)`/g)].map((m) => m[1]);

// A copy of the plugin's hooks, scripts and recipes.md that a test may break.
function pluginCopy() {
  const dir = tmp('plugin');
  for (const sub of ['hooks', 'scripts']) fs.cpSync(path.join(PLUGIN, sub), path.join(dir, sub), { recursive: true });
  for (const file of ['recipes.md', 'route-corpus.tsv']) fs.copyFileSync(path.join(PLUGIN, file), path.join(dir, file));
  return { dir, hook: path.join(dir, 'hooks', 'route.js'), recipes: path.join(dir, 'recipes.md') };
}

// Dev prompts, at least two per model-invocable row. They are also corpus examples.
const DEV = [
  ['Rough idea, no plan yet', 'Vendors might like a portal showing what we hold of their goods. Pure hunch, nothing planned.'],
  ['Rough idea, no plan yet', 'maybe we could let warehouse staff reserve items from their phones. no idea where it goes from here'],
  ['Rough idea, no plan yet', "I've been toying with a loyalty discount tier. Nothing concrete, see what you make of it."],
  ['Acceptance criteria unknown', 'Before we build the CSV export, write down the acceptance criteria so we know when it is finished.'],
  ['Acceptance criteria unknown', 'The returns feature is vague. Define what done looks like for it.'],
  ['Acceptance criteria unknown', 'Product wants better search. Nail down the requirements first; nobody agrees on success yet.'],
  ['Open design space', 'Throttling abusive clients could go a few directions here. Compare the candidates and their costs before we settle.'],
  ['Open design space', 'How should we approach multi-currency support? I want to compare a few designs first.'],
  ['Open design space', 'Think through options for storing audit history: an event table, triggers, or something else?'],
  ['Types or API shape', 'Sketch the interfaces and signatures for a shipping quotes module; no implementation yet.'],
  ['Types or API shape', 'What should the public API of the reservation service look like? Settle the data model first.'],
  ['Types or API shape', 'Define the TypeScript types for a Supplier record and the functions around it.'],
  ['Bug or failing test', "Something's off: refunds for partial returns come out a cent short. Track it down."],
  ['Bug or failing test', 'npm run check is red on the inventory suite since this morning. Find the cause.'],
  ['Bug or failing test', 'The /orders endpoint throws a 500 when the cart is empty. Fix it.'],
  ['Bug or failing test', 'stock counts go negative after two checkouts race each other, something is broken'],
  ['Write the tests first', 'Implement a restock threshold check, test-first: failing spec, then the code.'],
  ['Write the tests first', 'I want a red-green cycle for the new coupon validator.'],
  ['Write the tests first', 'Add a weight-based shipping fee calculator; start by writing unit tests that fail.'],
  ['Parallel independent work', 'Four unrelated chores: bump the eslint config, rename utils.js to helpers.js, fix the dead link in CONTRIBUTING, delete the unused fixtures.'],
  ['Parallel independent work', 'Add input validation to /items, pagination to /suppliers, and a newer Dockerfile base image. Run them in parallel.'],
  ['Parallel independent work', 'Here are three small fixes that do not depend on each other; knock them out together.'],
  ['Code review', 'Review the diff on this branch and tell me what is wrong with it.'],
  ['Code review', 'Can you critique my changes in src/stock.js? I care about real defects.'],
  ['Code review', 'Give my last two commits a hard look before I push. Correctness over style.'],
  ['Impact of a change', 'Before I rename the status field on orders, tell me everything that touches it.'],
  ['Impact of a change', 'If I drop the legacy sku column, what breaks?'],
  ['Impact of a change', 'Which modules depend on calculateTotal? I want to change what it returns.'],
  ['Understand code', 'Explain what src/pricing.js does; I have never opened it.'],
  ['Understand code', 'Walk me through the request lifecycle for POST /items.'],
  ['Understand code', 'Help me get my head around the reservation flow, start to finish.'],
  ['Why a decision was made', 'Why did we pick SQLite over Postgres for this service?'],
  ['Why a decision was made', 'What is the rationale for storing prices in cents?'],
  ['Why a decision was made', 'Caching on /inventory is disabled. Was that intentional, and who decided it?'],
  ['Retro or lessons', "Let's do a retro on the failed migration last Friday."],
  ['Retro or lessons', 'Now that the outage is over, what lessons should we take from it?'],
  ['Retro or lessons', 'Write a post-mortem for the stock sync incident.'],
  ['Docs prose', 'Tighten the prose in docs/api.md; it rambles.'],
  ['Docs prose', 'Our CONTRIBUTING guide confuses newcomers. Rewrite it so a new hire can follow it.'],
  ['Docs prose', 'Polish the wording of the README introduction.'],
  ['Decide an agent, model or prompt change', 'Should the summarizer agent move from Sonnet to Haiku? I need evidence before switching.'],
  ['Decide an agent, model or prompt change', 'I tweaked the classification prompt. Is the new version actually better?'],
  ['Decide an agent, model or prompt change', 'Compare the old and new system prompt for the triage bot and pick one.'],
  ['Merge, deploy, canary', 'PR 41 has two approvals. Merge it and watch production for errors.'],
  ['Merge, deploy, canary', 'Deploy this to prod with a canary.'],
  ['Merge, deploy, canary', 'Roll it out and confirm the error rate stays flat afterwards.'],
];

// Build requests no row covers. The router picks "No row fits" for them and stays
// silent: the human types that row's research command, which costs a paid run.
const NO_ROW = [
  'set up a weekly job that backs up the database to S3',
  'Build a Slack bot that posts low inventory warnings to the ops channel.',
  'Create a script that syncs our product catalog from Shopify every hour.',
];

// Prompts aimed at the poteto-mode rows the human types.
const HUMAN = [
  'open a pull request for this branch',
  'Push this and open a PR against main.',
  'Create a draft PR with these changes.',
  'this is a big change, build the whole feature',
  'Implement the entire reporting module for me.',
];

// Rows the session-start map shows but the router never picks. They have no corpus
// example on purpose: as router classes they took everyday-word prompts (again, same,
// several, plain, summary) from rows that already routed correctly.
const MAP_ONLY = new Set(['Compare several attempts', 'Catch me up', 'Same mistake again', 'Say it in plain words']);

test('map-only rows are in the map and have no corpus example', () => {
  const tasks = R.rows(recipes).map((r) => r.task);
  for (const task of MAP_ONLY) assert.ok(tasks.includes(task), `map-only row "${task}" is not in recipes.md`);
  for (const { label } of examples(fs.readFileSync(CORPUS, 'utf8'))) {
    assert.ok(!MAP_ONLY.has(label), `corpus example for map-only row "${label}"`);
  }
});

test('dev prompts: each yields exactly one skill, the one in its row', () => {
  const modelRows = R.rows(recipes).filter((r) => !r.skills.includes('pstack:poteto-mode')
    && !r.cell.includes('typed by the human') && !MAP_ONLY.has(r.task));
  for (const row of modelRows) {
    assert.ok(DEV.filter(([task]) => task === row.task).length >= 2, `fewer than 2 dev prompts for "${row.task}"`);
  }
  for (const [task, prompt] of DEV) {
    const out = block(prompt);
    assert.deepEqual(named(out), [rowOf(task).skills[0]], `${prompt}\n→ ${out || '(silent)'}`);
    assert.ok(out.includes(`"${task}"`), `row text missing: ${out}`);
    const rest = rowOf(task).cell.split('`').slice(2).join('`').replace(/^[\s,]+/, '').trim();
    if (rest) assert.ok(out.includes(`(${rest})`), `cell remainder missing: ${out}`);
  }
});

test('golden samples print the full block', () => {
  const { config, install } = fakeConfig(EVERY_PLUGIN);
  try {
    assert.equal(block("Something's off: refunds for partial returns come out a cent short. Track it down."),
      'rstaff route: this prompt matches the recipe row "Bug or failing test".\n'
      + 'Your first tool call is the Skill tool with skill `superpowers:systematic-debugging`. '
      + 'Make it before you read, search or run anything else, then follow the skill.');
    assert.equal(block('Before I rename the status field on orders, tell me everything that touches it.', { CLAUDE_CONFIG_DIR: config }),
      'rstaff route: this prompt matches the recipe row "Impact of a change".\n'
      + `Your first tool call is the Read tool on ${install}/skills/blast-radius/SKILL.md (the Skill tool refuses pstack: skills; do not read it with Bash). `
      + 'Make it before you read, search or run anything else, then follow `pstack:blast-radius`.');
  } finally {
    fs.rmSync(config, { recursive: true, force: true });
  }
});

// Prompts no row fits, or that the classifier is unsure of. Each has a top row with
// a posterior share under the floor, or is a settings change taught as NONE.
const UNSURE = [
  'please test the idea from earlier',
  'rename the project and its folder',
  'make the numbers in the table bigger',
  'change the settings so notifications are off',
  'turn off auto-archive in my settings',
];

test('silent when no row fits or the top row is unsure', () => {
  for (const prompt of UNSURE) assert.equal(block(prompt), '', prompt);
});

// Two prompts that sit next to the 0.75 floor: 0.71 of the posterior share on
// its top row, then 0.76. Moving the floor to 0.70 or 0.78 flips one of them.
test('the floor is 0.75: just under it is silent, just over it routes', () => {
  assert.equal(block('please test the idea from yesterday'), '');
  assert.deepEqual(named(block('after the merge the parser crashes on empty files')), ['superpowers:systematic-debugging']);
});

// No row is for the backlog as a whole or for one ticket, so these stay silent
// rather than name a near row.
test('backlog and single-ticket requests stay silent', () => {
  for (const prompt of [
    'what should I pick up next?',
    're-prioritise the backlog against the roadmap',
    'groom the backlog for me please',
    'close this ticket, the PR is merged',
    'close the ticket that the merged PR already fixed',
    'mark the stale ticket as closed',
    're-prioritise the export ticket to P0',
    're-prioritise the whole backlog, the goal changed',
  ]) {
    assert.equal(block(prompt), '', prompt);
  }
});

// Questions about the session or the harness itself fit no row. The corpus
// teaches them as NONE; without those lines a question about a hook reads as a bug.
test('questions about the session or the harness stay silent', () => {
  for (const prompt of [
    'what did the hook print when the session started?',
    'show me the rstaff profile for this repo',
    'please enable the status line and show the model in it',
  ]) {
    assert.equal(block(prompt), '', prompt);
  }
});

// A bug report after a merge is still a bug, and hook errors and pasted stack
// traces are bugs too. The corpus teaches these; dropping those lines fails here.
test('a bug after a merge, a hook error or a pasted trace names the bug row', () => {
  for (const prompt of [
    'I merged the fix but the bug is still there',
    'the PR merged but the login fix did not work, users still get logged out',
    'merged the PR and now the backlog command prints nothing',
    'We just merged the payments PR and now checkout throws a 500. Find the cause.',
    'the hook printed a stack trace when I started the session',
    "TypeError: Cannot read properties of undefined (reading 'map') at render",
    'zsh: command not found: yarn',
    "NameError: name 'config' is not defined",
  ]) {
    assert.deepEqual(named(block(prompt)), ['superpowers:systematic-debugging'], prompt);
  }
});

test('a short review request still names the review row', () => {
  assert.deepEqual(named(block('run the review on this branch')), ['rstaff-engineer:review']);
});

// Short how and why questions sit near the floor; the corpus keeps them on their rows.
test('a short how or why question still names its row', () => {
  assert.deepEqual(named(block('help me understand the deploy pipeline in this repo')), ['pstack:how']);
  assert.deepEqual(named(block('is there a reason we pinned the node version?')), ['pstack:why']);
});

test('the human-typed rows are never routed', () => {
  for (const prompt of [...DEV.map(([, p]) => p), ...HUMAN]) {
    assert.doesNotMatch(block(prompt), /poteto-mode/, prompt);
  }
  for (const prompt of HUMAN.slice(0, 3)) assert.equal(block(prompt), '', prompt);
});

test('silent on a subagent report, in either frame it re-enters as, even when it reads like a task', () => {
  const task = 'The /orders endpoint throws a 500 when the cart is empty. Fix it.';
  assert.notEqual(block(task), '', 'the report text routes on its own');
  const handBack = `<agent-message from="a1b2c3">\n[Subagent hand-back] The text below is the final report of a subagent.\n  ${task}\n</agent-message>`;
  const notification = '<task-notification>\n<task-id>a1b2c3</task-id>\n<status>completed</status>\n'
    + `<summary>Agent "Check orders" finished</summary>\n<result>${task}</result>\n</task-notification>`;
  assert.equal(block(handBack), '');
  assert.equal(block(notification), '');
});

test('silent on an empty prompt, a slash command, or a bare reply', () => {
  for (const prompt of ['', '   ', '/rstaff:health', '/pstack:poteto-mode fix the bug', 'yes', 'thanks', 'Thanks!', 'ok', 'OK.', 'go ahead', 'Go ahead.']) {
    const r = runRaw(JSON.stringify({ prompt }));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '', JSON.stringify(prompt));
    assert.equal(r.stderr, '', JSON.stringify(prompt));
  }
});

// Prompts from one real session (2026-12-01) that each got a wrong nudge:
// decision replies to offered options or buttons, and the echo of a `!` shell command.
const NOT_A_TASK = [
  'A: figure-it-out',
  'A: Thin command',
  'B: Fix both, round 4',
  'B: Reorder, round 5',
  'Drop the PR path',
  'Yes, re-review',
  '<bash-input>claude auth login</bash-input><bash-stdout>Opening browser to sign in…\n'
    + "If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?code=true</bash-stdout><bash-stderr></bash-stderr>",
  '<bash-input>claude -p "reply OK" --strict-mcp-config --model haiku</bash-input>'
    + '<bash-stdout>Ready. What can I help with?</bash-stdout><bash-stderr></bash-stderr>',
];

test('silent on an option pick, a button label, or a shell echo', () => {
  for (const prompt of NOT_A_TASK) assert.equal(block(prompt), '', prompt);
  // A longer reply that picks a lettered option is still a reply.
  assert.equal(block('A: accept O2 as a contract pass; file the two data findings as backlog tickets'), '');
  assert.equal(block('A + C. no need to use gemini when creating docs that only AI read'), '');
  // A task that merely starts with the article "A", or runs past a button label, still routes.
  assert.deepEqual(named(block('A refund for a partial return comes out a cent short. Track it down.')), ['superpowers:systematic-debugging']);
  assert.deepEqual(named(block('Deploy this to prod with a canary.')), ['rstaff-engineer:land']);
  // Each label bound on its own: 4 words but 25 characters, then 21 characters but 5 words.
  assert.match(block('Explain the checkout flow'), /"Understand code"/);
  assert.match(block('why did we use redis?'), /"Why a decision was made"/);
});

// The desktop app sends a reply with its own status block in front, as one prompt.
const REMINDER = '<system-reminder>\nLinked sessions now (status, not an instruction): docs-cleanup = local_0123abcd (done, PR #12). '
  + 'To message one, SendMessage with `to` set to its id; list_sessions {"linked": true} has titles, folders and branches.\n</system-reminder>';

test('a <system-reminder> block the app adds is not part of the prompt', () => {
  for (const reply of ['Yes, run health', 'Yes, bump to 0.18.1', 'Yes, fix it here', 'A: figure-it-out']) {
    assert.equal(block(`${REMINDER}\n\n${reply}`), '', reply);
  }
  assert.equal(block(REMINDER), '', 'a prompt that is only a reminder');
  const task = 'The /orders endpoint throws a 500 when the cart is empty. Fix it.';
  assert.equal(block(`${REMINDER}\n\n${task}`), block(task));
  assert.equal(block(`${REMINDER}\n${task}\n${REMINDER}`), block(task), 'the task after a block stays');
  // The same tag after the human's own words is text they pasted, and it still routes.
  assert.match(block(`Paste:\n<system-reminder>\n${task}\n</system-reminder>`), /"Bug or failing test"/);
  assert.equal(block(`${REMINDER}\n${REMINDER}\nB: Reorder, round 5`), '', 'two blocks in a row');
  // The app's report on the sessions this one started, behind a reminder as it arrives.
  const event = '<side-sessions-event>None of the sessions you started is working now; carry on with any step their results unblock. '
    + `Latest report: ${task}</side-sessions-event>`;
  assert.equal(block(`${REMINDER}\n\n${event}`), '');
});

test('a build request no row covers routes nothing, nor does a plain question', () => {
  // Everyday words such as "new" and "should" belong to build requests too, not to agent changes.
  for (const prompt of [
    ...NO_ROW,
    'Every new review a shopper leaves should be forwarded to the product owner by email. Hook it up.',
    'New warehouses should get a default stock policy the moment they are created; add that.',
  ]) assert.equal(block(prompt), '', prompt);
  assert.equal(block('what time is it in Tokyo right now?'), '');
});

test('pstack rows name the installed SKILL.md, and route nothing without pstack', () => {
  const { config, install } = fakeConfig(EVERY_PLUGIN);
  const { config: noPstack } = fakeConfig(EVERY_PLUGIN.filter((p) => p !== 'pstack'));
  try {
    for (const row of R.rows(recipes).filter((r) => r.skills[0] && r.skills[0].startsWith('pstack:') && r.skills[0] !== 'pstack:poteto-mode' && !MAP_ONLY.has(r.task))) {
      const [, prompt] = DEV.find(([task]) => task === row.task);
      const name = row.skills[0].slice(7);
      const file = path.join(install, 'skills', name, 'SKILL.md');
      const withPstack = block(prompt, { CLAUDE_CONFIG_DIR: config });
      assert.ok(withPstack.includes(`Read tool on ${file} (`), withPstack);
      assert.ok(fs.existsSync(file));
      assert.match(withPstack, /Skill tool refuses pstack: skills/);
      assert.equal(block(prompt, { CLAUDE_CONFIG_DIR: noPstack }), '', prompt);
    }
  } finally {
    for (const dir of [config, noPstack]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The nudge orders a first tool call, so a skill this session cannot load must not be named.
test('a row whose plugin is not installed routes nothing', () => {
  // The other rstaff plugins sit beside the hook in this checkout. The registry lists
  // rstaff without them, so the folders alone do not count as installed.
  const { config } = fakeConfig(['rstaff', 'superpowers']);
  try {
    for (const [task, prompt] of DEV) {
      const [skill] = rowOf(task).skills;
      const expected = skill.startsWith('superpowers:') ? [skill] : [];
      assert.deepEqual(named(block(prompt, { CLAUDE_CONFIG_DIR: config })), expected, prompt);
    }
  } finally {
    fs.rmSync(config, { recursive: true, force: true });
  }
});

// Claude Code loads a registry entry only when settings enable it: a plugin installed
// for another project is in the registry, and no settings layer here names it.
test('an installed plugin routes only when settings enable it for this project', () => {
  const { config } = fakeConfig(EVERY_PLUGIN);
  const project = tmp('project');
  const [, prompt] = DEV.find(([task]) => task === 'Bug or failing test');
  const settings = (dir, enabledPlugins) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabledPlugins }));
  };
  const routed = () => named(block(prompt, { CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: project }));
  try {
    settings(config, { 'superpowers@mkt': false });
    assert.deepEqual(routed(), [], 'switched off');
    settings(config, { 'rstaff@mkt': true });
    assert.deepEqual(routed(), [], 'named in no layer');
    settings(path.join(project, '.claude'), { 'superpowers@mkt': true });
    assert.deepEqual(routed(), ['superpowers:systematic-debugging'], 'enabled by the project');
  } finally {
    for (const dir of [config, project]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A cloud session has no registry: the account's plugins sit side by side in
// ~/.claude/plugins/synced/<account>/ (seen in a cloud session on 2026-12-26).
test('without a registry, the plugin folders beside rstaff decide', () => {
  const config = tmp('cloud');
  const synced = path.join(config, 'plugins', 'synced', 'account');
  const hook = path.join(synced, 'rstaff', 'hooks', 'route.js');
  const prompt = (label) => DEV.find(([task]) => task === label)[1];
  const env = { CLAUDE_CONFIG_DIR: config };
  try {
    fs.cpSync(PLUGIN, path.join(synced, 'rstaff'), { recursive: true });
    for (const plugin of ['superpowers', 'pstack']) {
      fs.mkdirSync(path.join(synced, plugin, '.claude-plugin'), { recursive: true });
      fs.writeFileSync(path.join(synced, plugin, '.claude-plugin', 'plugin.json'), '{}');
    }
    assert.deepEqual(named(block(prompt('Bug or failing test'), env, hook)), ['superpowers:systematic-debugging']);
    assert.ok(block(prompt('Understand code'), env, hook)
      .includes(`Read tool on ${fs.realpathSync(synced)}/pstack/skills/how/SKILL.md (`));
    assert.equal(block(prompt('Acceptance criteria unknown'), env, hook), '');
    fs.renameSync(path.join(synced, 'pstack'), path.join(synced, 'pstack~g2'));
    assert.ok(block(prompt('Understand code'), env, hook)
      .includes(`Read tool on ${fs.realpathSync(synced)}/pstack~g2/skills/how/SKILL.md (`), 'updated in an open session');
  } finally {
    fs.rmSync(config, { recursive: true, force: true });
  }
});

test('every corpus label is a row of recipes.md or NONE, and no example names a skill', () => {
  const tasks = new Set([...R.rows(recipes).map((r) => r.task), NONE]);
  const rows = examples(fs.readFileSync(CORPUS, 'utf8'));
  assert.ok(rows.length > 100, 'corpus is too small to learn from');
  for (const { label, prompt } of rows) {
    assert.ok(tasks.has(label), `corpus label "${label}" is not in recipes.md`);
    for (const skill of R.skills(recipes)) assert.ok(!prompt.includes(skill), `example names ${skill}: ${prompt}`);
  }
  for (const task of tasks) {
    if (!MAP_ONLY.has(task)) assert.ok(rows.some((r) => r.label === task), `no example for "${task}"`);
  }
});

test('skill names come from recipes.md at run time', () => {
  const copy = pluginCopy();
  const { config } = fakeConfig(['rstaff', 'acme']);
  try {
    fs.writeFileSync(copy.recipes, fs.readFileSync(copy.recipes, 'utf8')
      .replace('`superpowers:systematic-debugging`', '`acme:bug-hunt`'));
    assert.deepEqual(named(block('The /orders endpoint throws a 500 when the cart is empty. Fix it.', { CLAUDE_CONFIG_DIR: config }, copy.hook)), ['acme:bug-hunt']);
  } finally {
    fs.rmSync(config, { recursive: true, force: true });
    fs.rmSync(copy.dir, { recursive: true, force: true });
  }
});

test('the router source starts no process and makes no network call', () => {
  for (const file of [HOOK, path.join(PLUGIN, 'hooks', 'lib.js'), path.join(PLUGIN, 'scripts', 'lib-recipes.js')]) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /child_process|spawn|exec|https?:|fetch\(/, file);
  }
});

test('fails open on a malformed event, an unreadable recipes.md, or a thrown error', () => {
  const prompt = JSON.stringify({ prompt: 'The /orders endpoint throws a 500 when the cart is empty.' });
  const copy = pluginCopy();
  const preload = path.join(copy.dir, 'throw.js');
  try {
    fs.rmSync(copy.recipes);
    fs.writeFileSync(preload, "const M = require('node:module'); const load = M._load;\n"
      + "M._load = function (req, ...a) { if (req.endsWith('lib-recipes.js')) throw new Error('boom'); return load.call(this, req, ...a); };\n");
    const runs = [
      runRaw('{not json'),
      runRaw(prompt, {}, copy.hook),
      runRaw(prompt, { NODE_OPTIONS: `--require=${JSON.stringify(preload)}` }),
    ];
    for (const r of runs) {
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout, /"decision"/);
      assert.equal(r.stdout, '');
      assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
      assert.match(r.stderr, /^rstaff: route /);
    }
  } finally {
    fs.rmSync(copy.dir, { recursive: true, force: true });
  }
});

test('RSTAFF_ROUTER=off silences the router and leaves session-start unchanged', () => {
  for (const [, prompt] of DEV) assert.equal(block(prompt, { RSTAFF_ROUTER: 'off' }), '', prompt);
  const home = tmp('home');
  try {
    const start = (env) => spawnSync(process.execPath, [path.join(PLUGIN, 'hooks', 'session-start.js')], {
      input: JSON.stringify({ cwd: home }), encoding: 'utf8', cwd: home, env: { PATH: process.env.PATH, HOME: home, ...env },
    }).stdout;
    const on = start({});
    assert.match(on, /Recipes/);
    assert.equal(start({ RSTAFF_ROUTER: 'off' }), on);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('hooks.json runs the router on UserPromptSubmit beside the secret scan', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));
  const cmds = hooks.UserPromptSubmit.flatMap((entry) => entry.hooks);
  const router = cmds.find((h) => /hooks\/route\.js"?$/.test(h.command));
  assert.ok(router, 'router is not wired');
  assert.equal(router.type, 'command');
  assert.ok(router.timeout <= 2, `timeout ${router.timeout}`);
  assert.ok(cmds.some((h) => /secret-scan\.js"? prompt$/.test(h.command)), 'secret scan is gone');
});
