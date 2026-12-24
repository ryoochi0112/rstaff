# pstack composition

The engineer plugin requires the `pstack` peer plugin (`pstack@cursor-plugins`).
pstack drives engineering tasks; rstaff supplies memory, security hooks, and the
human gates.

## pstack drives (pstack says HOW)

- Start any non-trivial engineering task with `/pstack:poteto-mode`. A human
  types it — the skill cannot be model-invoked.
- The superpowers disciplines (`superpowers-precedence.md`) still apply inside it.
- Stalled or looping: step back with `/pstack:figure-it-out`.

## rstaff sets the limits (rstaff says WHERE)

- **Merge, deploy, publish are the human's.** Use the `autopilot-stack` and
  `babysit` playbooks. Never `autopilot-full`. The `shipping` playbook runs only
  on an explicit human go in that message.
- **Opening a PR follows pstack's `opening-a-pr` playbook.** rstaff has no PR
  command of its own.
- **Exit predicate includes the profile's verify command.** Iterate on the
  touched tests. Run the full verify command ONCE on the committed head before
  opening the PR — not per task. A failure stops the PR.
- **Exit predicate includes the skill-diff eval gate in the control repo.** In
  the repo with `rstaff.json` at its root, when the branch diff touches
  `plugins/*/skills/**`, `plugins/*/commands/**` or `plugins/*/evals/**`, run
  `make evals-changed` once on the committed head
  before opening the PR. A nonzero exit stops the PR, like a failed verify. A repo
  without `rstaff.json` at its root skips this gate.
- **Decision logs and process files go to the control repo.** `decisions.tsv`
  and `.audit/*.tsv` are written to `$RSTAFF_HOME/var/audit/<repo>/<slug>.tsv`,
  never the product repo. A product PR carries no rstaff spec, task ledger, QA
  runbook or blocker note. A generated `verify-<app>` skill is product
  infrastructure and may be committed to the product repo.
- **Security hooks stay on.** guard-bash and the secret scan are never bypassed
  or disabled, whatever a playbook suggests.
- **A PR that completes a backlog ticket says `Closes <ID>` on its own line in
  the body**; a partial or progress PR does not. The backlog steward closes
  tickets from that line only.
- **Writer ≠ judge.** The agent that wrote a change never gives its verdict.
  `/rstaff-engineer:review` runs `pstack:interrogate` in a fresh context,
  grades it per `review-severity.md`, and records the round.
