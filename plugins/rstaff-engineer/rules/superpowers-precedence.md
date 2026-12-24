# Superpowers composition

The engineer and AI role plugins require superpowers for generic engineering
disciplines. rstaff owns the control-repo memory, the security hooks, and the
human gates.

## Required disciplines

- TDD: `superpowers:test-driven-development`
- Debugging: `superpowers:systematic-debugging`
- Done-claims: `superpowers:verification-before-completion`
- Review feedback: `superpowers:receiving-code-review`
- Divergent design: `superpowers:brainstorming`

## Precedence under rstaff (superpowers says HOW, rstaff says WHERE)

When a repo has an rstaff profile, or work runs under rstaff's role commands
(`/rstaff-pm:spec /rstaff-engineer:review /rstaff-engineer:qa /rstaff-engineer:land`):

- **Artifacts: control repo only.** Never write superpowers' artifact paths
  (`docs/superpowers/**` design docs, `.superpowers/sdd/**` progress ledgers)
  into a product repo. Specs and run state live at `$CTRL/var/specs/…`. rstaff
  writes zero process artifacts into product repos; that rule outranks any
  skill's default save location.
- **Design gate:** an accepted `/rstaff-pm:spec` **is** the approved design —
  superpowers' brainstorming hard-gate is satisfied by it; a mid-task redesign
  is a spec change → human decision.
- **Execution engine:** `/pstack:poteto-mode` drives the task (see
  `pstack-precedence.md`); `superpowers:subagent-driven-development` is fine
  inside it. rstaff ships no execution engine of its own.
- **Review & landing:** `/rstaff-engineer:review` (`pstack:interrogate` in a fresh
  context, graded per `review-severity.md`) supersedes `requesting-code-review`; pstack's `opening-a-pr` playbook + `/rstaff-engineer:land`
  supersede `finishing-a-development-branch`. Humans still make the merge/deploy call.

Outside that — ad-hoc work with no spec or profile — superpowers' own pipeline
(brainstorm → plan → SDD → finish) is fine as-is.
