---
description: Ticket — file, close, re-prioritise, or validate a backlog ticket in one call (add, close, set, validate) without typing the path to lib-backlog.js.
argument-hint: add|close|set|validate [<TICKET-ID>] [--flags]
allowed-tools: Bash
---

Keep the backlog with one command: **$ARGUMENTS**

Choose the repo token in this order: the profile token for the current repo; else,
when inside a control repo with exactly one `var/store/backlog/*.md`, that file's name without
`.md`; else ask the human once. Pass it as `--repo <token>` unless `$ARGUMENTS`
already has `--repo`. The token names `var/store/backlog/<token>.md` in the control repo; it is
not a path.

Run the subcommand with the human's flags, adding `--repo`:

```sh
node "$(node "${CLAUDE_PLUGIN_ROOT}/scripts/locate.js" rstaff)/scripts/lib-backlog.js" <subcommand> ...
```

| Subcommand | Shape |
|---|---|
| `add` | `add --type <TYPE> --title <t> --pri P0\|P1\|P2 --route spec\|plan\|experiment\|build\|none --context <text>` |
| `close` | `close <ID> --resolution <text> [--status done\|wontfix]` (default `done`) |
| `set` | `set <ID> --pri <P0-P2> \| --status <open\|in-progress\|blocked> \| --route <route> \| --deps <ids> \| --links <refs>` |
| `validate` | `validate` |

Quote each value as one argument. Show the command's output verbatim. On a non-zero
exit, show its error and stop: the CLI writes nothing when the result would not
validate. Never edit `var/store/backlog/<token>.md` by hand to work around a refusal.
