# Loop brakes (always-follow)

## When the human challenges the effort

If the human questions the effort — “why is this taking so long?”, “what are you
doing?”, “what are you trying for?”, or “なんでこんなに時間かかってるの” — STOP.
The only valid response is stop + status + lettered options. Never
explain-and-resume. Do not continue until the human chooses an option.

Status must state where the work actually is, what has been verified with
receipts versus merely claimed, and what each remaining option will cost.
Evidence for this hard stop is in `docs/research/efficiency-harness-260827.md` §1:
the measured arc ran 13 review rounds across 9 sessions (~28h wall), never
shipped; the user challenged twice, and the loop explained itself and resumed
building both times. Prose alone did not hold.

## Review circuit breaker

Track review state by repo+branch across sessions. The breaker trips at **2
consecutive whole-branch BLOCK verdicts** on the same repo+branch. A
whole-branch PASS or an explicit human override clears the streak.

`/rstaff-engineer:review` runs every review round and records it: it checks the
breaker, runs verify, has `pstack:interrogate` review the diff in a fresh
subagent, and records the verdict with the core `lib-review-rounds.js` CLI. A
review run any other way is not recorded, so `/rstaff-engineer:land` cannot see
it. The CLI's memo text is authoritative; do not restate the memo format here.
On a tripped breaker the step-back is `/pstack:figure-it-out`. `record` enforces
it: the next whole-branch round is refused until `stepback --receipt` logs the
step-back's decision log or `reset --reason` records the human override.

The CLI verbs:

- `status` reads the current counter state for a repo and branch.
- `record` appends a verdict and P0/P1 counts, updating the whole-branch streak.
- `stepback --receipt <log>` records the step-back's decision log, which must
  sit under `var/audit/<repo>/`, be newer than the last whole round, and hold
  the show-me-your-work header with at least one row.
- `reset --reason "<why>"` records the human override and clears the streak.

The breaker was advisory until the evidence showed it was ignored: 12 trips in
30 days and no figure-it-out run. Now `record` refuses the next whole round
until the step-back is logged or a human resets it. A 3rd round is still
possible after either. There is no PreToolUse guard; the gate lives in the CLI
that records the round.

Persist the state across session boundaries — that is the point. The measured
arc ran 13 rounds across 9 sessions precisely because nothing remembered across
them.
