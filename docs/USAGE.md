# How to use the plugins

This page covers the Claude Code plugins. To decide what to work on and hand it over, start with the [workflows](../workflows/README.md).

## Review and merge a change

1. Do the work in whatever way suits it.
2. Type `/rstaff:review` on the branch. It runs the repo's check command, then a fresh session uses pstack's `interrogate` skill to try to break the change. Only findings a run proved count, and each one blocks.
3. If it blocks, fix the findings and review again. After **2 blocks in a row** on one branch it stops and recommends stepping back with `/pstack:figure-it-out`. You can override that with `reset --reason "<why>"`.
4. Open a pull request.
5. Type `/rstaff:land`. It merges only when the required checks pass, the last review passed on exactly this code, and you say yes.

Commands you type for pstack: `/pstack:poteto-mode` starts a larger engineering task. rstaff does not need it.

## The control repo and profiles

The control repo is a folder outside your projects where rstaff keeps review results. `RSTAFF_HOME` names it. Without one, they go to `~/.rstaff`. `/rstaff:health` prints the command that creates one.

A profile is optional. `profiles/<repo>.md` in the control repo names the check command when it is not `make verify`, and lists facts about the repo that a reviewer should know. Copy `plugins/rstaff/templates/profile.sample.md` to start one.

Everything under `var/` in the control repo is local and never committed. `git stash -a`, `git clean -x` and `rm -rf var` delete it.

## Reports

The `report` skill loads when you ask for a report or a summary of results. It puts the
answer first on one screen: one chart if it helps, why, one doubt, and the decision you
need to make. Method, full tables and the rest are folded under Details.

Reports are in English by default. For one report, ask ("in Japanese") or type
`/rstaff:report ja`. For every report, put `Report language: Japanese` in your
`~/.claude/CLAUDE.md`, a repo's `CLAUDE.md` or its profile. A request beats the saved line.

A domain skill, such as one for a sport or a market, still decides the facts. `report`
sets the shape.

## Model experiments

The `model-experiment` skill, in `rstaff-ds`, loads when you test whether a feature, a model or
a setting improves a prediction. It fixes the pass rule before the run, changes one thing,
saves the predictions, and records what was learned, also when the idea failed.

With your yes, it copies one script, `experiments.py`, into the project. The script keeps one
note for each experiment in `experiments/` and builds an overview of all of them. Add
`python3 experiments/experiments.py check` to the project's verify command: it fails when a
finished note has gaps, when an idea is kept without passing its checks, when the pass rule
changed after the start, or when the overview is out of date. It runs in CI without rstaff.

It cannot send a run to another machine. When the data is elsewhere, the skill gives you the
commit and the command to run there. For a prompt, LLM or agent change, use
`/rstaff-ai:experiment`.
