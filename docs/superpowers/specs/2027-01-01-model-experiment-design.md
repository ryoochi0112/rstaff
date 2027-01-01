# Model experiment log: short design

Status: approved by the owner on 2027-01-01.

## Why

Modelling projects of different kinds follow nearly the same steps, but each keeps its own skill and its own
log, and a new project has to copy them. Written rules alone are also skipped, such as saving the predictions
of every experiment.

**Goal:** any modelling repo can run an experiment, keep an honest note of it and show where it stands, from
a cloud session or a laptop.

**Not goals:** sending runs from the cloud to another machine, tracking servers, choosing a project's metric
or pass rule, submitting to Kaggle, and prompt or agent experiments (`/rstaff-ai:experiment` does those).

**It has failed if** a note takes longer to write than it saves, or the log says "kept" when a required check
did not pass.

## Approaches

| Approach | Trade-off |
|---|---|
| **Skill plus checker (chosen by the owner)** | Catches missed steps. One script to maintain. |
| Skill only | Quicker, but nothing catches a skipped step. |
| A ready-made Kaggle plugin or a tracking server | More features, but Kaggle only or one more service, and far more to learn. |

## What the user gets

1. **A skill, `model-experiment`, in `rstaff-ds`.** It loads when someone tests a feature, model or setting, or
   asks to improve a score. Its steps: search earlier notes, write the idea and the pass rule, change one
   thing, run, save the predictions, decide, write what was learned, update the overview. A repo's own
   skill and rules win where they differ.
2. **A script, `experiments.py`, copied into the project** at `experiments/experiments.py`. The skill copies it
   once, with the owner's yes. It must live in the repo because CI there has no rstaff. It is one file, uses
   only the Python standard library (3.9 or later) and never uses the network.

| Command | Does |
|---|---|
| `new "<idea>"` | Creates the next numbered note, with the decision `running` |
| `start <number>` | Records a fingerprint of the pass rule. Run it before the experiment. |
| `build` | Checks every note, then rebuilds the overview |
| `check` | Changes nothing. Fails if a note is wrong or the overview is out of date. For `make verify`. |

## A note

```text
---
name: Holiday feature
date: 2027-01-05
decision: keep
data: folds v1
tries: 1
score: 0.70
against: 0.68
gain: +0.02
check: home | passed | +0.02, needed +0.01
run: train.py at commit abc1234
predictions: private notebook "holiday" version 1, out_of_fold.csv
rule: 3f9a1c22
---
```

Below the facts: the idea, the pass rule, what we learned, and details. The numbers above are made up.

- **Decisions:** `baseline`, `running`, `keep`, `drop`, `unclear`, and `invalid`. `invalid` means that the test was
  broken, so the idea is still open.
- **`gain`** is positive when the result is better, also for a score where lower is better.
- **`tries`** counts every variant scored in that run. It is 0 only for an `unclear` or `invalid` test that scored
  nothing.
- **`predictions`** says where they are, never what they contain. `none: <reason>` is allowed.
- **The required checks** are named once in the overview: `<!-- checks: home, later -->`. The project's own
  code decides whether each one passed.

## What the checker refuses

- a finished note without `data`, `tries`, `run`, `predictions` or a lesson
- `keep` or `drop` without the scores, and `drop` without a check, so that the evidence stays
- an empty answer in the overview once an experiment has finished
- `keep` when a required check is missing or did not pass
- a pass rule that changed after `start`, or a finished note that was never started, except a baseline
- unknown facts, unknown decisions, gaps in the numbers, and a `gain` that does not match the scores
- an overview that does not match the notes

The fingerprint catches a later edit. It cannot prove that the rule came before the run, so the skill also
commits the note before running.

## The overview

`experiments/README.md` starts with a hand-written answer, reasons and doubt, in the shape of the `report`
skill. The script fills two tables below it: all experiments, newest first, and the number of tries for
each data set. Charts stay with the project.

## Calls made for the owner to check

- **No migration.** Existing notes and logs stay as they are. New competitions and forecasts start with this.
  A project can switch at its next experiment.
- **`/rstaff:note` stays** for lessons that matter outside one project.
- **Tables only.** Projects measure different things, so one shared chart could mislead.

## Done means

- Tests cover each refusal and each command, and each fails when its guard is removed.
- `make verify` passes, and trigger and compliance evals exist for the skill, as for the others.
- A trial on made-up notes shaped like a competition and a forecast gives a correct overview.
- One draft pull request. The owner merges and releases.

Follow-ups, in the projects' own repositories: point their own skills to this one.
