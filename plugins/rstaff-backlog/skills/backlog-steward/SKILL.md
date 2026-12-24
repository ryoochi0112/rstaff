---
name: backlog-steward
description: Keep a repo's backlog in the order its goal needs — a roadmap of steps per repo, each ticket scored for impact, effort and what it unblocks, and ticket priorities that follow the roadmap — and prune it: close tickets a merged PR resolved, duplicates, stale tickets, and every ticket of a retired repo, each with a receipt. Load when the user asks what to work on next, which ticket matters most, to re-prioritise or reorder the backlog, to build or update a roadmap, to groom or tidy the tickets, or to prune or clean up the backlogs — "what should I do next?", "re-prioritise the backlog", "build a roadmap", "groom the backlog", "close the tickets that are already done or dead". Do not load it for a rough new idea to turn into tickets (use staffing), for filing or closing one named ticket, or for a question about code.
---

# Backlog steward — a roadmap per repo drives priority

Use without rstaff: learn the repo's goal once, score each open ticket (impact on the goal, effort, tickets it unblocks), order the tickets into steps with the current step first, and set each ticket's priority from its step. Close a ticket only with a receipt: the merged PR that resolved it, the retired repo, the ticket it duplicates, or how long it sat off the roadmap. Make only reversible edits, each recorded so it can be undone, then tell the user in one summary. Never ask the user to approve the roadmap or the order.

<!-- with-rstaff -->
`<CTRL>` is the control repo (`$RSTAFF_HOME`); run every command from it. `<repo>` is the token the user names, else the profile token for the current repo, else ask once; it names `var/store/backlog/<repo>.md`. `<B>` is `node "$(node <this skill's folder>/../../scripts/locate.js rstaff)/scripts/lib-backlog.js"`. `<R>` is `node <this skill's folder>/../../scripts/lib-roadmap.js`. `<P>` is `node <this skill's folder>/../../scripts/lib-prune.js`. `<J>` is `node <this skill's folder>/../../scripts/lib-journal.js`.

The backlog and roadmaps live in the control repo's gitignored `var/store/`: never commit, push, or open a PR for them, and never edit the frozen legacy `backlog/` at the root. Every write goes through `<B>`, `<R>` or `<P>`; `<R>` and `<P>` record each edit in the steward journal and print `undo: <command>` with its journal id. Each write re-checks the file right before writing and refuses with "changed since it was read" when another session wrote it meanwhile.

A roadmap request runs sections 1 to 7 for one repo. A prune request covers every `<CTRL>/var/store/backlog/<repo>.md` and runs sections 1, 5, 6 and 7 for each; it builds no roadmap and asks no goal.

## 1. Before any write

`<B> validate --repo <repo>` must exit 0: every write validates the whole file, so a malformed ticket refuses them all. If it fails, stop here for that repo, before any goal question, and name the errors in the summary. In a prune request, skip that repo and go on to the next.

## 2. The goal

Read `var/store/roadmaps/<repo>.md`. If it has a `- goal:` line, use it and never ask about the goal, unless the user asks to change it. Otherwise grill the goal: read the repo's README, profile and specs first, then ask one question per message and let each answer shape the next. Ask at least one question, even if only to confirm a one-line goal you propose, and never ask what those files already answer. Stop when the goal is one line a ticket can be scored against.

## 3. Score and place

List the tickets with `<B> list --repo <repo> --json`. Score every ticket that is not done or wontfix, features and engineering work on one scale:

- **impact** 1-5: how far the goal moves when it lands (5: the goal cannot be met without it).
- **effort** 1-5: 1 is under an hour, 5 is several sessions.
- **unblocks**: how many open tickets wait on it (their deps name it, or they cannot start before it).
- **kind**, from the title and context only: `feature` when it changes what the repo's users can do or see; `engineering` for everything else (tests, CI, tooling, refactors, evals, docs, process).

Group the work into steps. Each step is one outcome toward the goal that the user can judge yes or no. Order steps, and tickets inside a step, by high impact and unblocks and low effort. A ticket goes in a later step than every dependency that is not done. The current step holds at least five ready tickets (open, every dependency done), or every ready ticket in the backlog when there are fewer; when too few ready tickets serve the goal, add the ready ones closest to it. When the backlog has open tickets of both kinds, the steps hold at least one of each. Tickets that serve the goal least stay off the roadmap and take the rest pri.

## 4. Write the roadmap

Write the roadmap to a draft, `<CTRL>/var/steward/<repo>.roadmap.md`, in this shape, then store it with `<R> write --repo <repo> --from <draft>`; never write `var/store/roadmaps/<repo>.md` directly. Keep an existing goal and goal-source line as they are. `write` adds a `- since: <date>` line on the first write and keeps that date on every later one, whatever the draft says.

```markdown
# Roadmap — <repo>

- goal: <one line>
- goal-source: grill, <YYYY-MM-DD>
- pri-rule: current P0; next P1; rest P2
- stale-after: 30 days

## Step 1: <outcome>
- <ID> (<feature|engineering>, impact <1-5>, effort <1-5>, unblocks <n>): <one-line reason>
```

The current step is the first step that still holds a ticket that is not done or wontfix; the next step is the one after it that does. Each pri in the rule is P0, P1 or P2.

## 5. Prune

Every close goes through `<P> close` or `<P> apply`. They refuse a resolution that is not exactly one of the four receipts below and close through lib-backlog `close`; the receipt sets the status. Never close a ticket by hand or with `<B> close`.

Keep every line `<P>` prints, its `undo:` line included. A close refused because the file changed since it was read means another session is writing it: close nothing more there and name it in the summary.

1. **Repo status.** `<P> status` prints each repo's stored status and when a person last touched its backlog. A stored status (`active`, `parked` or `retired`) is final: never ask about that repo again. For an `unset` repo last touched more than 30 days ago, ask the user one question, one repo per message: is it parked (kept as is) or retired (every open ticket closes)? If the user already said so (for example "that repo is no longer developed since 2026-11-17"), do not ask. Store the answer with `<P> mark --repo <repo> --as parked|retired --date <date>`, where `<date>` is the `last touched` date `<P> status` printed for the repo (today if it printed none); do not ask for a date. If the user says the repo is still active, store `--as active` the same way so it is never asked again. Close nothing in that repo before the answer is stored.
2. **Merged PRs.** For each live ticket, search the repo's merged PRs for its ID (`gh pr list --repo <owner/name> --state merged --search <ID>`). `<owner/name>` comes from `git -C <path> remote get-url origin`, with `<path>` from the `**Repo:**` line of `profiles/<repo>.md`; without a profile or remote, skip this step for the repo and say so in the summary. A PR resolves the ticket only when it names the ID and delivers what the ticket asks. Close: `<P> close <ID> --repo <repo> --resolution <PR URL>` (status done; `<P>` asks gh that the PR is merged).
3. **Duplicates.** Two live tickets that ask for the same outcome, not just the same topic: keep the one on the roadmap, else the one with more context, and run `<P> close <other ID> --repo <repo> --resolution "duplicate of <kept ID>"`. The kept ticket gains a link.
4. **Retired and stale.** `<P> check --repo <repo>` lists every live ticket of a retired repo (`repo retired <date>`) and every stale ticket of an active one (`no roadmap step since <date>`: open or blocked, in no roadmap step, untouched by a person past `stale-after`; "touched" is the ticket's `- touched:` date, which `<B> close|set` and an undo write, else its `filed` date, but never earlier than the roadmap's `since` date or the day the ticket last left a roadmap step, which `<R> write` and an undo record in the roadmap's `off-roadmap` header). A stale ticket that still serves the goal belongs in a roadmap step: place it and rerun `check`. Then `<P> apply --repo <repo>` makes every listed close. A parked repo, or one without a sound roadmap or a `since` date, gets no stale pass.

## 6. Apply

1. For a roadmap request: `<R> check --repo <repo>`. Fix every problem and warning it names in the draft, store it again with `<R> write`, and rerun until it prints `problems: none` and `warnings: none`. The one-kind warning may stay only when the backlog has no open ticket of the other kind.
2. If the repo has a roadmap that is not parked or retired: `<R> apply --repo <repo>`. It sets each pri through lib-backlog `set` and prints each change as `<ID> <from> → <to>`. Never edit a ticket line by hand.
3. `<B> validate --repo <repo>` must exit 0. If it fails, revert this run's edits with each `undo:` command printed in sections 4 to 6, newest first, and name the failure in the summary.

Nothing is committed: the journal is the record. When neither file changed, that is success with nothing to undo.

## 7. Summary

At most six lines for one repo: the goal, the current step with its first three tickets, how many pri values changed, closes by receipt kind, the journal ids to revert them (`<J> undo <id>`; `<J> list --repo <repo>` lists them), and any file or step skipped. A prune over all repos gives one line per repo: closes by kind (merged PR, retired, duplicate, stale), the journal id or why it was skipped. Ask nothing: no approval of the roadmap, the order, a close, or a plan.
<!-- /with-rstaff -->
