# rstaff

rstaff connects deciding what is worth doing with getting it done, across the people, AI tools and tracker you already use.

It has two parts:

- **[Workflows](workflows/README.md)**: plain documents any AI tool or person can follow. The [Outer Loop](workflows/outer-loop.md) decides what is worth doing. The [Inner Loop](workflows/inner-loop.md) does one approved thing and proves it. One [work record](workflows/work-record.md) connects them. Nothing to install.
- **Plugins for Claude Code**: one small core plugin with safety hooks and a fresh review, plus two optional ones for data science and AI work.

## Start with the workflows

Pick the setup closest to yours and follow it:

- [Grok + Linear + Claude Code](workflows/setups/grok-linear-claude-code.md)
- [Claude + Linear + Claude Code](workflows/setups/claude-linear-claude-code.md)

These are examples. Any tool can take either role, and any tracker can hold the record.

## Install the plugins

| Plugin | What you get | Install command |
| :--- | :--- | :--- |
| `rstaff` | Safety hooks, `/rstaff:review`, `/rstaff:land`, `/rstaff:health`, and the `grilling` and `report` skills | `claude plugin marketplace add ryoochi0112/rstaff && claude plugin install rstaff@rstaff` |
| `rstaff-ds` | Notebook conventions, a fresh analysis reviewer, and a checked log of model experiments | `claude plugin marketplace add ryoochi0112/rstaff && claude plugin install rstaff-ds@rstaff` |
| `rstaff-ai` | Controlled experiments and scoring for prompt, model and tool changes | `claude plugin marketplace add obra/superpowers-marketplace && claude plugin marketplace add ryoochi0112/rstaff && claude plugin install rstaff-ai@rstaff` |

Open a new Claude Code session, send one prompt, then run `/rstaff:health`. It checks that the hooks run and prints a fix for anything that is off.

`/rstaff:review` needs the `pstack` plugin:

```sh
claude plugin marketplace add cursor/plugins && claude plugin install pstack@cursor-plugins
```

**Coming from 0.20 or older?** Five plugins are gone: `rstaff-engineer`, `rstaff-pm`, `rstaff-backlog`, `rstaff-delegation` and `rstaff-usage`. An installed copy keeps running its old hooks until you uninstall it. `/rstaff:health` names each one with the command. See [CHANGELOG.md](CHANGELOG.md).

## What the core plugin does

| Part | What it does |
| :--- | :--- |
| `guard-bash` hook | Denies known ways to skip git checks, such as `--no-verify`. Asks before clearly destructive commands |
| `secret-scan` hook | Stops known secret formats from being written, run or sent |
| `guard-context` hook | Warns when a session gets very long. It never blocks |
| `/rstaff:review` | Runs your check command, has a fresh session try to break the change, and records the result |
| `/rstaff:land` | Merges a reviewed pull request after you say yes, then checks production |
| `/rstaff:health` | Shows whether all of this is running |
| `grilling` skill | Turns a vague request into a precise one, one question at a time |
| `report` skill | Puts the answer of a report on one screen |

The hooks catch honest mistakes. They are not a security boundary, and they do not stop someone who means to get around them. [SECURITY.md](SECURITY.md) says what each one does and does not do.

## Data scientist quick start

Create the environment and install:

```sh
python3 -m venv .venv && . .venv/bin/activate && pip install nbconvert ipykernel
claude plugin marketplace add ryoochi0112/rstaff
claude plugin install rstaff-ds@rstaff
cd <analysis-path> && claude
```

Ask Claude to run the notebook gate. It checks two things:
- **Run order:** cells have counts 1..N in order.
- **Fresh run:** notebooks run in a fresh kernel, on a throwaway copy.

If your Python lacks `nbconvert` or `ipykernel` and `uv` is on `PATH`, the gate runs that Python through `uv run`, which adds the two packages from uv's cache and leaves your environment and repo unchanged. Packages in your Python's environment stay importable, but ones installed with `pip install --user` do not.

`RSTAFF_NBGATE_PYTHON` sets Python (default `python3`). `RSTAFF_NBGATE_TIMEOUT` sets the timeout in seconds (default 600). Skip notebooks with `.rstaff-nbignore` globs.

For a fresh-context review, run:

```text
/rstaff-ds:review <notebook>
```

To test whether a feature or a model improves a prediction, just ask. The `model-experiment` skill fixes the pass rule first and keeps a checked log of every try, failures included. See [Model experiments](docs/USAGE.md#model-experiments).

To try it, copy `~/.claude/plugins/marketplaces/rstaff/plugins/rstaff-ds/samples/analysis` to a new directory and run `git init` there.

## AI engineer quick start

This path tests prompts using your Claude login. Copy the sample task, and create a control repo: a folder outside your project where rstaff keeps profiles and results.

```sh
claude auth login
claude plugin marketplace add obra/superpowers-marketplace
claude plugin marketplace add ryoochi0112/rstaff
claude plugin install rstaff-ai@rstaff
cp -R ~/.claude/plugins/marketplaces/rstaff/plugins/rstaff-ai/samples/label-task <work-dir>
mkdir -p ~/rstaff-home/profiles && echo '{"rstaff":"control-repo"}' > ~/rstaff-home/rstaff.json
export RSTAFF_HOME=~/rstaff-home
```

Register the task in its profile. The profile is named after the work folder:

```sh
node ~/.claude/plugins/marketplaces/rstaff/plugins/rstaff-ai/scripts/adapter.js declare <work-dir> ~/rstaff-home/profiles/<work-dir-name>.md
```

Start Claude Code in the work folder and run the experiment:

```text
/rstaff-ai:experiment --confirm
```

To score the current prompt alone, run `/rstaff-ai:eval`.

For your own task, keep these files: `cases.jsonl` (inputs and answers), `prompts/control.md` and `prompts/candidate.md` (prompts), `grade.js` (scorer), `run.js` (runner) and `rstaff-adapter.json` (how to run them).

## More

- [docs/index.md](docs/index.md) - The plain-words explainer (home page of the Pages site)
- [USAGE.md](docs/USAGE.md) - Profiles, reviews, reports and model experiments
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) - How the plugins work
- [SECURITY.md](SECURITY.md) - Security policy and threat model
- [CONTRIBUTING.md](CONTRIBUTING.md) - Guidelines for contributing
- [CHANGELOG.md](CHANGELOG.md) - History of changes
- [THIRD_PARTY.md](THIRD_PARTY.md) - Third party licenses and attributions
- [LICENSE](LICENSE) - MIT license terms

## License

MIT, copyright Ryo Ochi. Borrowed mechanisms are MIT-licensed and attributed in `THIRD_PARTY.md`.
