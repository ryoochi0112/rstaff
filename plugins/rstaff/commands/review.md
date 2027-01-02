---
description: Reviewer — run one review round on the current branch. Runs verify, has pstack:interrogate review the diff in a fresh subagent, and records the round for /rstaff:land. Enforces writer≠reviewer.
argument-hint: [base ref, optional]
allowed-tools: Agent, Task, Bash, Read, Grep, Glob
---

Run one **review round** on the current branch. The review itself is
`pstack:interrogate` in a fresh subagent; this command runs verify around it and
records the round, so `/rstaff:land` can read it. The author never
reviews in this context. Each `sh` block below is one Bash call: shell
variables do not carry over between calls.

0. **Check the breaker.** The round reviews and records the branch you are on;
   to review a PR, check it out first (`gh pr checkout <n>`). Use the product
   repo's directory name and branch.
   ```sh
   ROUNDS="${CLAUDE_PLUGIN_ROOT}/scripts/lib-review-rounds.js"
   node "$ROUNDS" status --repo <repo dir name> --branch <branch>
   ```
   If it reports
   `stepBackDue: true`, the breaker tripped and its step-back has not run.
   Stop before you spend a round, and say so: `record` refuses the next whole
   round until one of two things happens. Either the step-back runs: Read the
   installed pstack `SKILL.md` found as in step 3, with `<name>` =
   `figure-it-out`, and follow it. Then log its decision trail in one Bash
   call that starts with the `ROUNDS=` line above:
   `node "$ROUNDS" stepback --repo <repo> --branch <branch> --receipt <log>`,
   where `<log>` is its decision log under `$CTRL/var/audit/<repo>/`. Or a
   human overrides with the `reset --reason` block in step 6. With
   `tripped: true` and `stepBackDue: false`, the step-back ran; continue.

1. **Confirm the target.** Review the **product repo**, not the rstaff control
   repo, unless the review is of rstaff itself. If you cannot confirm that cwd is
   the product repo, warn and stop. Collect:
   - the diff: `git diff main...HEAD`, or `git diff $ARGUMENTS` when a base ref is given;
   - the spec: the request in the work record the branch or PR names, such as
     a tracker issue, and above all its **Done when**. With no record, use what
     the human asked for;
   - the control repo `$CTRL`: `$RSTAFF_HOME`, or the walk-up to
     `rstaff.json`, or `~/.rstaff`;
   - the profile `$CTRL/profiles/<repo>.md` and its verify command
     (when it names none, the check command in the project's own
     instruction file, and `make verify` when there is none either).

2. **Run verify on this head.** Run the verify command from step 1 once in the
   product repo. A non-zero exit is a P0 finding, and the verdict is block.

3. **Spawn one fresh reviewer.** Start one `general-purpose` subagent. Do not
   review in this context. Its brief: read the installed
   `~/.claude/plugins/cache/*/pstack/*/skills/<name>/SKILL.md` with `<name>` =
   `interrogate` (the pstack folder is the `installPath` of `pstack@…` in
   `~/.claude/plugins/installed_plugins.json`), and follow it on the diff.
   If pstack is not installed, stop and say so: `claude plugin marketplace add
   cursor/plugins && claude plugin install pstack@cursor-plugins`. Record nothing.
   The intent is the spec's acceptance criteria. Remove every adversary
   worktree before reporting.

4. **Relay and grade.** Relay the subagent's Output section verbatim. Grade
   each finding per `${CLAUDE_PLUGIN_ROOT}/rules/review-severity.md`, and add
   the verify P0 from step 2 if there is one. The verdict is `pass` only with
   no P0 and no P1.

5. **Record the round**, after the adversary worktrees are gone: a worktree
   left inside the product repo counts as a changed file and makes the PASS
   stale. Run it with cwd in the product repo, or add `--cwd <product repo>`.
   Replace both quoted angle-bracket values first: the goal from the spec's
   acceptance criteria, the why from the actual rounds and their findings.
   ```sh
   ROUNDS="${CLAUDE_PLUGIN_ROOT}/scripts/lib-review-rounds.js"
   node "$ROUNDS" record --repo <repo> --branch <branch> --mode whole \
     --verdict pass|block --p0 <n> --p1 <n> \
     --goal "<restate from the spec's acceptance criteria>" \
     --why "<name the single structural gap these rounds keep circling>"
   ```
   `--mode whole` is mandatory: only whole-branch rounds feed the streak. If
   `record` exits non-zero after it says the round was recorded, do not
   record again. Rerun `status` with the same filled `--goal` and `--why`.

6. **Close on the result.**
   - `tripped: true`: the closing output is the memo `record` printed, with
     Goal and Why filled from the spec and the rounds; never hand over the
     placeholder text. The step-back is `/pstack:figure-it-out`. Recommend a
     human decision with the memo's own lettered options. The next whole
     round is refused until the step-back's decision log is recorded with
     `stepback --receipt` (step 0) or a human runs the reset below.
   - `tripped: false` and `block`: fix the findings under `/pstack:poteto-mode`
     (the human types it), then run `/rstaff:review` again.
   - `pass`: the branch is clear for its PR and `/rstaff:land`.

   A human who wants another round past the breaker resets it. This is the
   explicit override:
   ```sh
   ROUNDS="${CLAUDE_PLUGIN_ROOT}/scripts/lib-review-rounds.js"
   node "$ROUNDS" reset --repo <repo> --branch <branch> --reason "<why>"
   ```
