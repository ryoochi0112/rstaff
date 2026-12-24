# rstaff — external-agent routing guidance

rstaff supports two Codex modes:

1. **Interactive host:** when the human opens this repo in ChatGPT/Codex, use repository tests and gates directly. rstaff's hooks are Claude-hosted and do not run here.
2. **Delegated worker:** when Claude Code invokes `codex exec`, act only as the
   executor described below. Registered adapters live in
   `plugins/rstaff-delegation/scripts/delegate.js`.

## If you are an executor
Invoked when Claude Code runs `delegate.js codex execute` to implement one
task inside a given worktree. No rstaff command does this by default since
0.14.0. Hard expectations:
- Write **only inside the given worktree.** **codex** runs there in the
  workspace-write sandbox (`--approve-for-me -C <worktree>`): a command that
  asks to leave the sandbox goes to codex's automatic reviewer, never to a
  human. Never `danger-full-access` / `--dangerously-bypass-*`.
- `make verify` is the quality gate and must pass.
- You do **not** self-approve. External writers are always reviewed by fresh
  Claude. You never commit.
- Never bypass hooks; never `--no-verify`.
- Keep the diff surgical and on-scope to the task brief you were given.
- Return a compact status; put detailed evidence in the report file named by the
  brief. rstaff captures `codex exec --json` usage separately, so never dump the
  raw event stream into the report.

## Durable context
- rstaff is an **engineering** team. Per-repo operating context lives in the
  control repo's `profiles/<repo>.md` (verify/run/QA commands + focus); provisional
  engineering learnings in `LEARNINGS.md`. Company strategy is not part of rstaff
  (see `docs/ARCHITECTURE.md`).
- Conventions: `plugins/rstaff/rules/security.md`, `plugins/rstaff-engineer/rules/{testing,git-workflow}.md`.

## Install / wiring
- `codex exec` reads this file as project guidance.
- In delegated mode, Claude Code stays primary. The human owns irreversible
  decisions.
