# How to use this repo

This is the operator's walkthrough: what rstaff supplies, what one feature run
looks like end to end, and what your job is at each gate. For the map of the
pieces see `ARCHITECTURE.md`; for delegation cost see `AUTONOMY.md`.

## What rstaff supplies

rstaff is memory, security hooks, and human gates. The `pstack` and `superpowers`
peer plugins do the engineering. Since 0.14.0 rstaff ships no engineering loop,
no headless runner and no completion gate.

| Need | Supplied by |
|---|---|
| Knowing a repo's verify/run/QA/ship commands | the product profile (`profiles/<repo>.md`), shown at session start |
| Driving the engineering task | `/pstack:poteto-mode` (the human types it) |
| TDD, debugging, done-claims discipline | the `superpowers` skills |
| Reviewing the output | `/rstaff-engineer:review`: `pstack:interrogate` in a fresh context, recorded for `/land` (writer ≠ reviewer) |
| Not taking shortcuts | `guard-bash.js` denies `--no-verify`; `secret-scan.js` blocks known secrets |
| Irreversible calls (merge, deploy, publish) | you |

The limits rstaff sets on a pstack run are in
`plugins/rstaff-engineer/rules/pstack-precedence.md`.

## Gemini document-drafting prerequisites

Gemini-backed human-read document drafting requires the Gemini CLI and Google
Cloud Application Default Credentials (ADC). Install the CLI with
`npm i -g @google/gemini-cli`, then authenticate ADC with
`gcloud auth application-default login`. The adapter uses Vertex AI and honors
the operator's `CLOUDSDK_CONFIG`; `/rstaff:health` reports both prerequisites without
failing when either is unavailable. Gemini draft mode defaults to a 180 s
timeout; pass `--timeout <sec>` to override it for an individual draft. Use
`-o <file>` (or `--out <file>`) to write the draft text to a file; stdout still
contains the JSON result envelope.
The brief is sent to Vertex AI. After each run, the adapter removes the Gemini
CLI's per-run chat log, so the CLI keeps no local copy of the brief.

## Experiment notes

When you drop an idea or switch approach, type `/rstaff:note`. Claude drafts a short
note from the session (tried, happened, learned, next), you correct it, and it is saved
on your yes. `/rstaff:note find <words>` brings back the notes that hold every word;
add `--all` to search every project. Before you try something, look for a note on it.

Notes are for quick, informal trials. To decide whether a prompt, model or tool change
ships, use `/rstaff-ai:experiment`, which fixes the control and the pass mark in advance.

Notes can live on a private claude.ai page of your own, which you can read and search on a
phone and which cloud sessions can save to. It needs a paid Claude plan and a session signed
in to claude.ai. Type `/rstaff:note set up` once, and Claude makes a page called
`What we learned`. From then on every session that can open your claude.ai artifacts finds
the page by that name and saves there. To correct a note, say so: the new one links to the
old one, and both stay. The page can copy or download notes as Markdown. To stop using it,
delete the page.

Without that page, notes live in the control repo at `var/store/notes/<repo>.md`, one file
per project, and you can edit them by hand. rstaff saves a note only where git ignores the
file. With neither, it shows the note and says it was not saved. As with profiles and
tickets, two projects whose folder names match share their notes; case, punctuation and
letters outside a-z do not count.

## Model experiments

The `model-experiment` skill, in `rstaff-ds`, loads when you test whether a feature, a model or
a setting improves a prediction. It fixes the pass rule before the run, changes one thing,
saves the predictions, and records what was learned, also when the idea failed.

With your yes, it copies one script, `experiments.py`, into the project. The script keeps one
note for each experiment in `experiments/` and builds an overview of all of them. Add
`python3 experiments/experiments.py check` to the project's verify command: it fails when a
finished note has gaps, when an idea is kept without passing its checks, when the pass rule
changed after the start, or when the overview is out of date. It runs in CI without rstaff.

It cannot send a run to another machine. When the data is elsewhere, the skill gives you the
commit and the command to run there. For a prompt, LLM or agent change, use
`/rstaff-ai:experiment`.

## Repeated tasks

Every few weeks, type `/rstaff:repeats`. Claude reads what you asked for in past
sessions, finds the tasks that came up three or more times, and proposes a new skill
or a change to one you have. It shows the evidence first and writes nothing until you
pick. `/rstaff:repeats 60 my-app` looks back 60 days in one project.

`pstack:reflect` looks at the current session only and improves the skills it used. Use
that after one session, and `/rstaff:repeats` across many.

What it can read depends on where it runs. On your own machine it reads that machine's
transcripts, which Claude Code deletes after 30 days by default (`cleanupPeriodDays`). In
a cloud session it reads your cloud sessions through the session tools, when the session
has them. Neither sees the other's sessions.

## Reports

The `report` skill loads when you ask for a report or a summary of results. It puts the
answer first on one screen: one chart if it helps, why, one doubt, and the decision you
need to make. Method, full tables and the rest are folded under Details.

Reports are in English by default. For one report, ask ("in Japanese") or type
`/rstaff:report ja`. For every report, put `Report language: Japanese` in your
`~/.claude/CLAUDE.md`, a repo's `CLAUDE.md` or its profile. A request beats the saved line.

A domain skill, such as one for a sport or a market, still decides the facts. `report`
sets the shape.

## What one feature run looks like

Say the feature is "invite links expire after 7 days" in a product repo that has
a profile (`profiles/<repo-dir>.md` — step 0, one-time per repo).

**`/rstaff-pm:interview invite link expiry`** — start with the rough idea. The
interviewer grills it, records falsifiers and cheapest tests, and shows you
proposed tickets before writing. After your explicit confirmation, the accepted
tickets are filed in the control repo's `var/store/backlog/<repo>.md`.

The backlog and the roadmaps live in the control repo's `var/store/` folder
(`var/store/backlog/<repo>.md`, `var/store/roadmaps/<repo>.md`): gitignored, never
committed or pushed, no PRs. `git stash -a`, `git clean -x` and `rm -rf var` remove
it, and so does `git stash -u` on a commit old enough not to ignore `var/`: never
run them in the control repo. guard-bash asks before `git stash -a` and
`rm -rf var` there. `migrate-store` also leaves a marker in the git dir,
so a lost store is detected and refused ("store lost", with the ways back).
Before each Bash call the store-snapshot hook copies a changed `var/store/` into
`<git dir>/rstaff-store-snapshots/`; the message's first way back is the command that copies the newest one back.
When a stash took the store, that stash is the next way back. Run
`git stash list --format='%H %gs'`. Find the entry that holds the store with
`git show --stat "<sha>^3" -- var/store`; keep the quotes, since zsh with
`extendedglob` reads `^` as a glob. A stash without untracked files prints
`fatal: bad revision`; go on to the next. Then run `git stash apply <sha>`.
Use the sha, not `stash@{N}`: other sessions share the stash list.
Apply may print "could not restore untracked files from stash" and exit
non-zero when `var/sessions/` was rewritten since; `var/store/` still comes back.
The store is re-seeded from the legacy copy when you delete both markers
and rerun `migrate-store`, the message's last way back. A home with no git dir
has only the in-tree marker, so there a removed `var/` is not detected. Every steward edit is journaled; revert one with
`node <rstaff-backlog>/scripts/lib-journal.js undo <id>` (the id is in the
steward's summary; `list` shows them).

A control repo from before this change keeps its tickets in a tracked
`backlog/` at the root. Move it once:

1. In the control repo, on `main`, pull as usual (`git pull`); nothing is deleted.
2. Reinstall the plugins (`install/install-apply.sh --install`, or
   `claude plugin update` for each rstaff plugin).
3. Still on `main` and pulled, run `node <rstaff>/scripts/lib-backlog.js migrate-store`
   (session start and `/rstaff:health` print the exact command until it has run).
   It refuses on any other branch, or when `backlog/` differs from the upstream.
   It copies `backlog/*.md` and any `roadmaps/*.md` into `var/store/` byte for byte,
   uncommitted edits included, adds `- touched:` dates from `git blame`, writes
   a marker into the git dir and then `var/store/.migrated` (the commit it copied
   from), and makes no commit, index or branch change.
   It refuses when `var/store/` already exists without that marker; a second run says
   "Already migrated".

After that, the tracked `backlog/` is a frozen legacy copy: edit `var/store/backlog/`.
Until the marker exists, the steward is silent and makes no edits, the backlog
commands refuse to write, `make backlog-check` fails with the command, and
`/rstaff:setup` refuses the control repo.

**`/rstaff-pm:spec invite link expiry`** — run in the product repo. The PM role
asks you *one question at a time*. Output: the control-repo spec
`$CTRL/var/specs/<repo>/invite-expiry.md` (never the product tree), one page,
with acceptance criteria written so a test can check them. **Be slow here.**

**`/pstack:poteto-mode`** — you type it, then give the task and point at the
spec. pstack drives the work. Its exit predicate includes the profile's verify
command: it iterates on the touched tests and runs the full verify command once
on the committed head before the PR.

**`/rstaff-engineer:review`, then decide.** It runs verify, then fresh `pstack:interrogate` adversaries try to break the
*whole* diff against the spec, and only findings a run proved survive. Each one
blocks (`review-severity.md`). The command records the round. If it blocks, fix the findings under
`/pstack:poteto-mode` and review again. If clean: the pstack run opens a PR
through its `opening-a-pr` playbook, you review it, and `/rstaff-engineer:land` merges on your go and
watches prod health. The merge is yours.

If review does not converge, the circuit breaker trips after **2 consecutive
whole-branch BLOCK verdicts** on the same repo+branch. It is **advisory**;
`reset --reason "<why>"` records the override and clears the streak. The
recommended step-back is **`/pstack:figure-it-out`**.

## Your role

| The system owns | You own |
|---|---|
| "Is the code correct?" (verify) | "Is this the right thing to build?" (spec answers) |
| "Does it match the spec?" (fresh review) | Starting the task (`/pstack:poteto-mode`) |
| Profile and backlog memory | Irreversible actions (merge, deploy, publish) |

The failure mode to guard against is **skipping the gates because the output
looks fine**. The gates are cheap (a review and a yes or no).

## Using Gemini

Gemini is called from Claude Code; Claude keeps the coordinator role.
`/rstaff-delegation:write <what> --to <path>` sends a Claude-collected brief to
the `gemini` adapter for human-readable prose. Claude writes the file only after
your approval.

Parallel work fans out through `pstack:swarm` or
`superpowers:dispatching-parallel-agents`, not an rstaff command.

Check `node plugins/rstaff-usage/scripts/usage.js --days 30` (or
`/rstaff-usage:spend`) to see captured use. Provider tokenizers, subscription
quota, and API billing stay separate and are never conflated.
