# Naming commands and skills

rstaff is the staff of a small restaurant. Names come from the kitchen, so each one helps you remember the others.

## Rules

1. **One short word.** At most six letters, easy to type and to say.
2. **From the kitchen,** and it should fit what the command does without an explanation. If you have to explain it twice, change it.
3. **Fun name, plain description.** The description starts with what the command does, in words a newcomer would search for.
4. **Plain names where it is serious.** Anything that cannot be undone, or that you need when something is broken, says exactly what it does.
5. **Never a built-in name** of Claude Code. `maintainer/builtin-names.json` lists them.
6. **Rename only for a good reason.** People remember names. A rename goes in the changelog.
7. **A reserved name is not a plan.** Build a command only when real use shows that what exists is not enough.

A good name gets someone to try a command once. They come back because it saved them time.

## In use

| Name | What it does | Why this name |
|---|---|---|
| `prep` | Sets up or updates a project's instructions | What a kitchen does before service |
| `review` | Has a fresh session try to break a change | Plain: it guards quality |
| `land` | Merges a reviewed pull request after your yes | Plain: it cannot be undone |
| `health` | Shows whether the hooks run | Plain: you need it when something is broken |
| `report` | Puts an answer on one screen | Older than these rules |
| `grilling` | Turns a vague request into a precise one | Older than these rules, and over six letters |

## Reserved

| Name | For | Until then |
|---|---|---|
| `order` | Turning an idea into a ticket | The section `prep` writes, and `grilling` |
| `cook` | Doing an approved ticket | The section `prep` writes, and pstack's `poteto-mode` |
| `menu` | Planning and managing the roadmap | The tracker's own projects and milestones |
| `taste`, `serve`, `grill` | Nothing yet; they fit the theme | |

## Adding one

When you build a command from the reserved list, move its row to "In use". If it changes how work runs in a project, add a line to the template in `plugins/rstaff/commands/prep.md`, so people get it the next time they run `prep`. The section is marked and versioned, so that update never touches their own text.
