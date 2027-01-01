# rstaff — contributor guide for Claude Code

rstaff connects deciding what is worth doing with getting it done. It is a set of
tool-neutral workflows plus three Claude Code plugins. This file tells Claude how
to work in this repository.

## Operating thesis
The workflows are the product. They are plain documents that work with any AI tool,
person or tracker. The plugins add safety hooks and a fresh review for Claude Code.
Keep context lean: no hook adds text to an ordinary session.

## Where things are
- `workflows/` — the Outer Loop, the Inner Loop, the work record, and setups for
  particular tools. Keep tool names out of everything except `setups/`.
- `plugins/rstaff` — the core: safety hooks, `/rstaff:review`, `/rstaff:land`,
  `/rstaff:health`, and the `grilling` and `report` skills.
- `plugins/rstaff-ds`, `plugins/rstaff-ai` — optional data-science and AI tools.

Generic engineering skills (TDD, debugging, brainstorming) come from the
`superpowers` peer plugin. `/rstaff:review` uses `pstack:interrogate` from the
`pstack` peer plugin.

## Non-negotiables
- **Writer is not reviewer.** `/rstaff:review` runs in a fresh context and records
  the round. The author never approves their own work.
- **One verify command is the only "done" signal for code.** Run `make verify`.
  Never bypass it; `--no-verify` is denied by the bash policy hook. Run it once
  on the committed head before opening a PR.
- **Humans decide.** Claude recommends and drafts. Merge, deploy, and publish
  need an explicit human go. Only the human approves a work record.
- **Surgical changes.** Touch only what the task needs; no drive-by refactors.
- **No new skill by default.** Add one only when real use shows that a workflow or
  an existing tool is not enough.

## Conventions
Read the relevant file in `plugins/*/rules/` before changing behavior:
`security.md`, `review-severity.md`, `evaluation.md`, `experiment.md`.

Work test-first: write a failing test at a stable seam, watch it fail, then
write the code. After a new test passes, delete the guarded line once and
confirm the test goes red.

Tracked work lives in Linear. When the human says "take ROY-12", follow
`workflows/inner-loop.md` and `workflows/work-record.md`.
