---
name: model-experiment
description: Run one modelling experiment honestly and keep a log of all of them. Load when testing whether a feature, model, setting or data change improves a predictive model, when asked to improve a validation or leaderboard score, when setting up an experiment log for a modelling project or a Kaggle competition, or when asked what was already tried and which ideas worked — "try adding lag features", "does CatBoost help?", "improve our CV", "log this experiment", 「この特徴量を試して」. Do not load it for a change to a prompt, an LLM or an agent, for exploring or describing data without a model to improve, for a product A/B test, or to fix a bug in training code.
argument-hint: the idea to test
---

# Model experiment — fix the rule, change one thing, keep the note

Most ideas fail, and a few look good by luck. A note written before the run, and checked by a script, keeps both honest. If the repo has its own skill or rules for experiments, follow those where they differ.

Use without rstaff: nothing else is needed. Everything is in this file and in `references/experiments.py`.

## Set up, once for each project

`LOG` below is `python3 experiments/experiments.py`, run in the project's folder. If the project already keeps experiments in another form, stay with that form unless the user wants to change. Otherwise:

1. Ask the user before you add the log. Then copy this skill's `references/experiments.py` to `experiments/` in the project. It lives there so that CI can run it.
2. Agree with the user on the metric, the fixed validation split, the baseline and the checks that an idea must pass, with their limits. These are their decisions. If they want a proposal for a limit, take it from the spread over folds, seeds or time.
3. Run `LOG new "Simple baseline"`. In `experiments/README.md`, set `checks` and `better`.
4. Score the baseline and save its predictions. Fill in its facts and the lesson, set `decision: baseline`, and run `LOG build`. It needs no rule and no `start`. Then write where the project stands under `## Answer` in `experiments/README.md`, and run `LOG check`.
5. Add `python3 experiments/experiments.py check` to the project's verify command, and commit.

## Each experiment

1. **Look first.** Read the table in `experiments/README.md` and the notes on similar ideas. `dropped` means that it failed. `invalid test` means that the test was broken, so the idea is still open.
2. **Write the note.** `LOG new "<idea>"`. Say what changes, why it should help, and the pass rule: which checks, which limits, and what happens if only some checks pass. If one run tests several variants, or the data was used many times, the rule should ask for more. Fill in `data` and `against` now, and leave the results empty.
3. **Change one thing.** Write the code. Keep the split, the data and the seeds of the current best model, which is the one to beat. The code must save the predictions and work out each check.
4. **Fix the rule before anything is scored.** `LOG start <number>`, then `LOG build`. Commit the note and the code together, if you may commit here, so that `run` can name the commit.
5. **Run it, and save the predictions** for every validation row, also when the idea fails. Blending and later questions need them. Keep them where the project keeps data, not in Git unless its rules allow it.
6. **Doubt the result.** If it looks too good, look for leakage. If something in the test was broken, the decision is `invalid`, not `drop`.
7. **Fill in the facts, and decide by the rule** you wrote. Never edit the rule after `start`. A new rule needs a new note.
8. **Write what was learned** in one or two sentences, and say what is measured and what is a guess.
9. **Update the overview.** Run `LOG build`. Then read the answer, reasons, doubt and next steps in `experiments/README.md`, and change what is no longer true. The script cannot check that text against the tables. Finish with `LOG check` and a commit.
10. **After `keep`,** put the change into the best model. The next idea must beat that one. After `drop`, take the change out.

**If the data or the compute is elsewhere,** such as in a cloud session, stop after step 4. Give the user the commit and the exact command to run there, and leave the note at `running`. Never make up a score.

## The facts in a note

```text
name: Holiday feature
date: 2027-01-05
decision: keep
data: folds v1
tries: 3
score: 0.70
against: 0.68
gain: +0.02
check: home | passed | +0.02, needed +0.01
run: train.py at commit abc1234
predictions: private notebook "holiday" version 1, out_of_fold.csv
rule:
```

- `decision`: `baseline`, `running`, `keep`, `drop`, `unclear` or `invalid`.
- `data` names the split and its version. Write it the same way each time, because the script adds up the tries for each one.
- `tries` counts every variant that was scored, not only the best one. It is `0` only for an `unclear` or `invalid` test that scored nothing.
- `gain` is positive when the result is better, also when a lower score is better.
- `check` has one line for each check: `name | passed or failed | detail`. The project's own code decides whether it passed.
- `predictions` says where they are. If there are none, write `none: <reason>`.
- `rule` stays empty. `start` fills it in.

The script refuses a finished note with gaps, a `keep` without its checks, a rule that changed after `start`, and an overview that is out of date. When it refuses, fix what is true, and never adjust a fact to get past it. It cannot see whether you wrote the rule before the run, or erased `rule` and started again. The commit before the run is the proof.

<!-- with-rstaff -->
Write any report on the results in the shape of the `report` skill, and use its rules for short, clear text in the overview. For leakage and notebooks, follow the `data-science` skill. A lesson that helps outside this project can also go into `/rstaff:note`. To decide on a prompt, LLM or agent change, use `/rstaff-ai:experiment`.
<!-- /with-rstaff -->
