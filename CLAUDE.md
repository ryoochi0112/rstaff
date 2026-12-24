# rstaff — contributor guide for Claude Code

rstaff is a set of Claude Code plugins that give a repo a small virtual
engineering team: on-demand roles (reviewer, QA, release, security, docs,
researcher) plus a few always-on memory and safety hooks. The `pstack` and
`superpowers` peer plugins do the engineering. This file tells Claude how
to work in this repository.

## Operating thesis
rstaff is memory, security hooks, and human gates; pstack and superpowers do the
engineering. Review always runs in a fresh context. Keep context lean.

## Plugin routing
Each plugin lives under `plugins/<name>/` with its own `.claude-plugin/plugin.json`.
Commands, skills, agents, hooks, and rules sit inside the plugin that owns them.

- `rstaff` — core: shared hooks and scripts.
- `rstaff-pm` — product-management commands (interview, backlog flow).
- `rstaff-engineer` — QA, land, security audit, research, and the engineering rules.
- `rstaff-delegation` — delegating work to external writers.
- `rstaff-ds`, `rstaff-ai` — data-science and AI workflow helpers.
- `rstaff-usage` — usage reporting.
- `rstaff-backlog` — the ticket backlog store and cockpit view.

Commands invoke skills; skills do not invoke each other. Generic engineering
disciplines (TDD, systematic debugging, verification before completion,
brainstorming) come from the `superpowers` peer plugin. Commands name
`superpowers:*` skills directly, so install that plugin alongside rstaff.
Engineering tasks are driven by the `pstack` peer plugin: a human starts one with
`/pstack:poteto-mode`. `plugins/rstaff-engineer/rules/pstack-precedence.md` sets
the limits.

## Non-negotiables
- **Writer is not reviewer.** `/rstaff-engineer:review` runs `pstack:interrogate`
  in a fresh context and records the round. The author never approves their own work.
- **One verify command is the only "done" signal for code.** Run `make verify`.
  Never bypass it; `--no-verify` is denied by the bash policy hook. Run it once
  on the committed head before opening a PR.
- **Humans decide.** Claude recommends and drafts. Merge, deploy, and publish
  need an explicit human go.
- **Surgical changes.** Touch only what the task needs; no drive-by refactors.
- **Context is finite.** Add capability deliberately, one vetted piece at a
  time. No persona sprawl, no bulk MCP imports.

## Conventions
Read the relevant file in `plugins/*/rules/` before changing behavior:
`security.md`, `testing.md`, `evaluation.md`, `review-severity.md`,
`git-workflow.md`, `surgical-changes.md`, `session-hygiene.md`,
`superpowers-precedence.md`, `pstack-precedence.md`, `loop-brakes.md`.

Work test-first: write a failing test at a stable seam, watch it fail, then
write the code. After a new test passes, delete the guarded line once and
confirm the test goes red.

## Using rstaff in another repo
Install the plugin (`/plugin marketplace add <path-to-this-repo>`, then
`/plugin install rstaff@rstaff`). Declare the repo's verify command (`make verify`
by default) in its profile so every role knows what "green" means. Run `/health` to
confirm the hooks are wired.
