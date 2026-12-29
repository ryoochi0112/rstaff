# Architecture

rstaff is a **virtual engineering team**, shipped as one repo with two parts:

1. **Plugins** (`plugins/`) — the portable team you install into product repos:
   role commands, on-demand subagents, methodology skills, and the always-on
   memory + security hooks. This is company-agnostic and shareable.
2. **Control repo** — the folder `RSTAFF_HOME` names, marked by `rstaff.json`. Holds the operator
   state the hooks and commands read via `$RSTAFF_HOME`: product profiles and gitignored
   working state. None of it is company-specific.

> Company/product **strategy** used to live here too. It was split into a separate
> private strategy repo on 2026-07-03 so rstaff could be a focused, shareable
> engineering team. rstaff no longer reads or writes any strategy state. *(This is
> the canonical statement of the split; other docs point here.)*

> **Design rationale** — the loop-engineering research this design draws on is
> archived at `docs/research/arch-research-260626.md`.

```
rstaff/
  .claude-plugin/marketplace.json      # marketplace manifest → plugin sources ./plugins/<layer>
  CLAUDE.md  AGENTS.md                  # owned host + external-agent routing
  plugins/<layer>/                     # one dir per layer: rstaff (core), rstaff-pm, rstaff-ds, rstaff-engineer, rstaff-ai, rstaff-delegation, rstaff-backlog, rstaff-usage
    .claude-plugin/plugin.json         # plugin manifest (name = the layer)
    hooks/hooks.json + *.js            # ALWAYS-ON foundation (memory + security)
    scripts/                           # collectors (health, cockpit, usage) +
                                        #   delegate.js (delegation + usage capture)
    rules/                             # always-follow conventions
    commands/                          # role commands (/spec /qa … /land)
    agents/                            # on-demand subagents (eval-runner, critic, …)
    skills/                            # rstaff-SPECIFIC methodology skills (grilling,
                                        #   experiment set); generic disciplines are
                                        #   delegated to the superpowers peer plugin
                                        #   (rules/superpowers-precedence.md); engineering
                                        #   tasks to pstack (rules/pstack-precedence.md)
    templates/                         # Makefile.sample (the verify contract)
  plugins/<owner>/evals/<name>-{trigger,compliance}/<case>/case.yaml # skill behavior eval suites (8-skill roster)
  profiles/<repo>.md                   # product profiles (verify/run/QA per repo) — tracked
  var/store/                           # the live store, never committed; ignored, but a
                                        #   commit old enough does not ignore var/
    backlog/<repo>.md                  # per-repo ticket store
    roadmaps/<repo>.md                 # per-repo roadmap (goal, steps, scores, pri rule)
    notes/<repo>.md                    # per-repo experiment notes (/rstaff:note)
    .migrated                          # migrate-store marker (source commit + time); on the
                                        #   first run, written just after <git dir>/rstaff-store-migrated
  backlog/<repo>.md                    # frozen legacy copy, still tracked; nothing reads it
                                        #   (lib-backlog.js migrate-store copied it into var/store/)
  var/                                 # gitignored: sessions/, specs/, audit/,
                                        #   experiments/<repo>/<slug>.md (experiment
                                        #   records), research/<repo>/ (/research
                                        #   reports), review-rounds/, codex-home/
                                        #   (delegate's own CODEX_HOME), usage.jsonl, cache
  specs/                               # rstaff's OWN specs — tracked
                                        #   (product-repo specs go to var/specs/)
  Makefile  install/  docs/  test/  THIRD_PARTY.md
```
Review rounds in `var/review-rounds/` stamp the reviewed tree; `/land` checks that it is current.
The backlog parser and validator, `plugins/rstaff/scripts/lib-backlog.js`, live in
core so every plugin uses the same implementation.
The notebook gate, `plugins/rstaff/scripts/nbgate.js`, also lives in core: the
`rstaff:nbgate` verify alias runs it, and `rstaff-ds` (analysis review) relies on it as the done signal.
With no control repo, the `data-science` skill runs the script directly.

## The memory spine
Always-on hooks (`plugins/rstaff/hooks/`, `plugins/rstaff-usage/hooks/`, `plugins/rstaff-backlog/hooks/`, `plugins/rstaff-engineer/hooks/`), clean-room adaptations of ECC's patterns:

- **SessionStart → `session-start.js`** injects the repo's **product profile**
  (verify/run/QA commands) as additional context (profile injection only; there are no checkpoints). It also runs a non-blocking
  **credential preflight**: warns when a dev token in the profile's `## credentials`
  section (metadata only — persona / refresh / optional `expires:`, never the value)
  is past/near expiry. No company strategy.
- **SessionStart and a prompt saying "merged" → `steward.js`** (rstaff-backlog) runs
  `scripts/lib-steward-pass.js` in a managed repo: PRs merged into the repo's default
  branch since the last pass whose body has a `Closes <ID>` line close that ticket
  (a stacked PR merged into its parent's branch does not; PR URL as receipt; a repo's first
  pass looks back 7 days), and `lib-roadmap apply` re-sets pri. Nothing is committed:
  each edit is checked against the hash of the text it was planned on (a file another
  session wrote meanwhile is skipped and named) and journaled in
  `var/steward/journal.jsonl`; the summary names the journal id that
  `lib-journal.js undo <id>` reverts. Under another pass's lock (`var/steward/lock`) it
  only reads. The user sees ≤3 lines as `systemMessage`: what
  changed, then the current roadmap step's next ready tickets with their staffed skill.
  `gh` gets 4 s; no model calls; judgment work stays in the backlog-steward skill.
- The frozen review contract has reviewers read the profile's `## configuration facts` section for repo-specific reachability after SessionStart injects the profile.
- **PreToolUse(Bash) → `guard-bash.js`** denies `--no-verify`/hook-bypass as a policy guard (not a security boundary; see `SECURITY.md`); *asks*
  before clearly destructive commands.
- **PreToolUse(Bash) → `store-snapshot.js`** copies a changed `var/store/` into `<git dir>/rstaff-store-snapshots/`
  (newest 30 generations kept) before each Bash call, so a lost store can be copied back; it decides nothing and fails open.
- **PreToolUse(Skill) → `guard-skill.js`** denies oversized skill bodies in the
  coordinator, once per (session, skill) — enforcing since 2026-08-22, when a
  live coordinator probe confirmed no `agent_id`. It can only see model invocations of
  the `Skill` tool: it cannot see `/skill-name` typed by a human, and it silently
  does not fire when the main thread was started with `claude --agent <name>`.
- **UserPromptSubmit + PreToolUse(Skill, Write|Edit|MultiEdit|NotebookEdit|Bash) → `guard-research.js`**
  (rstaff-engineer) keeps a `/rstaff-engineer:research` run inside its run directory. A `/research`
  prompt or the research Skill writes a per-session marker in the OS tmp dir. From then until the
  session ends, write tools outside `$CTRL/var/research/<repo>/` are denied (a path with `..` is
  denied as given; symlinks on its existing part are resolved), and Bash runs only the exact commands
  of `/research` step 2. Nothing disarms it. The marker is keyed by `session_id`, which every event
  of the session carries, so it covers the coordinator and every subagent, nested or resumed.
  Arming again in the same session moves the guard to the newest run's directory.
- **PreToolUse(Write|Edit|MultiEdit|Bash) + UserPromptSubmit → `secret-scan.js`** blocks known
  secret formats from being written, run, or sent.
- **UserPromptSubmit → `route.js`** names the one recipe row that fits the prompt
  (word weights learned from `route-corpus.tsv`; no model call; silent when nothing fits
  or the row's plugin is not installed, never blocks). `RSTAFF_ROUTER=off` turns it off.

### Two delivery paths (and why it matters which one a guard is on)
Guards reach a machine two ways, with **opposite freshness semantics**. The
directory a module lives in decides which, and `/rstaff:health` reports both separately —
"the plugin is current" says nothing about the second path, or vice versa.

| | plugin-delivered | worktree-delivered |
|---|---|---|
| lives in | `plugins/*/hooks/*.js` | `plugins/*/scripts/*.js` |
| invoked by | `hooks.json`, via `${CLAUDE_PLUGIN_ROOT}` | a `.git/hooks/*` shim, via `git rev-parse --show-toplevel` |
| actually runs from | `~/.claude/plugins/cache/rstaff/rstaff/<version>/` | the **working tree** |
| an edit goes live | only after a **version bump + re-install** | **immediately** |
| coverage | every session, every repo | only repos where the installer ran |

The cache is keyed by **version**, so a same-version edit is never picked up —
`claude plugin update` will answer *"already at the latest version"* while the
hooks you wrote sit unused. `session-start.js` therefore announces install drift
every session (`maintainer/lib-install.js`), and `/rstaff:health` reports it as
`installed copy current`.

**When a policy blocks plugin hooks.** A managed `allowManagedHooksOnly` stops every
plugin hook, so no rstaff guard runs. Some organizations' managed hooks run the hooks in
`settings.json`. There, one entry per event calls `plugins/rstaff/scripts/hook-bridge.js`,
which runs what the installed rstaff plugins' `hooks.json` files declare for that event. The entry
finds the installed copy through the plugin registry (it needs `jq`) and lists no tools, so a version bump needs no edit
unless it adds a new event, which health then reports.
`/rstaff:health` reports the policy as `hook policy`; `hook-bridge.js check` prints the block
to add. The human adds it; nothing in rstaff writes hooks into settings. An event the
managed hook does not forward stays off.

Two traps this creates, both now mechanically closed:
- **`.git/hooks` is untracked**, so a fresh clone has *no* worktree-delivered
  guard at all. That is how the L16 customer-name leak reached `main` twice.
  `/rstaff:health` reports a missing shim as **FAIL**, and a foreign `pre-push` as WARN.
- **A worktree-delivered module is still copied into the plugin cache**, where
  nothing invokes it and where it silently diverges once the working tree moves.
  That stale copy greps as the real guard, so `lib-pii-guard.js` **refuses to run**
  from a `.claude/plugins/cache/` path, non-zero, preserving fail-closed.

Pinned by `test/hook-delivery.test.js`: every module in `plugins/*/hooks/` must be
wired in `hooks.json`, `hooks.json` commands must never anchor on the working tree,
and the `pre-push` shim must never reach into the cache.

**Control-repo resolution** (`lib.js → resolveHome`): `$RSTAFF_HOME` → walk up
from cwd for an `rstaff.json` → `~/.rstaff`. So when the plugin runs inside a
product repo, set `RSTAFF_HOME` to your control repo and the team reads its
profiles from here. If no control repo is found, hooks warn loudly
(silent memory loss was v1's failure mode) unless `RSTAFF_QUIET=1`.

**Source and control repo can be two folders.** This repo carries no `rstaff.json`,
so a clone of it holds only code, and your profiles, backlog and `var/` live in the
folder `RSTAFF_HOME` names. `install/install-apply.sh --install` keeps an
`RSTAFF_HOME` that already points at a control repo. The stale-install check at session
start and in `/rstaff:health` finds the source through the registered `rstaff`
marketplace when that is a local folder (`scripts/source-root.js`).

**Cloud sessions.** Plugins synced from a claude.ai account sit in
`~/.claude/plugins/synced/<account>/`, with no marketplace and no install registry.
There `/rstaff:health` asks for neither, reads the session-start marker from
`~/.rstaff/var/sessions/`, and names fixes for the cloud environment's settings
instead of a shell profile (`scripts/cloud.js`). A control repo is optional there:
without one, memory is off and neither the startup notice nor health asks for a fix.

A cloud session starts in the folder above its clones, so there session start gives
each clone a profile section, not the start folder. The first source that has one wins:
1. `profiles/<repo>.md` in the control repo, when `RSTAFF_HOME` names one.
2. `.rstaff/profile.md` committed in the repo itself, in the format of
   `plugins/rstaff/templates/profile.sample.md`. Whoever can read the repo can read it,
   so keep private facts and the `## credentials` section in the control repo.
3. The verify command alone, found as `/rstaff:setup` finds it: a `verify` target in the
   Makefile, a `verify` script in `package.json`, or notebooks.

The second is content from the repo, not from the operator. It is quoted line by line and
labelled so, a symlink is not followed, and its configuration facts do not make a review
finding non-blocking. A local session reads only the first. Memory and backlog still need
a control repo and do not outlast a cloud session (`scripts/repo-profile.js`).

## Backlog: the layer above a feature
`var/store/backlog/<repo>.md` is the ticket store, a gitignored local file. Tickets sit **above** a feature:
`/interview` can file several falsifiable tickets with different routes, and a
selected ticket can later become a feature through `/spec`. The feature's spec
remains below that layer in `var/specs/<repo>/<slug>.md`.

`var/store/roadmaps/<repo>.md` orders that backlog. The `backlog-steward` skill (rstaff-backlog)
asks the repo goal once, scores each ticket (feature or engineering, impact, effort,
unblocks), places the tickets in steps with ready tickets in the current one, and sets each pri from the file's pri rule through
`scripts/lib-roadmap.js`, which calls lib-backlog's `set`. The current step is the
first step with a ticket that is not done or wontfix. `/rstaff-backlog:cockpit`
ranks a repo with a roadmap by that order, current step first, unless `check`
finds a problem in it.

The same skill prunes the backlogs through `scripts/lib-prune.js`. Every close needs
one of four receipts: the URL of a PR merged into the repo's default branch (a stacked
PR merged into its parent's branch is refused), `repo retired <date>`, `duplicate of <ID>`, or
`no roadmap step since <date>`. The helper refuses any other resolution and closes
through lib-backlog's `close`. Stale means open or blocked, in no roadmap step, and
untouched by a person for the roadmap's `stale-after` days: the ticket's
`- touched:` date (written by `lib-backlog close|set` and by an undo, never by a
steward write), else its `filed` date, but never before the roadmap's `- since:`
date, which `lib-roadmap write` stamps on the first write and keeps after, nor before
the day the ticket last left a roadmap step: `write` records that day for each live
ticket the draft drops in a `- off-roadmap: <ID> <date>, ...` header. A `- repo-status: <active|parked|retired>, <date>`
header stores the one-time answer for an idle repo. Every steward edit is journaled
under one id per run; `lib-journal.js undo <id>` restores each ticket or roadmap
that still holds what the steward wrote.

## The `make verify` contract
Every target repo defines a single `make verify` that runs typecheck + lint +
tests + "no stray diff". It is the **only** signal that a code change is done.
The engineering task (under pstack) implements against it; `/rstaff-engineer:review`
runs it and a fresh-context `pstack:interrogate` review that tries to break the change; a pstack run opens no PR while it fails. No hook enforces it at
stop time. The product profile names the verify command; `make verify` is the
default. A starter `Makefile` is at `plugins/rstaff/templates/Makefile.sample`.
A repo without `make` declares its verify command in its product profile.

### Structural skill lint

`test/maintainer/skill-conventions.test.js` pins `maintainer/lib-skill-lint.js`:
F1–F5 cover frontmatter/file structure, S1–S2 cover skill layout and the pinned
roster, and R1–R5 cover cross-references (peer tokens in skills/commands/agents/rules/templates plus command/skill references and concrete plugin paths in descriptions/bodies). When lint goes red, fix the artifact or consciously
edit the pinned allowlist in `lib-skill-lint.js` — never loosen a check or
regex to make a violation disappear.

The control repo's skill-eval layer stores `plugins/<owner>/evals/<name>-{trigger,compliance}/<case>/case.yaml`
for the 8-skill roster. `claude plugin eval plugins/<owner>` grades the repo plugin tree by
default, but it cannot load plugin dependencies, so it disables every sub-plugin. `make evals`
therefore runs the full sweep on a dependency-free copy of each plugin under `var/evals/tmp/`
and removes the copy afterwards. Results land in `var/evals/<plugin>/<ts>/`. The knobs are
`SKILL=<name>` (scopes one skill), `CASE=<glob>` (replaces the default case glob; needs
`SKILL`), `RUNS=<n>` (runs per case), `KEEP_TEMP=<any non-empty value>` (keeps the copy,
even for `0`), and `COMPETITORS=off`. Trigger cases run in their own pass, beside the competitor
set a real install has: every plugin in the marketplace (from this tree) plus every peer any
manifest lists in `dependencies` (from the Claude plugin cache), minus the plugin under test.
The runner copies each competitor into the plugin copy and lists it in the case's `plugins`;
a peer missing from the cache fails the run before any agent starts. Each Skill grader's
explanation ends with the run's first Skill call, so a lost trigger names the winner.
Compliance cases run in a second pass with the plugin under test only. Before a PR opens, `make evals-changed` runs the suites of the skills the branch touches, plus each eval case the branch touches or whose prompt invokes a touched command. Native
migration is tracked in the backlog.

## Evaluating agent output (`/eval`)
`make verify` gates *code*; **`/eval`** gates a product's **agent output**. It runs that
repo's own eval harness (via its profile) and scores the results in a fresh `eval-runner`
subagent — deterministic checks + a grounded LLM judge, per-dimension `minScore`. Same
writer ≠ judge discipline as the `pstack:interrogate` review, applied to the behaviour artifact instead of the
diff; rstaff stays thin (no eval engine here — it drives the product repo's harness).
Discipline: `plugins/rstaff-ai/rules/evaluation.md`.

**`/experiment`** is the causal-comparison gate above `/eval`: a repo-agnostic
controlled-experiment orchestrator (`experiment-analyst` subagent) that pre-registers a
hypothesis, certifies the harness, and runs a two-lane baseline-vs-change comparison to a
fresh-context ACCEPT|REJECT|INCONCLUSIVE|INVALID-HARNESS decision; agent behaviour
(`behaviour-classifier` subagent) is one adapter, not the engine. Discipline:
`plugins/rstaff-ai/rules/experiment.md`.

## The eng cockpit (state from ground truth)
Deterministic Node collectors under `plugins/*/scripts/` (zero-dep, `require`
`hooks/lib.js`) recompute a dashboard rather than trusting hand-edited state:
- **`lib-state.js`** — parses the control repo's engineering state: managed repos
  (from `profiles/*.md`) and any legacy run-status files under `var/dispatch/*`.
- **`cockpit.js`** — `/cockpit`'s read-only dashboard: a ranked "What to work on
  next" queue from `var/store/backlog/*.md`, captured
  Claude/delegated token use, managed repos with open PRs + last CI + last commit
  (`gh`, degrades gracefully), and the existing attention heuristic.
  `--write` caches `var/cockpit-latest.md`.
- **`usage.js`** — `/usage`'s deterministic token rollup from
  `var/usage.jsonl`, grouped by adapter, model, and role. It deduplicates stable
  session IDs, rotates the active log at 10 MiB, and caches unchanged summaries.
- **`route.js`** — the delegation layer's model/tier tables (`delegate.js` and
  `/rstaff:health` read them).
- **`health.js`** — `/rstaff:health` wiring self-diagnosis (plugin registered/enabled,
  `RSTAFF_HOME` valid, hooks actually fired via the liveness marker, profiles, gh).

## Engineering: the pstack peer plugin
rstaff ships no engineering loop. A human starts a non-trivial task with
`/pstack:poteto-mode` (the `pstack` peer plugin, `pstack@cursor-plugins`), and the
superpowers disciplines apply inside it. rstaff sets the limits in
`plugins/rstaff-engineer/rules/pstack-precedence.md`: merge, deploy and publish stay
with the human; the profile's verify command is part of the exit predicate and runs
once on the committed head before the PR; decision logs go to
`$RSTAFF_HOME/var/audit/<repo>/<slug>.tsv`; the security hooks stay on; the writer
never judges its own change.

The review circuit breaker is `plugins/rstaff-engineer/rules/loop-brakes.md`, and
`/rstaff-engineer:review` records every round against it; the
step-back it recommends is `/pstack:figure-it-out`.

## Model-agnostic delegation
`plugins/rstaff-delegation/scripts/delegate.js` is the zero-dep delegation core (mirrors
`lib-state.js`/`health.js`) — the *one place* that knows each external CLI's
flags: an adapter registry (`codex`, `gemini`; open to more later), pure
argv-builder + output-normalizer functions, an availability probe, a sandbox
guard (refuses `danger-full-access`), and a Node-side timeout-wrapped runner
(`spawnSync({timeout})`, which kills a hung CLI without depending on a
`timeout` binary). These entry points call through it instead of duplicating
CLI wiring:
- **`/write <what> [--to <path> | --notion <parent>]`** — Claude gathers a brief
  for a human-read document, then `delegate.js gemini draft` produces the prose;
  Claude writes the file you choose today, only after approval. Notion page
  creation lands once a Notion MCP is wired.

The fresh-context review is model-agnostic, so writer ≠ reviewer holds whichever
model wrote the diff.

Codex adapters run with `--json`. `delegate.js` normalizes the final message,
thread id, and accumulated `turn.completed.usage`; every run is logged
automatically, with all-zero payloads marked unmeasured. Parsed failures never
fall back to raw JSONL. SessionEnd and SubagentStop hooks fold deduplicated Claude
usage into the same schema without storing transcript content. `/usage` and
`/cockpit` show provider-native counts without guessing dollar cost.

## Peer plugin: superpowers
rstaff is designed to run **alongside** [obra/superpowers](https://github.com/obra/superpowers),
not to replace it. superpowers owns the generic *how-to-think* disciplines
(`superpowers:test-driven-development`, `superpowers:systematic-debugging`,
`superpowers:verification-before-completion`, `superpowers:brainstorming`, …);
rstaff owns the role commands, the security hooks, control-repo state,
delegation, and eval/experiment. v0.8.0 removed rstaff's vendored copies of the two
overlapping disciplines so the plugins compose instead of shadowing each other.
The composition contract — discipline resolution, degraded mode when superpowers
is absent, and the precedence rule that keeps superpowers' artifact paths
(`docs/superpowers/**`, `.superpowers/sdd/**`) out of product repos — is
`plugins/rstaff-engineer/rules/superpowers-precedence.md`. `/rstaff:health` reports the pairing (WARN when missing).
Subagents without the Skill tool carry the discipline
essence inline in their agent prompts instead.

## Peer plugin: pstack
[pstack](https://github.com/cursor/plugins/tree/main/pstack) (`pstack@cursor-plugins`)
is a required peer of `rstaff-engineer`. It drives engineering tasks; see
"Engineering: the pstack peer plugin" above.

## Status (v0.20.18)
- **Foundation:** ✅ manifests, owned CLAUDE.md/AGENTS.md, memory + security hooks,
  rules, `rstaff.json` control-repo marker, install manifest, docs.
- **Peer-plugin seam:** ✅ generic disciplines delegated to superpowers
  (`rules/superpowers-precedence.md`), vendored TDD/systematic-debugging skills removed,
  `/rstaff:health` pairing check.
- **Engineering:** ✅ driven by the pstack peer plugin (`/pstack:poteto-mode`); rstaff's own
  loop, runner and completion gate were removed in 0.14.0.
- **Role commands:** ✅ `/interview /spec /review /secaudit /qa /eval /doc /write /land /research`,
  the read-only `eval-runner` subagent, the `make verify` contract.
  `/rstaff-engineer:review` runs `pstack:interrogate` in a fresh context and records the round.
- **Experiment gate:** ✅ `/experiment` — pre-registered, harness-certified causal
  comparison via the `experiment-analyst` subagent; agent behaviour
  (`behaviour-classifier`) is one adapter, not the engine.
- **Eng cockpit:** ✅ activation (`--install`) + `/rstaff:health`; `/cockpit` from ground truth.
- **Product intake:** ✅ `/interview` files falsifiable tickets into the local
  `var/store/backlog/`; `/cockpit` ranks them and SessionStart pushes only a one-line count.
- **Strategy split:** ✅ company strategy + the Chief-of-Staff loop moved to the
  separate strategy repo (2026-07-03).
