---
description: Release Manager — merge an approved PR, watch the deploy, and verify production health (canary). Human-gated before the merge. Follows the PR.
argument-hint: [PR number] [prod-url]
allowed-tools: Bash, Read, Grep, Glob, Skill
---

Act as the **Release Manager** and land the change to production. (Adapted from
gstack `land-and-deploy` + `canary`.) This is **outward-facing and hard to
reverse** — gate it on explicit human confirmation.

### 1. Identify the PR
From `$ARGUMENTS`, else the PR for the current branch (`gh pr view --json number,title,url,mergeStateStatus`).

### 2. Pre-merge gate (refuse to merge if any fails)
- **CI green:** Run `gh pr checks <n> --required --json name,state,bucket,link`.
  - REFUSE and stop when any condition below holds. Never reach this step's AskUserQuestion merge prompt or run `gh pr merge` on refusal.
    - The command fails (non-zero without JSON), prints no rows, or its stderr contains "no required checks reported".
      Print exactly: `no required checks reported — the branch has no ruleset; refusing`
    - Any row has `bucket` `fail` or `cancel`.
    - Any row has `bucket` `pending` (`gh` exits 8). Do not use `--watch` or wait.
  - On refusal, print `/rstaff-engineer:land: refusing to merge <owner/repo>#<n>.`
    Then print `Required check "<name>" is <BUCKET> — <link>` for each non-passing row, using values from `gh`'s output.
    `<BUCKET>` is the row's `bucket` in capitals (`FAIL`, `CANCEL`, `PENDING`), not its `state`.
    Then print this fixed line:
    `Fix the failure and push; do not override. If the runner is at fault, the operator edits the ruleset in repo settings — I will not do that.`
    Golden refusal sample (spec §3 AC5):
    ```text
    /rstaff-engineer:land: refusing to merge ryoochi0112/rstaff#2.
    Required check "make check (plugin verify)" is FAIL — https://github.com/ryoochi0112/rstaff/actions/runs/38160040753/job/114531166218
    Fix the failure and push; do not override. If the runner is at fault, the operator edits the ruleset in repo settings — I will not do that.
    ```
  - An explicit human override does NOT apply to this bullet, unlike the review-status bullet below.
    The only override is editing the ruleset in GitHub repo settings.
  - Proceed to the next bullet only when at least one required check exists and every row's `bucket` is `pass`.
- **Reviewed:** From the PR checkout, run:
  ```sh
  node "$(node "${CLAUDE_PLUGIN_ROOT}/scripts/locate.js" rstaff)/scripts/lib-review-rounds.js" status \
    --repo <repo> --branch <branch> --cwd "$(git rev-parse --show-toplevel)"
  ```
  Proceed only when `reviewed.verdict` is `pass` and `reviewed.current` is
  `true`; treat `current: null` exactly like `false`. Otherwise STOP, print
  `reviewed.reason` and every path in `reviewed.moved` as "these files changed
  after the PASS", then recommend `/rstaff-engineer:review`, which runs and
  records a fresh review round. An explicit human override may
  still proceed (for example, the human replies `override review`); then continue to the next bullet.
- **No conflicts:** Run `gh pr view <n> --json mergeable,mergeStateStatus`.
  Proceed only when `mergeable` is `MERGEABLE`. Otherwise refuse and stop: print
  `/rstaff-engineer:land: refusing to merge <owner/repo>#<n>.` and then
  `Mergeable is <mergeable> (<mergeStateStatus>) — resolve it and push.`
  No override applies, and no merge prompt is shown.
- **Merge flags:** Run `gh repo view --json viewerDefaultMergeMethod`. It names the merge
  method GitHub preselects for you in this repo. Map it to one flag:
  `MERGE` → `--merge`, `SQUASH` → `--squash`, `REBASE` → `--rebase`.
  Then add `--delete-branch`. The result is `<merge flags>`, for example
  `--merge --delete-branch`. The question below and step 3 both quote it unchanged.
  On any other output, refuse and stop: print
  `/rstaff-engineer:land: refusing to merge <owner/repo>#<n>.` and then
  `No default merge method reported (<output>) — merge by hand.`
- Then **confirm with the human** before merging. When every gate above passed, or the
  review gate was overridden, your reply is the readiness table, then the question
  `Merge <owner/repo>#<n> with <merge flags>?` as the single line after it.
  Then end your turn; the human answers in chat. Do not use AskUserQuestion here, because its
  dialog hides the table. For example, when every gate passed on a repo whose default
  merge method is `SQUASH`:

  Readiness for acme/shop#57 — fix(cart): round totals

  | Gate      | State | Source |
  |-----------|-------|--------|
  | CI        | PASS  | gh pr checks --required: 2/2 pass (build, test) |
  | Review    | PASS  | lib-review-rounds status: verdict pass, current true |
  | Verify    | PASS  | covered by the current review PASS (`/rstaff-engineer:review` ran verify on this head) |
  | Mergeable | PASS  | gh pr view: MERGEABLE, CLEAN |

  Merge acme/shop#57 with --squash --delete-branch?

  - Keep the four rows in this order. Copy each state and source from that gate's own
    output above; never infer a state.
  - When the review gate was overridden, the `Review` and `Verify` states both name what
    `status` reported: `NOT CURRENT (overridden)` for a `pass` verdict that is not current,
    `BLOCK (overridden)` for a `block` verdict, and `NO REVIEW (overridden)` when no
    verdict is recorded. The `Verify` source reads
    `no current review PASS, so make verify is unconfirmed`.

  Merge only on an explicit yes. Do not merge autonomously — merging to the default
  branch / triggering a deploy is the kind of irreversible action that needs an explicit go.

### 3. Merge
`gh pr merge <n> <merge flags>`, with the same `<merge flags>` the question named.
Run it once per `/rstaff-engineer:land` run. Never run it again, re-queue it, or change its flags.
If it exits non-zero, run `gh pr view <n> --json state,mergeCommit` once and print its output.
That output decides; run no other check of the merge state.
- `state` is `MERGED`: the merge landed. Continue to step 4 with `mergeCommit.oid`.
- Any other state: print the merge error verbatim and stop. Run no further command.

### 4. Watch the deploy
If merge triggers a deploy workflow, watch it: `gh run watch <deploy-run-id>` (or
the run for the merge commit). If deployment is via a platform/command configured
for the repo, run it and capture status. If there's no deploy step, say so.

### 5. Canary — verify production health
Against the prod URL (arg or configured): hit the health endpoint + key pages;
watch for 5xx, console errors, and obvious regressions (use the same browser
capability as `/rstaff-engineer:qa` if a URL is given). Compare error rate to baseline if available.

### 6. Record + report
On healthy deploy, refresh the eng cockpit cache
when `BACKLOG_ROOT=$(node "${CLAUDE_PLUGIN_ROOT}/scripts/locate.js" rstaff-backlog)`
resolves, run `node "$BACKLOG_ROOT/scripts/cockpit.js" --write`; skip the cache refresh
when the backlog plugin is absent. Report:
merged commit, deploy status, health verdict.
**Close the originating ticket.** When the merged PR completed a backlog ticket
and its body had no `Closes <ID>` line for the steward to act on, say so and give
the close command: `/rstaff-backlog:ticket close <ID> --resolution <PR URL>`
(sets `status: done`). A progress PR leaves the ticket open.
**If health checks fail, surface it loudly and recommend rollback** — do not call
it shipped.
