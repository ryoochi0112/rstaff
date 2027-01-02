# Adding and naming commands and skills

First decide whether it should exist. The name comes last.

## Before you build one

1. **What real moment showed it is needed?** An idea that sounds useful is not enough.
2. **Can you say its job in one sentence, without "and"?** If not, it may be two.
3. **Does something already do it?** Look at the section `prep` writes, the other commands, the tracker, and peer plugins.
4. **When would you remove it?** For example, when nobody has used it for a month.

A plugin has at most eight commands and skills. Past that, adding one means removing or merging one.

## One job, one theme

Each job gets its own plugin, and each plugin names its skills from one theme. The theme tells you which job you are in.

| Plugin | Job | Theme |
|---|---|---|
| `rstaff` | Deciding on work and getting it done | Restaurant kitchen |

- **The plugin name stays plain.** It says the job, such as `rstaff-qa`. Only the skills inside it follow the theme.
- **Two jobs never share a theme,** and a plugin never mixes two.
- **Pick the theme when you build the first skill,** and add a row above. Look for one with enough words for the job that people already know.
- **A new job passes the four questions too.** One skill does not need a plugin of its own.

## Rules for a name

1. **One short word.** At most six letters, easy to type and to say.
2. **From the theme of its plugin,** and it should fit what the command does without an explanation. If you have to explain it twice, change it.
3. **Fun name, plain description.** The description starts with what the command does, in words a newcomer would search for.
4. **Plain names where it is serious, in every plugin.** Anything that guards quality, that cannot be undone, or that you need when something is broken, says exactly what it does.
5. **Never a built-in name** of Claude Code. `maintainer/builtin-names.json` lists them.
6. **Rename only for a good reason.** People remember names. A rename goes in the changelog.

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

## Ideas

Nothing here is promised. A name is settled when the command is built, because only then is its job clear.

| Name | For | Until then |
|---|---|---|
| `order` | Turning an idea into a ticket | The section `prep` writes, and `grilling` |
| `cook` | Doing an approved ticket | The section `prep` writes, and pstack's `poteto-mode` |
| `menu` | Planning the roadmap | The tracker's own projects and milestones |

## Adding one

Add a row to "In use", and remove its idea if it had one. If the command changes how work runs in a project, add a line to the template in `plugins/rstaff/commands/prep.md`, so people get it the next time they run `prep`. The section is marked and versioned, so that update never touches their own text.
