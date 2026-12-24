# Git workflow rules (always-follow)

> Seeded/adapted from ECC `rules/common/git-workflow.md`.

- Never commit directly to the default branch when a change is non-trivial — branch first.
- **Control-repo state is not code.** `var/store/backlog/*.md` and `var/store/roadmaps/*.md`
  are local files (gitignored): edit them, run `make backlog-check`, and stop — no
  commit, no push, no PR. The `backlog-steward` skill edits them without asking and
  journals each edit for undo (`lib-journal.js undo <id>`). The tracked `backlog/` at the
  root is a frozen legacy copy: never edit it. Edits confined to `profiles/*.md` are trivial by definition:
  run `make backlog-check`, commit on the default branch, push; no branch, no PR.
- Commit/push only when the human asks, or when the pstack run opens its PR (`pstack-precedence.md`).
- Small, atomic commits with clear messages; no force-push to shared branches.
- Run `make verify` before committing. Never `--no-verify`.
- PRs: include what changed, why, how it was verified, and any follow-ups.
