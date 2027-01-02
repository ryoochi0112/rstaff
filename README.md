# rstaff

rstaff connects deciding what is worth doing with getting it done, across the people, AI tools and tracker you already use.

It has two parts:

- **[Workflows](workflows/README.md)**: plain documents any AI tool or person can follow. The [Outer Loop](workflows/outer-loop.md) decides what is worth doing. The [Inner Loop](workflows/inner-loop.md) does one approved thing and proves it. One [work record](workflows/work-record.md) connects them. Nothing to install.
- **A plugin for Claude Code**: small, with safety hooks and a fresh review.

## Start with the workflows

**In Claude Code:** install the plugin below, open your project and type `/rstaff:prep`. It sets the project up in one step. [How that works](workflows/setups/claude-code.md).

With other tools, pick the setup closest to yours and follow it:

- [Grok + Linear + Claude Code](workflows/setups/grok-linear-claude-code.md)
- [Claude + Linear + Claude Code](workflows/setups/claude-linear-claude-code.md)

These are examples. Any tool can take either role, and any tracker can hold the record.

## Install the plugin

```sh
claude plugin marketplace add ryoochi0112/rstaff && claude plugin install rstaff@rstaff
```

Open a new Claude Code session, send one prompt, then run `/rstaff:health`. It checks that the hooks run and prints a fix for anything that is off.

`/rstaff:review` needs the `pstack` plugin:

```sh
claude plugin marketplace add cursor/plugins && claude plugin install pstack@cursor-plugins
```

**Updating from an older version?** Seven plugins are gone: `rstaff-engineer`, `rstaff-pm`, `rstaff-backlog`, `rstaff-delegation` and `rstaff-usage` in 0.21, `rstaff-ds` and `rstaff-ai` in 0.22. Follow the update steps in [CHANGELOG.md](CHANGELOG.md#0220---2027-01-02) in order, so that removing them does not remove the safety hooks.

## What the plugin does

| Part | What it does |
| :--- | :--- |
| `guard-bash` hook | Denies known ways to skip git checks, such as `--no-verify`. Asks before clearly destructive commands |
| `secret-scan` hook | Stops known secret formats from being written, run or sent |
| `guard-context` hook | Warns when a session gets very long. It never blocks |
| `/rstaff:prep` | Sets up a project: asks what it cannot find, shows you the text, and writes one short section on how work runs there |
| `/rstaff:review` | Runs your check command, has a fresh session try to break the change, and records the result |
| `/rstaff:land` | Merges a reviewed pull request after you say yes, then checks production |
| `/rstaff:health` | Shows whether all of this is running |
| `grilling` skill | Turns a vague request into a precise one, one question at a time |
| `report` skill | Puts the answer of a report on one screen |

The hooks catch honest mistakes. They are not a security boundary, and they do not stop someone who means to get around them. [SECURITY.md](SECURITY.md) says what each one does and does not do.

## More

- [docs/index.md](docs/index.md) - The plain-words explainer (home page of the Pages site)
- [USAGE.md](docs/USAGE.md) - Profiles, reviews and reports
- [naming.md](docs/naming.md) - When to add a command or skill, and how it gets its name
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) - How the plugin works
- [SECURITY.md](SECURITY.md) - Security policy and threat model
- [CONTRIBUTING.md](CONTRIBUTING.md) - Guidelines for contributing
- [CHANGELOG.md](CHANGELOG.md) - History of changes
- [THIRD_PARTY.md](THIRD_PARTY.md) - Third party licenses and attributions
- [LICENSE](LICENSE) - MIT license terms

## License

MIT, copyright Ryo Ochi. Borrowed mechanisms are MIT-licensed and attributed in `THIRD_PARTY.md`.
