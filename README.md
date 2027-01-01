# rstaff

## What you get

rstaff gives Claude Code three things: memory, security hooks, and human gates. Two peer plugins, `pstack` and `superpowers`, do the engineering.

* **Memory**: A control repo holds one profile per product repo. The profile records the verify, run, QA and ship commands. A hook shows the matching profile at session start. The control repo also holds the backlog and your experiment notes (`/rstaff:note`), unless you keep those on a private claude.ai page.

* **Security hooks**: One hook denies known hook-bypass commands. Another hook stops known secret formats from being written or sent.

* **Human gates**: A fresh-context reviewer checks every change. The author never approves its own work. Merge, deploy and publish need an explicit human go.

* **Engineering**: You start a non-trivial engineering task with `/pstack:poteto-mode`. The `superpowers` skills supply test-driven development and debugging discipline inside it.

Since 0.14.0 rstaff no longer ships its own engineering loop, colleague runner, or completion gate. See [CHANGELOG.md](CHANGELOG.md).

## What the gates guarantee, and what they do not

The threat model of the gates covers honest mistakes only. The gates catch an agent that takes an obvious shortcut. No hook checks that verify ran before a session stops. They do not resist an agent or a user that deliberately forges evidence, edits review state, or evades hooks. The bash deny is a policy guard, not a security boundary. Read [SECURITY.md](SECURITY.md) for details.

| Gate | Guarantees | Does not guarantee |
| :--- | :--- | :--- |
| Fresh review | `/rstaff-engineer:review` runs `pstack:interrogate` in a fresh context and records the round. Its adversaries keep only findings a run proved. The author never approves its own work. | That the review is correct. If the review is skipped, only the `/rstaff-engineer:land` tree-match check remains. |

## Install

One line per role. Each line adds the marketplace and installs the plugin.

| Role | What you get | Install command |
| :--- | :--- | :--- |
| PM | requirement/spec, falsifiable acceptance criteria, adversarial pass. | `claude plugin marketplace add ryoochi0112/rstaff && claude plugin install rstaff-pm@rstaff && claude plugin install rstaff-backlog@rstaff` |
| data scientist | notebook, clean re-run of the notebook in a fresh kernel, fresh analysis reviewer. | `claude plugin marketplace add ryoochi0112/rstaff && claude plugin install rstaff-ds@rstaff` |
| AI engineer | prompt/model/tool change, pre-registered experiment verdict, fresh adjudicator. | `claude plugin marketplace add obra/superpowers-marketplace && claude plugin marketplace add ryoochi0112/rstaff && claude plugin install rstaff-ai@rstaff` |
| engineer | code change driven by pstack, your verify command (for example `make verify`), fresh reviewer. | `claude plugin marketplace add obra/superpowers-marketplace && claude plugin marketplace add cursor/plugins && claude plugin marketplace add ryoochi0112/rstaff && claude plugin install rstaff-engineer@rstaff && claude plugin install rstaff-backlog@rstaff` |

Quick starts for each role follow.

## PM quick start

This path creates specs without superpowers. Install with the PM line in the table above.

Create control repo `acme` and start Claude Code:

```text
/rstaff:setup acme
```

```sh
export RSTAFF_HOME=~/rstaff-home
cd ~/rstaff-home && claude
```

Interview an idea and create a spec:

```text
/rstaff-pm:interview <idea>
/rstaff-pm:spec <TICKET-ID>
```

`/rstaff-pm:spec` writes the spec to `var/specs/acme/<slug>.md` in the control repo. The `var/` directory is gitignored, so git never tracks your specs. `/pstack:poteto-mode`, `/rstaff-engineer:review`, and the other engineer roles on this machine read specs there.

Nothing in the control repo needs a commit.

To check the tickets, run `/rstaff-backlog:ticket validate`. Fix an invalid ticket in `var/store/backlog/acme.md`. Close or re-prioritise a ticket with `/rstaff-backlog:ticket close <TICKET-ID> --resolution <text>` or `/rstaff-backlog:ticket set <TICKET-ID> --pri P1`.

## Backlog ticket format

Each ticket is a `## <ID>: <title>` section in `var/store/backlog/<repo>.md` with a `- field: value` line per field. `/rstaff-backlog:ticket validate` checks them.

| Field | Meaning |
|---|---|
| `status` | One of `open`, `in-progress`, `blocked`, `done`, `wontfix`. |
| `pri` | `P0`, `P1` or `P2`. |
| `route` | Where the work goes next: `spec`, `plan`, `experiment`, `build` or `none`. |
| `deps` | Ticket IDs that must finish first, or `-`. |
| `source` | `hand` or `interview`. |
| `filed` | The date it was filed, `YYYY-MM-DD`. |
| `falsifier` | What would show the ticket is unneeded. An `interview` ticket requires it. |
| `cheapest-test` | The cheapest check of the falsifier. An `interview` ticket requires it. |
| `links` | Related tickets or references, or `-`. |
| `context` | Why the ticket exists. Required and non-empty. |

Close a finished ticket with `/rstaff-backlog:ticket close <ID> --resolution <text>`. That sets `status: done` and adds a `resolution:` line. Use `--status wontfix` for a ticket you will not do. `/rstaff-engineer:land` names this step when the work came from a ticket.

## Data scientist quick start

This path gates analysis notebooks. Create the environment and start `claude`:

```sh
python3 -m venv .venv && . .venv/bin/activate && pip install nbconvert ipykernel
claude plugin marketplace add ryoochi0112/rstaff
claude plugin install rstaff@rstaff
claude plugin install rstaff-ds@rstaff
claude
```

Point setup at your analysis folder and start Claude Code:

```text
/rstaff:setup <analysis-path>
```

```sh
export RSTAFF_HOME=~/rstaff-home
cd <analysis-path> && claude
```

The gate (`rstaff:nbgate`) checks notebooks:
- **Run order:** cells have counts 1..N in order.
- **Fresh run:** notebooks run in a fresh kernel.

The gate needs `nbconvert` and `ipykernel`, which the first line above installs. If your Python lacks them and `uv` is on `PATH`, the gate runs that Python through `uv run`, which adds the two packages from uv's cache and leaves your environment and repo unchanged. Packages in your Python's environment stay importable, but ones installed with `pip install --user` do not.

Setup is optional for the gate. With no control repo, such as in a Claude Code cloud session, ask Claude to run the notebook gate; the `data-science` skill has the command.

`RSTAFF_NBGATE_PYTHON` sets Python (default `python3`). `RSTAFF_NBGATE_TIMEOUT` sets timeout in seconds (default 600). Skip notebooks using `.rstaff-nbignore` globs.

For a fresh-context review, run:

```text
/rstaff-ds:review <notebook>
```

To test whether a feature or a model improves a prediction, just ask. The `model-experiment` skill fixes the pass rule first and keeps a checked log of every try, failures included. See [Model experiments](docs/USAGE.md#model-experiments).

To try, copy `~/.claude/plugins/marketplaces/rstaff/plugins/rstaff-ds/samples/analysis` to a new directory, run `git init`, then `/rstaff:setup <that-dir>`.

## AI engineer quick start

This path tests prompts using your Claude login. Log in:

```sh
claude auth login
```

Install plugins and copy the sample task:

```sh
claude plugin marketplace add obra/superpowers-marketplace
claude plugin marketplace add ryoochi0112/rstaff
claude plugin install rstaff@rstaff
claude plugin install rstaff-ai@rstaff
cp -R ~/.claude/plugins/marketplaces/rstaff/plugins/rstaff-ai/samples/label-task <work-dir>
claude
```

Setup the work folder and start Claude Code:

```text
/rstaff:setup <work-dir>
```

```sh
export RSTAFF_HOME=~/rstaff-home
cd <work-dir> && claude
```

Run the experiment:

```text
/rstaff-ai:experiment --confirm
```

To score the current prompt alone, run `/rstaff-ai:eval`.

Keep these files for custom tasks: `cases.jsonl` (inputs/answers), `prompts/control.md` and `prompts/candidate.md` (prompts), `grade.js` (scorer), `run.js` (runner). Run `/rstaff:setup <work-dir>` again after swapping files.

## Engineer quick start

This path fixes failing tests. Log in:

```sh
claude auth login
```

Install plugins. Installing `rstaff-engineer` also installs `rstaff-pm`, `superpowers` and `pstack`.

```sh
claude plugin marketplace add obra/superpowers-marketplace
claude plugin marketplace add cursor/plugins
claude plugin marketplace add ryoochi0112/rstaff
claude plugin install rstaff@rstaff
claude plugin install rstaff-engineer@rstaff
claude plugin install rstaff-backlog@rstaff
```

Copy the sample and initialize git:

```sh
cp -R ~/.claude/plugins/marketplaces/rstaff/plugins/rstaff-engineer/samples/slugify <work-dir>
cd <work-dir>
git init && git add -A && git commit -m sample
claude
```

Setup the work folder and start Claude Code:

```text
/rstaff:setup <work-dir>
```

```sh
export RSTAFF_HOME=~/rstaff-home
cd <work-dir> && claude
```

Type `/pstack:poteto-mode` and ask for the task in `<work-dir>/TASK.md`. Then run the check:

```sh
make verify
```

Ask for a fresh review:

```text
/rstaff-engineer:review
```

It runs verify, has `pstack:interrogate` review the diff in a fresh subagent, and records the round. `/rstaff-engineer:land` merges only after a recorded PASS on the current tree.

## Recipes

| Task | Skill |
| :--- | :--- |
| Rough idea, no plan yet | `rstaff-pm:staffing` |
| Acceptance criteria unknown | `rstaff-pm:spec` |
| Open design space | `superpowers:brainstorming` |
| Types or API shape | `pstack:architect` |
| Bug or failing test | `superpowers:systematic-debugging` |
| Write the tests first | `superpowers:test-driven-development` |
| Parallel independent work | `pstack:swarm` |
| Compare several attempts | `pstack:arena` |
| Code review | `rstaff-engineer:review`, in a fresh context |
| Impact of a change | `pstack:blast-radius` |
| Understand code | `pstack:how` |
| Why a decision was made | `pstack:why` |
| Catch me up | `pstack:ketchup` |
| Retro or lessons | `pstack:reflect` |
| Same mistake again | `pstack:correct` |
| Docs prose | `pstack:technical-writing` |
| Say it in plain words | `pstack:bro` |
| Decide an agent, model or prompt change | `rstaff-ai:experiment` |
| Open a PR | `pstack:poteto-mode`, its `opening-a-pr` playbook |
| Merge, deploy, canary | `rstaff-engineer:land` |
| No row fits | `/rstaff-engineer:research`, typed by the human, to find a skill to adopt before building one |
| Non-trivial engineering | `/pstack:poteto-mode`, typed by the human |

The Skill tool refuses `pstack:` skills. Read `~/.claude/plugins/cache/*/pstack/*/skills/<name>/SKILL.md` and follow it.

## More

- [docs/index.md](docs/index.md) - The plain-words explainer (home page of the Pages site)
- [USAGE.md](docs/USAGE.md) - Full walkthrough of the role toolkit, also Gemini drafting
- [AUTONOMY.md](docs/AUTONOMY.md) - What a delegated run costs
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) - System architecture
- [ROLES.md](docs/ROLES.md) - The on-demand roles
- [SECURITY.md](SECURITY.md) - Security policy and threat model
- [CONTRIBUTING.md](CONTRIBUTING.md) - Guidelines for contributing
- [CHANGELOG.md](CHANGELOG.md) - History of changes
- [THIRD_PARTY.md](THIRD_PARTY.md) - Third party licenses and attributions
- [LICENSE](LICENSE) - MIT license terms

## License

MIT, copyright Ryo Ochi. Borrowed mechanisms are MIT-licensed and attributed in `THIRD_PARTY.md`.
