# Model experiment log: implementation plan

**Goal:** a `model-experiment` skill in `rstaff-ds`, with a checker script that a project copies in.
**Spec:** `docs/superpowers/specs/2027-01-01-model-experiment-design.md`
**Execution:** in one session, test-first, then one fresh review of the whole branch.

## Constraints

- One Python file, standard library only, Python 3.9 or later, no network.
- Public repository: made-up examples only, no project names or results.
- `make verify` is the only done signal.

## Decisions the spec left open

- The script lives in the skill's own folder, so the skill also works without the rest of rstaff.
- The overview names the score's direction, `<!-- better: higher -->` or `lower`. Without it, a gain with the
  wrong sign would pass.
- `keep` needs a score, the score it had to beat and a gain. `baseline` needs a score, and no pass rule.
- A gain may differ from the two scores by their rounding.
- Checks that are not in the required list are allowed and shown, and never block `keep`.
- Hints in a new note are HTML comments. A section with only a hint counts as empty.

## Review focus

1. Line endings from Windows, and non-English names: the overview stays stable and readable.
2. `|` or brackets in a name: the table does not break.
3. More than 99 notes: they sort by number, not by text.
4. A broken note next to good ones: `build` lists every problem and writes nothing.
5. A pass rule that holds a code block with a `##` line: a later edit is still caught.

## Tasks

1. **Checker.** `plugins/rstaff-ds/skills/model-experiment/references/experiments.py`, tests in
   `test/ds/experiments.test.js`. Commands `new`, `start`, `build`, `check`. Exit 0 is good, 1 is a problem in the
   notes, 2 is wrong usage. One test for each refusal in the spec and each line of the review focus.
2. **Skill.** `SKILL.md`, at most about one page, with trigger and compliance evals. Register it in the skill
   roster, the eval counts and the inventory. Document it in `docs/USAGE.md` and the README.
3. **Trial.** Made-up notes in the shape of a competition (three checks, higher is better) and of a forecast
   (one interval check, lower is better, many tries).
4. **Finish.** `make verify`, a fresh review, draft pull request.
