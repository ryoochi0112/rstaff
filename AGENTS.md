# rstaff — guidance for other coding agents

Use this file when you open this repo in a coding agent other than Claude Code.

- Follow [workflows/inner-loop.md](workflows/inner-loop.md) for a piece of work, and
  [workflows/work-record.md](workflows/work-record.md) when it is tracked.
- `make verify` is the quality gate and must pass. Never use `--no-verify`.
- rstaff's hooks run only in Claude Code, so nothing here stops you from making a
  mistake they would catch. Do not write secrets, and ask before destructive commands.
- You do not approve your own work. A fresh session or a person reviews it.
- Keep the diff to what the task needs.
- The human owns merge, deploy, publish and every other irreversible step.
- Conventions: `plugins/rstaff/rules/security.md` and `CLAUDE.md`.
