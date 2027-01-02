# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.23.0] - 2027-01-02

### Added
- `/rstaff:prep` sets up or updates a project in one step. It writes one short, marked section into the project's instruction file, after you agree to the text
- A setup for Claude Code alone, which needs only the plugin and `/rstaff:prep`
- `/rstaff:health` says whether the project you are in has that section, and when to run `prep` again
- `/rstaff:review` uses the check command in the project's instructions when its profile names none
- `docs/naming.md`: when to add a command or skill, and how it gets its name, with one theme for each job

## [0.22.0] - 2027-01-02

rstaff is now the workflows and one plugin.

### Added
- `/rstaff:health` names `rstaff-ds` and `rstaff-ai` as retired when they are still installed, and prints the error when a plugin fails to load

### Removed
- Plugins `rstaff-ds` and `rstaff-ai`, with their skills, commands and samples
- The notebook check `nbgate.js` and the `rstaff:nbgate` verify command. A profile that names it needs another command
- The installer's `--core-only` option, because there is only one plugin to install

**To update:**

1. If you added rstaff from a local folder, run `git pull` in that folder first. Claude Code runs the plugin straight from it, so the change is live in your next session.
2. Run `claude plugin marketplace update rstaff && claude plugin update rstaff@rstaff`. The first half matters: without it, Claude Code may say the old version is the latest.
3. Before you uninstall anything, run `claude plugin install rstaff@rstaff`, and the same for `pstack@cursor-plugins` and `superpowers@superpowers-marketplace` if you use them. This marks them as yours. Otherwise Claude Code may offer to remove them together with the old plugins, and the safety hooks would go too.
4. Uninstall `rstaff-ds` and `rstaff-ai`. By now they no longer load. Coming from 0.20 or older, uninstall the five plugins listed under 0.21.0 too. `/rstaff:health` prints each command.

Past experiment records in your control repo are not touched, and a project that copied `experiments.py` keeps working, because the script does not need rstaff. The last version with both plugins is commit `ef53341`.

## [0.21.0] - 2027-01-02

rstaff is now workflows first: tool-neutral documents that connect deciding what is worth doing with getting it done. The Claude Code plugins shrink from eight to three.

### Added
- `workflows/`: the Outer Loop, the Inner Loop, one work record, and setups for Grok or Claude with Linear and Claude Code
- `/rstaff:health` names retired rstaff plugins that are still installed
- `adapter.js declare` in `rstaff-ai` writes a task's adapter into a profile, which `/rstaff:setup` used to do
- feat(rstaff-ds): add a model-experiment skill with a checked log (#23)

### Changed
- `/rstaff-engineer:review` is now `/rstaff:review`, and `/rstaff-engineer:land` is now `/rstaff:land`
- The `grilling` skill and the long-session warning moved into `rstaff`
- `rstaff` no longer pulls in other plugins. `/rstaff:review` needs `pstack` and says so when it is missing
- `/rstaff:health` no longer fails when there is no control repo, and sees that the hooks run without one

### Removed
- Plugins `rstaff-engineer`, `rstaff-pm`, `rstaff-backlog`, `rstaff-delegation` and `rstaff-usage`
- From `rstaff`: `/rstaff:setup`, `/rstaff:note`, `/rstaff:prune`, `/rstaff:repeats`, the memory store, the backlog store and its snapshots, and the hooks that added a skill table, a profile and skill suggestions to sessions

**To update:**

1. If you added rstaff from a local folder, run `git pull` in that folder first. Claude Code runs the plugins straight from it, so the change is live in your next session.
2. Run `claude plugin marketplace update rstaff && claude plugin update rstaff@rstaff`. The first half matters: without it, Claude Code may say the old version is the latest. Update `rstaff-ds@rstaff` and `rstaff-ai@rstaff` the same way if you have them.
3. Before you uninstall anything, run `claude plugin install rstaff@rstaff`, and `claude plugin install pstack@cursor-plugins` if you use `/rstaff:review`. This marks them as yours. Otherwise Claude Code may offer to remove them together with the old plugins, and the safety hooks would go too. Do the same for any other plugin you want to keep, such as `superpowers`.
4. Uninstall the five removed plugins. By now they no longer load, so their commands and hooks have stopped, and Claude Code reports them as failed to load until they are gone. `/rstaff:health` prints each command.

Your control repo is not touched: old backlog and notes files stay where they are. The last version with all eight plugins is commit `b2307a1`.

### Fixed
- fix(rstaff): feed the memory model command from a file, and state what a hook timeout does (#24)

## [0.20.18] - 2026-12-29

### Changed
- feat(rstaff): add a report skill that puts the answer on one screen (#20)
- feat(rstaff): keep experiment notes on a private claude.ai page (#19)
- feat(rstaff): find repeated tasks across sessions with /rstaff:repeats (#18)
- feat(rstaff): save and find experiment notes with /rstaff:note (#17)
- fix(cloud): stop asking for a control repo in every cloud session (#16)
- feat(skills): make the last five skills work without rstaff (#15)
- feat(cloud): give each cloned repo its profile in a cloud session (#14)

## [0.20.17] - 2026-12-28

### Changed
- fix(health): follow a synced plugin into its updated folder (#12)
- feat(rstaff-ds): check notebooks for data leakage in review (#11)
- feat(nbgate): run without a control repo and get packages through uv (#10)
- fix(health): judge cloud sessions by the synced plugin layout (#9)
- docs(rstaff-ds): add a short data leakage guideline (#8)

## [0.20.16] - 2026-12-27

### Changed
- fix(route): name only skills whose plugin this session can load (#6)

## [0.20.15] - 2026-12-25

### Changed
- feat(rstaff): let the source checkout and the control repo be two folders (#4)

## [0.20.14] - 2026-12-23

### Changed
- feat!: remove the Codex host integration (#1); it needed the retired completion gate
- fix(maintainer): skip built-in name extraction on compiled Claude builds (#2)
- fix(rstaff-backlog): never cut steward text inside an emoji (#493)
- fix(rstaff-backlog): name unchecked open PRs only beside a build line (#492)
- fix(rstaff-backlog): show the undo id in the steward's short head line (#491)
- test(rstaff): stop git's background maintenance racing the migrate-store tests (#490)

## [0.20.13] - 2026-12-23

### Changed
- feat(rstaff): run the plugin hooks from settings.json when a policy blocks them (#488)
- fix(rstaff-backlog): keep the query day after a refused close (#487)

## [0.20.12] - 2026-12-23

### Changed
- fix(session-start): keep a profile's filled lines when a placeholder remains (#485)
- test(rstaff-backlog): pin the go line to the step's first ready build ticket (#477)
- fix(rstaff-backlog): validate off-roadmap dates and ids, and keep them through an unreadable backlog (#483)
- fix(rstaff-backlog): read an empty repo's trunk and refuse stacked receipts (#479)
- fix(rstaff-backlog): keep the build line under the 3-line cap (#481)
- fix(rstaff-backlog): count ready tickets in open PRs instead of offering the steward (#478)
- fix(rstaff-backlog): match Closes ticket IDs in any case (#480)
- fix(rstaff-backlog): a cut-short steward pass records the PRs it closed (#482)
- test(rstaff-backlog): stop the prune undo test failing by calendar date (#484)

## [0.20.11] - 2026-12-16

### Changed
- feat(evals): run trigger cases beside the competitor plugins (#475)
- feat(lint): count when_to_use toward the listing cap; flag /spend and /cockpit model-invocation off (#474)
- fix(session-start): flag an unfilled profile instead of injecting its placeholders (#473)
- fix(route): leave the No-row-fits research row to the human (#472)
- fix(evals): design-pick case fails a run that asks for the repo token (#465)
- fix(evals): rewrite the grilling assertion-2 llm judge (#469)
- fix(maintainer): skill-diff eval gate runs evals for command and eval-case edits (#468)
- fix(evals): staffing paste-line no-question is a regex, not a judge (#467)
- test(evals): grade the interview's zero-question branch, fail at 2 of 5 runs (#466)
- fix(evals): count every question on a line in at-most-one-question (#464)
- fix(install): read the marketplace list once instead of piping it into grep -q (#471)
- test(hooks): kill runaway hooks on CPU time, not wall clock; here-strings in e2e-install (#470)
- fix(rstaff-delegation): run codex execute with --approve-for-me (#463)

## [0.20.10] - 2026-12-15

### Changed
- feat(hooks): snapshot var/store before each Bash call (#461)

## [0.20.9] - 2026-12-14

### Changed
- fix(rstaff): ask before var-store deletes that name the control repo by cd, git -C, or path (#459)
- fix(rstaff-backlog): runPass closes a ticket only from a PR merged into the default branch (#458)
- fix(rstaff-backlog): writeRoadmap records off-roadmap dates so a dropped ticket is not stale at once (#457)
- fix(rstaff): storeProblem names git stash -u and quotes "<sha>^3" (#455)
- fix(rstaff-backlog): migrateStore removes a dead run's lock temp file (#456)
- fix(rstaff-backlog): migrateStore cleans up after a cut-off or refused run (#454)
- fix(rstaff-backlog): ghMerged resumes a walk an earlier steward pass cut short (#453)
- fix(rstaff-backlog): one steward go line for all ready build tickets (#452)

## [0.20.8] - 2026-12-12

### Changed
- feat(rstaff-engineer): guard-research keeps /research writes inside its run directory (#450)
- feat(rstaff-engineer): /research runs anthropic-skills:deep-research; retire the lens frame (#449)

## [0.20.7] - 2026-12-11

### Changed
- fix(delegate): exit after the envelope write drains (#447)
- fix(delegate): raise spawnWithTimeout maxBuffer to 64 MiB and report ENOBUFS (#446)
- fix(review-rounds): step-back receipt must be a decision log with a row (#437)
- fix(test): land steps 2-3 fixture carries the CI bucket line (#445)
- fix(route): drop the codex reviewer axis delegate.js cannot run (#440)
- fix(land): CI refusal line prints the check's bucket, not its state (#438)
- fix(review-rounds): stepBackRefusal prints --home and --cwd (#443)
- fix(rstaff-engineer): land decides its merge flags once and asks with them (#441)
- fix(delegation): normalize requires turn.completed before codex ok (#436)

## [0.20.6] - 2026-12-11

### Changed
- test(memory): isolate memory-pending.test.js from the caller's RSTAFF_MEMORY (#442)
- fix(leak-scan): shipped plugin text names no operator (#439)
- fix(e2e): step C checks every marketplace plugin, rstaff-ds included (#435)
- docs(roadmap): record step-3 demo run 1 (#434)
- chore(plugins): retire rstaff-ai-datadog (#433)

## [0.20.5] - 2026-12-11

### Changed
- fix(rstaff): router stays silent when unsure or when no row fits (#431)

## [0.20.4] - 2026-12-09

### Changed
- feat(memory): hold a word-for-word pick and confirm it with a Store/Drop dialog (#429)
- fix(memory): a short reply carries only the option it picked (#428)
- fix(memory): never silent on a lost store, no empty store from backfill, header counts all in scope (#427)
- fix(spec): refuse closed tickets and label the date in specPath (#426)
- feat(release): `make release` takes a merged plugin change live in one command (#425)
- feat(staffing): one paste line starts every build ticket of an idea (#423)
- feat(interview): open every grill with one-choice Decided lines (#422)
- fix(evals): end the design-pick case at the grill and name the repo token (#421)
- fix(evals): has-decided-line fails Decided blocks that leave a pick open (#420)
- feat(evals): allRunsGate fails the eval when one run asks a design pick (#419)
- feat(rstaff-pm): interview grill decides design picks, asks at most one outcome question (#418)
- fix(verify-slot): a blank wait limit uses the default; Infinity means no limit (#417)

## [0.20.3] - 2026-12-05

### Changed
- **rstaff-pm** — `/rstaff-pm:interview` decides design picks itself: the grill opens with one-choice `Decided:` lines and asks at most one question, about the outcome.
- **rstaff-pm** — When an idea yields two or more `build` tickets, `staffing` ends with one `/pstack:poteto-mode` line that starts all of them in dependency order, one draft PR per ticket. The per-ticket "Paste after" lines are gone.
- **rstaff-pm** — New and tightened eval cases for both behaviours (`interview-decides-design-picks`, `build-tickets-one-go-line`).

## [0.20.2] - 2026-12-01

### Fixed
- **rstaff** — `lib-review-rounds.js stepback` reads the step-back log from `var/audit/<repo>/` with the raw repo directory name, as the docs say. It used the slugged name, so `--repo My_App` refused `var/audit/My_App/<log>.tsv`. `stepback` now refuses a `--repo` that is not one plain directory name.

## [0.20.1] - 2026-12-01

### Changed
- **rstaff** — On a tripped review breaker, `lib-review-rounds.js record --mode whole` refuses the next round until `stepback --receipt <log>` logs a figure-it-out decision log under `var/audit/<repo>/`, or a human runs `reset --reason`. `status` reports `stepBackDue`. Task-mode rounds are not gated.
- **rstaff-engineer** — `/rstaff-engineer:review` stops before spending a round when a step-back is due. `loop-brakes.md` drops the "advisory" wording and lists the `stepback` verb.
- **rstaff** — The guard-bash and secret-scan comments say which crashes still fail open. secret-scan's ask message says "tool request", not "file tool request".

## [0.20.0] - 2026-12-01

### Removed
- **rstaff-delegation** — `delegate.js` drops the codex `advise`, `review` and `resume` modes, with the `--base`, `--thread-id` and `--search` flags. Their only callers were `/consult` and `/codex`, retired in 0.19.0. `codex execute` and `gemini draft` remain; guard-bash still checks the route of a `codex execute` dispatch. An unknown `--search` flag is now ignored, like any other unknown flag.

### Changed
- **rstaff** — The `codex CLI` health WARN says the CLI is optional and only a hand-run `delegate.js codex execute` needs it. It no longer mentions auto-routed tasks, which ended in 0.14.0.
- **AGENTS.md** — The advisor section is gone; a delegated Codex worker is an executor only.

## [0.19.0] - 2026-12-01

### Removed
- **rstaff-delegation** — `/rstaff-delegation:consult`, `/rstaff-delegation:codex` and the `token-efficient-delegation` skill are gone, with their eval suites, `consult-astra.js` and `consult-ledger.js`. Parallel fan-out now goes to `pstack:swarm` or `superpowers:dispatching-parallel-agents`. `delegate.js` and `route.js` stay: `/rstaff-delegation:write` and `/rstaff-delegation:doc` draft through `delegate.js`, its runs feed the usage ledger `/rstaff-usage:spend` reads, and guard-bash loads `route.js`.

### Changed
- **rstaff-engineer** — `session-hygiene.md` sends bulk execution to a subagent and names the two fan-out skills. Its "rstaff-delegation not installed" fallback sentence is gone.
- **rstaff-usage** — the guard-skill denial says to load the oversized skill in a subagent and no longer points at `session-hygiene.md`.

## [0.18.0] - 2026-11-30

### Removed
- **rstaff** — `/rstaff:review` and the `reviewer` agent are gone. The core plugin now ships no agents.

### Added
- **rstaff-engineer** — `/rstaff-engineer:review` is a thin command that runs one review round. It checks the breaker, runs the profile's verify command on the head, has `pstack:interrogate` review the diff in a fresh subagent, and records the round with `lib-review-rounds.js`, so `/rstaff-engineer:land` can read it. It reviews the checked-out branch and takes an optional base ref; to review a PR, check it out first. It is the one place the record step runs: Claude Code expands `${CLAUDE_PLUGIN_ROOT}` in command files, not in rules files. The recipe map's Code review row, the router, the cockpit hints and `/rstaff-engineer:qa` name it.

### Changed
- **rstaff-engineer** — `review-severity.md` moved from core to rstaff-engineer. It grades `pstack:interrogate` output: every verified finding blocks, as P0 when it matches the P0 list and P1 otherwise. Only the human accepts a verified finding, by an explicit override at `/rstaff-engineer:land`. `/rstaff-engineer:secaudit` still uses the same scale.
- **rstaff-engineer** — `loop-brakes.md` holds the breaker policy only: when it trips, what the CLI verbs mean, and the advisory `reset --reason` override. It has no command lines; `/rstaff-engineer:review` runs them. `lib-review-rounds.js` stays in core, and `/rstaff-engineer:land` still refuses to merge without a current review PASS.

## [0.17.0] - 2026-11-30

### Added
- **rstaff** — A per-prompt router names the one recipe row that fits each prompt. `hooks/route.js` runs on `UserPromptSubmit`, next to the secret scan, and adds a short block such as "this prompt matches the recipe row "Bug or failing test". Your first tool call is the Skill tool with skill `superpowers:systematic-debugging`." For a pstack row the first tool call it names is a Read of the installed SKILL.md. The rules are word weights learned at run time from `route-corpus.tsv`, about 1,300 example prompts labelled by recipe row. There is no model call, no child process and no network; a run takes about 35 ms. Skill names still come only from `recipes.md`. The router stays silent on empty prompts, slash commands, bare replies, subagent reports coming back (hand-backs and background-task notifications), prompts that are not a task, and the two rows the human types. It never blocks a prompt: an internal error passes the prompt with one stderr line. `RSTAFF_ROUTER=off` turns it off.
- **rstaff** — A recipe map tells the agent which skill to use for each kind of task. It is one table in `plugins/rstaff/recipes.md`. SessionStart prints it first, in every repo, also when no control repo is found, so it stays inside the short preview Claude Code shows of a long hook output. README mirrors it under `## Recipes`; `node plugins/rstaff/scripts/lib-recipes.js sync-readme` rewrites that copy, and a test fails when the two differ. The printed copy names the installed pstack folder (from `installed_plugins.json`) in place of the `~/.claude/plugins/cache/*/pstack/*/` wildcard, so the agent can Read a pstack SKILL.md directly; README keeps the wildcard.
- **rstaff** — guard-bash asks before `git stash -a` (or `--all`) inside the control repo, and before a recursive `rm` of `var/` or the store folder inside it from the control repo root or through `$RSTAFF_HOME/var`. Both commands remove the gitignored backlog store. The same commands in other repos pass as before.

### Removed
- **rstaff** — `/rstaff:ship` is gone. A pstack run opens the PR through pstack's `opening-a-pr` playbook, and the recipe map has an `Open a PR` row for it. `/rstaff-engineer:land` stays and still refuses to merge without a current review PASS.

### Changed
- **rstaff-engineer** — `pstack-precedence.md` holds the gates `/rstaff:ship` ran. Its exit predicate names the verify command and, in the control repo, the skill-diff eval gate: `make evals-changed` runs `make evals SKILL=<s>` for each skill under `plugins/*/skills/**` that the branch touches. A failure stops the PR. A deleted skill is skipped; a skill with no suite fails. A product PR carries no rstaff spec, task ledger, QA runbook or blocker note.
- **rstaff** — The session-start memory section shows the current repo's recipes and principles first, then preferences. Repo entries get up to half the 8,000 code-point budget; preferences take the rest, and room either group leaves goes to the other. Within each group the newest confirmed entry comes first. Before, preferences alone filled the budget and no repo entry showed. A repo without recipes or principles shows the same section as before.

### Fixed
- **rstaff-backlog** — A ticket's stale clock no longer starts before the roadmap existed. `lib-roadmap write` adds `- since: <date>` on a roadmap's first write and keeps that date on every later write; `write --today <date>` sets the date. The stale pass starts each clock at the later of the ticket's touched or filed date and `since`. Before, a new roadmap made every old ticket it left out stale at once. A roadmap without a `since` line gets no stale pass until its next `write`.
- **rstaff-backlog** — The steward pass pages through merged PRs instead of stopping at gh's first 100. gh lists PRs by when they were opened, so the pages follow that order, and a PR opened early but merged late is still found. Before, a pass with more than 100 PRs merged since the last one dropped the oldest, and their `Closes` tickets stayed open with no word in the summary. When gh stops answering partway, the summary leads with the date up to which merged PRs opened were not checked, ahead of any closes, and offers the backlog-steward skill.
- **rstaff** — `migrate-store` writes its pid to a temp file and links it into place as the lock. Before, the lock existed empty for a moment after it was created. A second `migrate-store` in that moment judged it stale and took it over.
- **rstaff** — The "store lost" message now names `git stash list` and `git stash apply` first, then a copy, then starting again from the legacy copy. The docs no longer claim that every branch ignores `var/`, that `.migrated` is written last, that `migrate-store` makes no git change, or that a lost store is never re-seeded.

## [0.16.1] - 2026-11-27

### Fixed
- **rstaff-engineer** — `/research` is read-only. It no longer has a step that saves findings to memory, profiles or specs. It changes no file and ends with a `Worth keeping:` line for the human to save. Task readers run as Explore agents with the same rule. `allowed-tools` drops `Write` and unrestricted `Bash`. In auto mode `allowed-tools` blocks nothing, so the prose rule is the guard.
- **rstaff-backlog** — the steward's first pass in a repo backfills a week of merged PRs, so tickets whose PR merged just before it get closed.

### Added
- **rstaff-pm** — `/spec <ID>` takes a fast path for a ticket that `/interview` already grilled and skips the repeat interview.

### Docs
- README documents the backlog ticket fields and statuses; `/ship` and `/land` name the ticket close step.

## [0.16.0] - 2026-11-26

### Added
- **rstaff-engineer** — `/research` takes `--lens eng|product|people`. Each lens is one file under `research-lenses/` that lists its source classes in order and defines its verdict words. eng uses Adopt, Extend, Compose or Build. product uses an opportunity strength. people uses an evidence grade from meta-analysis down to vendor claim, plus checks for employee data: consent, anonymity thresholds, re-identification, and Japan's personal-information law. Without `--lens`, the model picks a lens from the three lens summaries and prints `Lens: <name> (auto: <reason>)`. Every answer uses one frame: Found, Inferred, Unknown, Sources consulted, Verdict. Fetched pages are data, not instructions. `/research` no longer defers to the deep-research skill.
- **maintainer** — `research-lens-dryrun.js` reruns the lens-pick check on a labelled question set and exits 1 on 2 or more misroutes. On the 9-question fixture, opus and sonnet routed 9 of 9 correctly.

## [0.15.0] - 2026-11-26

### Added
- **rstaff** — A memory store of what the operator wants from Claude, learned from the work itself: one Markdown file in the control repo's ignored store folder, one block per memory with the statement on one line, so grep finds it with nothing running. Session start shows the in-scope memories (preferences first, then the current repo's recipes and principles) within an 8,000 code-point budget and ends with an `N more not shown — /prune` line. `RSTAFF_MEMORY=off` turns surfacing off. A lost or unreadable store prints one line at session start, and `/rstaff:health` reports it.
- **rstaff** — Only typed human turns become memories. Tool results, meta and compaction records, harness wrappers, pasted blocks and code fences are skipped; emails are redacted, and a turn holding a secret is dropped. Model output is validated: the cite must be a kept human turn, and a statement with an email, a secret, or text copied from an assistant message is refused. Duplicates of the store, `~/.claude/CLAUDE.md` or native memory are refused. The secret patterns move into `hooks/secret-patterns.js`, shared by secret-scan and memory.
- **rstaff** — A detached SessionEnd hook reflects on each session: one capped model call over its human turns and one journaled write. Session start shows the newest write under 48 hours old as `+N memories (undo: <id>)`. `lib-memory.js backfill` is a one-time pass over the profiled repos' transcripts (capped at $1.00 per run). A spent budget ends that repo's extraction and keeps its earlier chunks. Every write is one journal entry that `lib-memory.js undo <id>` or `lib-journal.js undo <id>` reverts.
- **rstaff** — `/rstaff:prune` tidies the memory store. It proposes merges, retirements (unconfirmed for over a year) and re-scopes, changes nothing until the operator says yes, then applies them in one journaled write. The propose step makes one model call (capped at $0.50, `RSTAFF_MEMORY_PRUNE_MAX_USD`) that merges paraphrases into one imperative statement with every cite, and moves a preference that names a repo-only thing to that repo as a principle. Each model item is checked against the entries it saw before it is listed, and the output counts the items dropped. When the call fails, hits its cap, or the store is too large, the word-overlap proposals still show with a `consolidation skipped:` line.

## [0.14.3] - 2026-11-25

### Added
- **rstaff-backlog** — The `backlog-steward` skill. Asked what to work on next, to re-prioritise, or to build a roadmap, it keeps a roadmap per repo in the control repo: a goal asked once by a short grill and never re-asked, ordered steps, one score line per placed ticket (feature or engineering, impact, effort, unblocks), and a pri rule such as `current P0; next P1; rest P2`. It sets each pri through `lib-backlog set`, edits only the backlog and roadmap files (never committed; each edit journaled for undo), and ends with one summary. Trigger and compliance evals ship with the plugin.
- **rstaff-backlog** — `scripts/lib-roadmap.js`: `check` reports tickets whose pri disagrees with the roadmap rule and any malformed roadmap line (problems), plus placement warnings: a ticket in the step of a dependency that is not done, a current step with fewer than five ready tickets (or fewer than all ready tickets in the backlog), and a roadmap that places only one kind. `apply` fixes the pri values and writes nothing when the roadmap has a problem; warnings do not block it. No model calls.
- **rstaff-backlog** — The `backlog-steward` skill prunes all backlogs, one journal entry per repo. Every close carries a receipt: a merged PR URL, `repo retired <date>`, `duplicate of <ID>` (the kept ticket gains a link), or `no roadmap step since <date>` for a ticket off the roadmap and untouched past the roadmap's `stale-after` (default 30 days). An idle repo is asked about once, parked or retired, and the answer is stored as a `repo-status` roadmap header. `scripts/lib-prune.js` refuses a close without a valid receipt, lists and applies the stale and retired closes, and stores the repo status. `lib-backlog set` now also takes `--links`.
- **rstaff-backlog** — The backlog steward is always on. At session start in a managed repo, and on a prompt that says "merged", a hook runs `scripts/lib-steward-pass.js`: it asks `gh` for each managed repo's PRs merged since the last pass (all repos at once, 4 s in total), closes each open ticket that a PR body names on a `Closes <ID>` line (never a title or a passing mention; nothing merged before a repo's first pass), with the PR URL as its receipt, and re-applies the roadmap pri rule. It makes no git commits: each write is checked against the text it planned on (a file another session wrote meanwhile is skipped and named) and journaled for undo. While another session's pass holds the lock, or before the store is migrated, it edits nothing. The user sees at most 3 lines: what changed, then the next ready tickets of the current roadmap step, each with its staffed skill or `/pstack:poteto-mode` paste line. A missing, broken or old roadmap gets a one-line offer of the backlog-steward skill. Outside a managed repo it stays silent. No model calls and no push.

### Changed
- **rstaff-backlog** — `/rstaff-backlog:cockpit` ranks a repo that has a roadmap by roadmap order: its current step leads the queue, repos without a roadmap keep the P0/blocks/red-CI order after it, then later steps, then tickets left off the roadmap. A roadmap with problems is not used for ordering; problems and warnings show under Queue gaps.
- **maintainer** — The roadmap store is operator state: the public-tree build refuses it like the backlog store.
- **rstaff-backlog** — The ticket store and the roadmaps of a control repo move into a store folder under its ignored `var/`; a store removed by `git stash -a`, `git clean -x` or `rm -rf var` is detected through a marker in the git dir and refused, not re-seeded from the old copy unless both markers are deleted (a home with no git dir has only the in-store marker); they are never committed, pushed or sent through a PR. `lib-backlog.js migrate-store`, run once on the default branch level with its upstream, copies the old tracked copy there byte for byte with no commit, index or branch change and writes a marker naming the commit, in the git dir and then in the store folder; it refuses on another branch, a stale checkout, a second concurrent run, or an existing folder without the marker. Until the marker exists, the steward is silent and edits nothing, writers and setup refuse, validation fails, and session start and `/rstaff:health` name the command. The old copy stays tracked and frozen. The steward makes no git commits. It checks each write against the text it planned on (a file another session wrote meanwhile is skipped and named), and journals every edit under the control repo's `var/` with `scripts/lib-journal.js` (`list`, `undo <id>`); the summary names the journal id. A stale ticket is one a person has not touched: the new `- touched:` field (set by `lib-backlog close|set`, by an undo, and seeded by the migration from git blame), else its filed date. `lib-roadmap write` is the journaled writer of a roadmap. A refused close no longer drops a PR merged more than a day earlier, and the skill offer comes before it in the summary line. New control repos from setup create and ignore the new folder.

## [0.14.2] - 2026-11-25

### Added
- **rstaff-pm** — The `staffing` skill. A rough idea said in a chat is grilled and filed through `/rstaff-pm:interview`, and each ticket goes to the skill its route names: `spec` to `/rstaff-pm:spec`, `plan` to `/rstaff-engineer:research`, `experiment` to `/rstaff-ai:experiment`, a human-read document to `/rstaff-delegation:write`. Each `build` ticket ends with a `/pstack:poteto-mode` line to paste. Under this skill the fresh critic's pass replaces the interview's ticket-list confirm. Trigger and compliance evals ship under `plugins/rstaff-pm/evals/staffing-*`.

## [0.14.1] - 2026-11-25

### Fixed
- **rstaff** — The backlog reader no longer stops at 512 KB. `lib-backlog.js` read each repo's backlog file through a 512 KB cap, so every ticket past it was dropped without a message: on 2026-11-25 the last 33 tickets of this repo's own backlog were missing from `/rstaff-backlog:cockpit`, `make backlog-check` and the session-start counts. The store is now read in full.

## [0.14.0] - 2026-11-25

### Changed
- **rstaff-engineer** — The `pstack` plugin (`pstack@cursor-plugins`, from the `cursor/plugins` marketplace) is now a required peer, next to `superpowers`. A human starts a non-trivial engineering task with `/pstack:poteto-mode`. The new rule `rules/pstack-precedence.md` sets rstaff's limits on a pstack run: merge, deploy and publish stay with the human; the profile's verify command is part of the exit predicate and runs once on the committed head before the PR; decision logs go to the control repo; the security hooks stay on; the writer never judges its own change.
- **rstaff** — `install/install-apply.sh --install` registers the `cursor/plugins` marketplace when `rstaff-engineer` is selected.
- **rstaff** — `/rstaff:review`, the review-severity rule and `/rstaff-engineer:secaudit` send fixes to `/pstack:poteto-mode`. The review circuit-breaker memo recommends `/pstack:figure-it-out` as the step-back.
- **rstaff** — The `rstaff:nbgate` verify alias is expanded by `scripts/nbgate-expand.js`. The SessionStart hook still shows the expanded command in the profile; nothing rewrites a typed `rstaff:nbgate` any more.

### Removed
- **rstaff-engineer** — The engineering loop: `/rstaff-engineer:build`, `/rstaff-engineer:design`, `/rstaff-engineer:dispatch`, `/rstaff-engineer:sweep` and `/rstaff-engineer:replan`; the `parallel-build` skill and its eval suites; the `implementer`, `feature-runner` and `loop-operator` agents; the task-review schema.
- **rstaff-engineer** — The headless colleague runner: `bin/rstaff` (`rstaff run`, `rstaff job`, `rstaff next`, `rstaff author`) and `scripts/runner/`.
- **rstaff** — The completion gate and the verify recorder: `hooks/completion-gate.js`, `hooks/verify-recorder.js`, `scripts/verify-run.js` and `scripts/lib-gate.js`. No hook blocks a stop without a green verify any more, the verify command is no longer rewritten or recorded, and `RSTAFF_GATE`, `RSTAFF_VERIFY_FRESH` and the `rstaff verify: reused` receipt are gone. `/rstaff:ship` and the reviewer still run the verify command.
- **rstaff** — The reviewer agent's task mode.

## [0.13.15] - 2026-11-24

### Changed
- **rstaff** — `make verify` and `make test` run one at a time per machine; a second run waits its turn. A run uses 4 test processes (`TEST_JOBS`) instead of one per core.
- **rstaff-engineer** — A worker, `/code-review` or referee that finishes ok just as the time cap fires is logged as `timed out`, matching the run's time exit; their receipts record `timedOut`.
- **rstaff** — A green verify is reused for a byte-identical tree. When the verify command runs through the recorder on a tree that already passed the same command on this machine within 24 hours and under the same Node major version, it is not run again: the call exits 0, prints one `rstaff verify: reused — …` receipt line, and counts as green for the calling session's completion gate. Any session, subagent or worktree of the repo can reuse the pass. `RSTAFF_VERIFY_FRESH=1 <verify command>` forces a real run; a profile line `**Verify reuse:** off` turns reuse off for that repo. Only a tree with nothing uncommitted is recorded or reused. A failing run, a run that changed the tree, or an unreadable record is never reused, and a real run that fails or changes the tree deletes any earlier pass record for that tree. Each reuse appends one line to `var/gate/reuse.jsonl`.
- **rstaff** — The reviewer agent and `/rstaff:ship` accept the reuse receipt as the gate result and quote it.
- **rstaff-engineer** — `/rstaff-engineer:build` iterates on the touched test files and runs the full verify once.

### Security
- **rstaff-engineer** — Worktree cleanup never deletes or checks out through a link the worker planted. The runner removes worktrees itself instead of `git worktree remove`/`prune`, unlinks links under the git dir's `worktrees` folder at every run's end and before the author's fetch, refuses a job tree that is a link, and the author refuses a `.git` that is a link.

## [0.13.14] - 2026-11-24

### Added
- **rstaff-engineer** — `rstaff run` runs Claude Code's `/code-review` read-only on a green change before the referee; the referee weighs its findings and the PR body carries them folded. `RSTAFF_RUNNER_CODE_REVIEW` (low, medium, high, xhigh; default high) or `off` sets it, and `rstaff next` refuses any other value before it pays for the job author.

### Changed
- **rstaff-engineer** — An approved push to a local bare remote is performed by the runner itself, outside the worker sandbox; the sandbox never widens. The remote's receive hooks do not run on such a push.

### Security
- **rstaff-engineer** — Nothing the worker writes into the run repository's config or hooks runs outside the sandbox or steers a run: the end-of-run push goes from a clean git dir to origin URLs pinned at the first run; the run-start fetch and worktree, the staging and the commit run from clean git dirs; the commit runs inside the sandbox, so the operator's global hooks still run; no runner git command lazy-fetches, including an approved local push.
- **rstaff-engineer** — The door broker bounds each connection's life, request size and the number it holds, and a malformed door-socket value still ends in a logged refusal.

## [0.13.13] - 2026-11-23

### Fixed
- **rstaff-engineer** — One-way doors: only the operator's `rstaff run --approve <door>` opens a door, once. The runner now holds the approval and answers the PATH shims itself, so a token file the worker creates or renames back in the run folder opens nothing.
- **rstaff-engineer** — An approved push to a local bare remote outside the worktree now lands under the worker sandbox; the remote is writable only while the operator's push approval is unspent.

## [0.13.12] - 2026-11-23

### Added
- **rstaff-engineer** — One-way doors: a headless `rstaff run` worker runs under PATH shims and a macOS seatbelt profile. An irreversible step (such as a push to the real remote or a branch delete) stops the run with exit 7, writes `approval.md` and sends one notification; `rstaff run --approve <door>` grants a one-use token.
- **rstaff-engineer** — `rstaff next <repo>` picks the next runnable ticket, writes its job and runs it when the job is ready; `--unattended` picks only tickets marked `- unattended: yes`.
- **rstaff-engineer** — A new job's default caps come from the accepted runs on this machine, and the job says so. The runner compares real-data output on main and on the branch, and the referee names untested guards.

### Changed
- **rstaff-engineer** — The `rstaff job` pre-flight sends back more bad checks: a check 1 that can never turn green, a check whose command is broken, and a Not listed test that hard-codes a count the change moves. A problem first seen on the author's last pass gets one more answer, and that pass keeps earlier answers. A worker blocked on a file outside the job stops the run as a job defect.
- **rstaff** — The completion gate records a green only for the verify command it actually checked at the repo top. The git "more than 16 options" prompt fires only when the command really pushes.

### Fixed
- **rstaff** — Hooks: a Bash call with many redirects no longer stalls the verify recorder; the verify-run refusal line no longer echoes line separators or bidi controls; `locate` honours a plugin switched off in project or local settings.
- **rstaff-delegation** — `--timeout` refuses 0, text and negative values; `delegate.js -o` failure paths return the same envelope keys; the codex quota brake ignores stale readings and breaks timestamp ties by the later line; consult topics differing only by case get their own ledger.
- **rstaff-backlog** — The cockpit's dispatch list no longer shows a made-up stale row from status-file prose.
- **rstaff-usage** — The `/usage` summary cache is dropped after a release that changes its shape.
- Tests and maintenance: no temp directories left behind, no gh/claude/codex calls from the full health run, and several test and leak-scan fixes.

## [0.13.11] - 2026-11-18

### Fixed
- **rstaff** — The guard-bash hook now asks before a force-push when a word of the git command is quoted: a quoted `push` verb (`git "push" origin main -f`), a backtick before a quoted `git`, and a quoted `-c` value with a space (`git -c "a=b c" push … --force`). Before, all three passed with no prompt while their plain spellings asked.

### Changed
- **rstaff-engineer** — The `rstaff job` pre-flight sends back a check after check 1 that exits as expected on main but never prints its proof text (such as a "# fail 0" that node 26's reporter never prints), naming the check, its exit and its last line.

## [0.13.10] - 2026-11-18

### Changed
- **rstaff-engineer** — In a repo that runs the public leak scan (its Makefile runs `node maintainer/leak-scan.js`), the `rstaff job` pre-flight sends back a job that asks for its own ticket id in a test name, a `## Files` path or a check command. The author is told there to name tests by what they prove. Other repos keep the old wording.
- **rstaff-engineer** — In such a repo, `rstaff run` reads the lines each diff adds. Strings built from plain literals with `.join` or `+` go through the repo's own leak scan, and a comment that says it gets past the scan is flagged. A finding sends the round back to the worker before the referee runs. The referee is also told to reject a diff that hides a term to pass the scan. The plugin holds no leak terms.

## [0.13.9] - 2026-11-18

### Added
- **rstaff-delegation** — A codex-cli floor for the CODEX_TIER models: `route.js` declares `CODEX_MIN_VERSION` (0.159.0, the oldest CLI measured to accept `gpt-6-luna` and `gpt-6.1-sol`). `delegate.js` refuses a codex run on a tier model below it before codex starts, with a message naming both versions; an unreadable version still runs, and other models are never checked. Full `/health` fails `codex tier support` below the floor and warns when it cannot read the version; `--static` is unchanged. Before, an old CLI failed inside the worker with HTTP 400 after the route was saved.

### Changed
- **rstaff-engineer** — The `rstaff job` pre-flight finds more of what a job must explain: every user of a listed file (e2e included), files that pin an allowed file through its folder or bare file name, and a `## Files` entry that also sits under `## Do not touch`. Every falsifier clause gets a proof and every named mutant a required check; a tests-only job without `## Mutants` goes back to the author; mutants anchor on text the change keeps. The repo's own test command is never a job check, the job starts at its title, and an error reply from the author is never taken as a job.
- **rstaff-engineer** — The runner's login check makes one real model call instead of trusting `claude auth status` alone.

## [0.13.8] - 2026-11-10

### Fixed
- **rstaff-engineer** — `rstaff run`: the commit and the push now run in the run's own environment, so a git identity set for the run reaches them. Before, the runner's `git commit` read only the machine's global identity and failed with "Author identity unknown" on any machine without one; the public mirror's first CI run of the runner tests showed it (seven tests red). The runner also checks for a committer identity at setup, next to the login check, and stops with a plain message before a worktree is made or a worker is paid.

## [0.13.7] - 2026-11-09

### Added
- **rstaff-engineer** — `bin/rstaff job <repo> <ticket>`: a read-only author turns the backlog ticket into `var/jobs/<repo>/<ticket>/job.md` by exploring a scratch checkout of the product repo; a pre-flight then runs the job's checks on untouched main (at least one must be red), lists tracked files that mention an allowed path but are not on the list (a hash, a snapshot, a fixture), and gives the author one more pass with the findings. Exit 0 ready, 2 needs a look, 1 error; the report is six plain lines. Earned by the fifth ticket, whose hand-written job allowed a config file but not the report that hashes it.

### Changed
- **rstaff-engineer** — `rstaff run` and `rstaff job` check `claude auth status` before making a worktree and stop with "not logged in" instead of failing at the first model call (the CLI logged itself out twice in one day).

## [0.13.6] - 2026-11-09

### Changed
- **rstaff-engineer** — `rstaff run`: the kill switch (`var/.STOP`) now acts while a worker or referee is running, not only between steps: the runner polls it (every 2 s, `RSTAFF_RUNNER_STOP_POLL_MS`) and ends the model process at once; the receipt says `stopped` and the run ends with exit 3. Earned by the second stop of the first day, when a worker kept going for 22 minutes after the switch was raised.

## [0.13.5] - 2026-11-09

### Changed
- **rstaff-engineer** — `rstaff run`: the PR body's "What changed" sentence sits in a GitHub note callout so a reviewer sees it first (operator feedback after ticket 4).

## [0.13.4] - 2026-11-09

### Changed
- **rstaff-engineer** — `rstaff run`: a red test command is run once more before the red is sent back to the worker; both receipts stay on record and the PR body marks a second attempt. A job may list under `## Files` the paths the worker may change; the runner sends back any change outside that list before the referee runs. The PR body is short and structured: what changed (the referee now returns a one-sentence summary and at most five short reasons), the verdict line, then receipts and the job text in collapsed sections. All three pieces were earned by the first two real runs (see the autonomy spec's growth loop).

## [0.13.3] - 2026-11-09

### Added
- **rstaff-engineer** — `bin/rstaff run <repo> <ticket>`: the bare runner from week 1 of the autonomy redesign. One headless `claude -p` worker edits a fresh worktree of the product repo; the runner itself runs the profile's test command and the job's checks and writes receipts (command, exit code, HEAD, tree hash); a fresh read-only referee accepts or rejects; an accepted change becomes a draft PR carrying the job, the receipts and the verdict. Stops at once on `var/.STOP` or when the job's time or money cap is hit; one line per step in `var/jobs/<repo>/<ticket>/run.jsonl`.

### Changed
- **rstaff** — Completion gate: a tree whose only changes since the session baseline are under the `docs`, `specs`, `backlog` or `profiles` directories no longer needs a green `make verify` to stop. A `backlog` change inside the control repo needs the backlog validator green instead (the hook runs it; the block names `make backlog-check`).

## [0.13.2] - 2026-11-09

### Changed
- **rstaff-usage** — The context ceiling is configurable (`RSTAFF_CONTEXT_WARN`, `RSTAFF_CONTEXT_INSIST`, `RSTAFF_CONTEXT_CEILING=off`) and its defaults moved from 200k / 400k to 700k / 850k tokens so long-running sessions are not nudged to stop early.

## [0.13.1] - 2026-10-14

### Changed
- **rstaff-engineer** — `/land` step 2 reads the PR's required checks and refuses to merge when one is red, pending, or absent.
- **rstaff-engineer** — Git-workflow rule: backlog-only edits commit straight to main.
- **rstaff** — The bash guard no longer repeats quote passes on the top-level command, so long commands check faster.

## [0.13.0] - 2026-10-10
First public release.

### Added
- **rstaff** — Always-on security and verification gates with independent review, release, and diagnostic commands.
- **rstaff-pm** — Product/PM toolkit: interview ideas into falsifiable tickets and tickets into specs, each judged by a fresh-context critic.
- **rstaff-ds** — Data-science toolkit: notebook conventions and a fresh-context analysis reviewer; the notebook re-run gate lives in core.
- **rstaff-engineer** — Engineering workflow commands, parallel delivery skills, and implementation conventions.
- **rstaff-ai** — Optional AI evaluation and controlled experimentation tools for agent-generated output.
- **rstaff-ai-datadog** — Optional Datadog LLM Observability analysis; requires a Datadog account and the Datadog connector.
- **rstaff-usage** — Token usage accounting and context cost guards.
- **rstaff-backlog** — A live engineering dashboard.
- **rstaff-delegation** — External model consultation, routed task execution, and document drafting.
