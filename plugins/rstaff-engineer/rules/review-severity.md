# Review severity — P0 / P1 (the one blocking scale)

The single severity scale for code review. A `pstack:interrogate` review is graded
on it, and `/rstaff-engineer:secaudit` reports on it. Style, taste, and
nice-to-haves are not review findings.

- **P0 — must fix before merge.** Breaks in production, fails `make verify`,
  violates the spec (a missing or incorrect requirement), causes data
  loss/corruption, opens a security hole, or is a breaking change with no
  back-out.
- **P1 — should fix.** A real correctness / robustness / security risk that isn't
  strictly merge-blocking on its own, a missing test for new or changed
  behaviour, or a violated **MUST**-phrased preference. Genuine uncertainty about
  whether something is safe is itself a P1 — surface it, don't wave it through.

**Security findings map onto the same gate:** a **CRITICAL** security finding is a
**P0**; a **HIGH** is a **P1**. `/rstaff-engineer:secaudit` may rank CRITICAL/HIGH for emphasis,
but the merge gate it feeds is P0/P1.

## Grading a `pstack:interrogate` review

`pstack:interrogate` reports only findings that a run proved and that break the
intent. Give it the spec's acceptance criteria as the intent. A verified finding
then meets both conditions of the frozen contract below. Grade its output this
way:

- Every verified finding blocks. It is a **P0** when it matches the P0 list
  above, and a **P1** otherwise.
- The author never drops a verified finding. Only the human can accept one,
  by an explicit override at `/rstaff-engineer:land`.
- The verdict is `block` when interrogate reports one or more verified
  findings. It is `pass` when interrogate reports "no verified findings".

## The frozen contract

A finding may be **P0 or P1 only if BOTH** of these conditions hold:

- **(i)** it traces to the spec's acceptance criteria or the verify Definition
  of Done (DoD); **and**
- **(ii)** it is reachable in this repo's actual configuration.

A finding matching the P0/P1 security definitions above satisfies condition (i)
automatically. Condition (ii) reachability still applies.

Everything else a review finds is real output under `## Backlog (non-blocking)`,
one line per finding with a suggested ticket line. These out-of-contract
findings never block and never affect the verdict.

Normally, read reachability from the `## configuration facts` section of
`profiles/<repo>.md`. If that section is absent or silent on the point, a finding
may block only when the review cites repo evidence that the scenario is
reachable, such as a configured remote, a config file, or an actual code path.
Unproven reachability files to Backlog.

Apply the evidence rule symmetrically, as one discipline with the existing
unproven-"pre-existing" rule: calling something unreachable also requires repo
evidence. An unproven "not reachable here" claim is itself at least a **P1**; do
not drop it as unreachable.

Measured reason: in the analysed arc, review rounds 5–11 blocked on fork-clone
and multi-remote scenarios unreachable in a single-developer, one-remote repo.

A P0 — or any unresolved **in-contract** P1 the human hasn't explicitly
accepted — means **BLOCK**: not shippable. Out-of-contract findings never block.
Fix only in-contract findings under `/pstack:poteto-mode`, then re-review.
