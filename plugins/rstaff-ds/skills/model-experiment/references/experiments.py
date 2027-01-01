#!/usr/bin/env python3
"""Keep an honest log of model experiments: one note for each, and an overview made from them.

    python3 experiments/experiments.py new "<idea>"     create the next note
    python3 experiments/experiments.py start <number>   fix the pass rule, before the run
    python3 experiments/experiments.py build            check every note, and rebuild the overview
    python3 experiments/experiments.py check            the same check, but change nothing

Exit 0: all good. 1: a problem in the notes, listed. 2: wrong usage.
Copied from the model-experiment skill of rstaff. One file, standard library only, no network.
"""

import argparse
import hashlib
import re
import sys
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

FOLDER = Path(__file__).resolve().parent
START, END = "<!-- made by experiments.py -->", "<!-- end -->"
DECISIONS = {
    "baseline": "🏁 baseline",
    "running": "⏳ running",
    "keep": "✅ kept",
    "drop": "❌ dropped",
    "unclear": "❔ unclear",
    "invalid": "🚧 invalid test",
}
SCORES = ("score", "against", "gain")
FACTS = ("name", "date", "decision", "data", "tries", *SCORES, "check", "run", "predictions", "rule")
RULE, LESSON = "The rule, written before the run", "What we learned"

NOTE = f"""---
name: {{name}}
date: {{date}}
decision: running
data:
tries:
score:
against:
gain:
check:
run:
predictions:
rule:
---
# {{name}}

## The idea

<!-- What changes, and why it should help. Change one thing. -->

## {RULE}

<!-- What counts as better, and what happens if the result is unclear. Then run: start. A baseline needs no rule. -->

## {LESSON}

<!-- One or two sentences, also when it failed. Say what was measured and what is a guess. -->

## Details

<!-- Anything needed to repeat it. Totals and scores only, no rows of data. -->
"""

OVERVIEW = f"""# Where we are

<!-- The checks that an idea must pass to be kept, with commas between them. -->
<!-- checks: main -->
<!-- Is a higher or a lower score better? -->
<!-- better: higher -->

## Answer

## Why

## Doubt

## Next

## All experiments

{START}
{END}
"""


class Problem(Exception):
    """Something in the notes that a person has to fix."""


def read(path):
    try:
        return path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        raise Problem(f"{path.name}: not a UTF-8 text file.") from None
    except OSError as error:
        raise Problem(f"{path.name}: cannot be read ({error.strerror}).") from None


def write(path, text):
    with path.open("w", encoding="utf-8", newline="\n") as file:
        file.write(text)


def note_paths():
    """The notes in order of their number."""
    paths = [p for p in FOLDER.glob("*.md") if p.name[0] in "0123456789"]
    return sorted(paths, key=lambda p: (int(re.match(r"[0-9]+", p.name).group()), p.name))


def number_problems(paths):
    problems, seen = [], []
    for path in FOLDER.glob("*.md"):
        # A digit from another alphabet is a slip of the keyboard, and not a name that sorts.
        if path.name[0].isdigit() and not re.fullmatch(r"([0-9]{2}|[1-9][0-9]{2,})-[^|()<>\\]+\.md", path.name):
            problems.append(f"{path.name}: name it like 01-short-name.md.")
    for path in paths:
        number = int(re.match(r"[0-9]+", path.name).group())
        last = seen[-1] if seen else 0
        if number == last:
            problems.append(f"{path.name}: the number {number:02} is used by more than one note.")
        elif number > last + 1:
            missing = f"number {last + 1:02}" if number == last + 2 else f"numbers {last + 1:02} to {number - 1:02}"
            problems.append(f"{path.name}: there is no note with the {missing} before it. Is this file a note?")
        seen.append(number)
    return problems


def split(path):
    """The lines of facts, and the text below them."""
    parts = re.split(r"^---[ \t]*\n", read(path) + "\n", maxsplit=2, flags=re.M)
    if len(parts) != 3 or parts[0]:
        raise Problem(f"{path.name}: start with the facts between two lines of ---.")
    return parts[1].splitlines(), parts[2]


def without_hints(line, hidden):
    """The line without its HTML comments, and whether a comment is still open at its end."""
    kept = ""
    while line:
        if hidden:
            _, end, line = line.partition("-->")
            hidden = not end
        else:
            text, begin, line = line.partition("<!--")
            kept += text
            hidden = bool(begin)
    return kept, hidden


def section(body, title):
    """The text under a heading without hints, or None if there is no such heading.

    Inside a code block, a ## line is not a heading and a comment is not a hint.
    """
    found, inside, seen, fence, hidden = [], False, False, "", False
    for line in body.splitlines():
        if fence:
            if re.fullmatch(rf" {{0,3}}{fence[0]}{{{len(fence)},}}\s*", line):
                fence = ""
        else:
            line, hidden = without_hints(line, hidden)
            # Backticks that close on the same line are inline code.
            opened = re.match(r" {0,3}(`{3,}(?=[^`]*$)|~{3,})", line)
            if opened:
                fence = opened.group(1)
            elif re.match(r"#{1,2} ", line):
                inside = line.lstrip("#").strip() == title
                seen = seen or inside
                continue
        if inside:
            found.append(line.rstrip())
    return "\n".join(found).strip() if seen else None


def fingerprint(rule):
    return hashlib.sha256((rule or "").encode("utf-8")).hexdigest()[:8]


def as_number(text):
    try:
        value = Decimal(text)
    except InvalidOperation:
        return None
    return value if value.is_finite() and abs(value.adjusted()) < 100 else None


def rounding(value):
    """Half of the last digit that was written."""
    return Decimal(5).scaleb(value.as_tuple().exponent - 1)


def read_facts(path, lines):
    """The facts of one note, and what is wrong with how they are written."""
    note, problems = {"check": []}, []
    for line in filter(str.strip, lines):
        fact, _, value = (part.strip() for part in line.partition(":"))
        if fact not in FACTS:
            problems.append(f"unknown fact {fact!r}. Use: {', '.join(FACTS)}.")
        elif not value:
            continue
        elif fact != "check":
            if fact in note:
                problems.append(f"{fact} is written twice.")
            note[fact] = value
            if fact == "rule" and not re.fullmatch(r"[0-9a-f]{8}", value):
                problems.append("leave rule empty. The start command fills it in.")
        else:
            name, result = [part.strip() for part in f"{value}|".split("|")[:2]]
            if not name or result not in ("passed", "failed"):
                problems.append(f"write a check as: check: name | passed or failed | detail. Found {value!r}.")
            elif name in (known for known, _ in note["check"]):
                problems.append(f"the check {name!r} is written twice.")
            else:
                note["check"].append((name, result == "passed"))
    return note, problems


def score_problems(note, better):
    problems, values = [], {}
    for fact in SCORES:
        if fact in note:
            values[fact] = as_number(note[fact])
            if values[fact] is None:
                problems.append(f"{fact} must be a number, such as 0.70. Found {note[fact]!r}.")
    if problems or "gain" not in values:
        return problems
    if len(values) < 3:
        return ["a gain needs score and against."]
    gain = values["score"] - values["against"]
    gain = -gain if better == "lower" else gain
    if gain * values["gain"] < 0 or abs(gain - values["gain"]) > sum(map(rounding, values.values())):
        problems.append(f"the gain should be {gain:+}, because {better} is better. Found {note['gain']}.")
    return problems


def finished_problems(note, body, checks):
    decision = note["decision"]
    needed = ["data", "tries", "run", "predictions"]
    needed += {"baseline": ["score"], "keep": SCORES, "drop": [*SCORES, "check"]}.get(decision, [])
    problems = [f"a finished note needs {fact}." for fact in needed if not note.get(fact)]
    if re.match(r"none\b", note.get("predictions", ""), re.I) and not re.match(r"none: *\S", note["predictions"], re.I):
        problems.append("predictions: none needs a reason, such as none: the run stopped early.")
    if not section(body, LESSON):
        problems.append(f"write something under ## {LESSON}.")
    if decision != "baseline" and "rule" not in note:
        problems.append("it was never started. Run start before the experiment, so that the pass rule is fixed.")
    if decision == "keep":
        passed = dict(note["check"])
        problems += [f"it cannot be kept: the check {name!r} did not pass." for name in checks if not passed.get(name)]
    return problems


def read_note(path, checks, better):
    lines, body = split(path)
    note, problems = read_facts(path, lines)
    note["file"], note["number"] = path.name, re.match(r"[0-9]+", path.name).group()
    problems += [f"it needs {fact}." for fact in ("name", "date", "decision") if fact not in note]
    if "date" in note:
        try:
            if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", note["date"]):
                raise ValueError
            date.fromisoformat(note["date"])
        except ValueError:
            problems.append(f"date must be a real day, such as 2027-01-31. Found {note['date']!r}.")
    unscored = note.get("decision") in ("unclear", "invalid") and "score" not in note
    if "tries" in note and not re.fullmatch(r"0|[1-9][0-9]*" if unscored else r"[1-9][0-9]*", note["tries"]):
        problems.append(
            "tries must be a whole number above zero, or 0 for an unclear or invalid test that scored nothing. "
            f"Found {note['tries']!r}."
        )
    problems += score_problems(note, better)
    if "rule" in note and note["rule"] != fingerprint(section(body, RULE)):
        problems.append("the pass rule changed after the start. Restore it, or test the new rule in a new note.")
    if note.get("decision", "running") not in DECISIONS:
        problems.append(f"decision must be one of {', '.join(DECISIONS)}. Found {note['decision']!r}.")
    elif note.get("decision", "running") != "running":
        problems += finished_problems(note, body, checks)
    return note, [f"{path.name}: {problem}" for problem in problems]


def settings(text):
    """The required checks and the direction of the score, from the overview."""
    problems = []
    checks = re.findall(r"<!-- checks:(.*?)-->", text)
    names = [name.strip() for name in checks[0].split(",") if name.strip()] if len(checks) == 1 else []
    if not names:
        problems.append("README.md: name the checks an idea must pass, once, such as <!-- checks: main -->.")
    better = re.findall(r"<!-- better: *(higher|lower) *-->", text)
    if len(better) != 1:
        problems.append("README.md: say once which score is better: <!-- better: higher --> or <!-- better: lower -->.")
    if text.count(START) != 1 or text.count(END) != 1 or text.index(START) > text.index(END):
        problems.append(f"README.md: it needs one {START} and, below it, one {END}.")
    return names, better[0] if better else "higher", problems


def cell(text):
    return re.sub(r"([\\|\[\]])", r"\\\1", text).replace("<", "&lt;")


def tables(notes, checks):
    """All experiments, newest first, then how often each data set was used."""
    lines = ["| # | Idea | Data | Score | Gain | Checks | Tries | Decision |", "|---|---|---|---|---|---|---|---|"]
    for note in reversed(notes):
        results = dict(note["check"])
        shown = [*checks, *(name for name in results if name not in checks)] if results else []
        marks = ", ".join(f"{cell(name)} {'✅' if results.get(name) else '❌' if name in results else '–'}" for name in shown)
        facts = [cell(note.get(fact, "")) for fact in ("data", "score", "gain")]
        row = [note["number"], f"[{cell(note['name'])}]({note['file'].replace(' ', '%20')})", *facts, marks]
        lines.append(f"| {' | '.join([*row, note.get('tries', ''), DECISIONS[note['decision']]])} |")
    used = {}
    for note in notes:
        if note["decision"] != "running":
            used.setdefault(note["data"], []).append(int(note["tries"]))
    if used:
        lines += ["", "The more tries on the same data, the more likely that a gain is luck.", ""]
        lines += ["| Data | Experiments | Tries |", "|---|---|---|"]
        lines += [f"| {cell(data)} | {len(tries)} | {sum(tries)} |" for data, tries in sorted(used.items())]
    return "\n".join(lines)


def lacks_answer(text, notes):
    """True when something has finished, but the overview has an empty answer."""
    finished = any(note["decision"] != "running" for note in notes)
    return finished and not section(text, "Answer")


def make_overview():
    """The overview as it is and as it should be, and whether its answer is missing.

    Raises with every problem in the notes.
    """
    path = FOLDER / "README.md"
    if not path.exists():
        raise Problem("README.md: there is no overview yet. Create the first note with: new")
    text = read(path)
    checks, better, problems = settings(text)
    paths, notes = note_paths(), []
    problems += number_problems(paths)
    for one in paths:
        try:
            note, found = read_note(one, checks, better)
            notes.append(note)
            problems += found
        except Problem as problem:
            problems.append(str(problem))
    if problems:
        raise Problem("\n".join(problems))
    before, rest = text.split(START)
    made = f"{before}{START}\n{tables(notes, checks)}\n{END}{rest.split(END)[1]}"
    return path, text, made, lacks_answer(text, notes)


def new(idea):
    name = " ".join(idea.split())
    if not name:
        raise Problem("Give the idea a short name.")
    paths = note_paths()
    problems = number_problems(paths)
    if problems:
        raise Problem("\n".join(problems))
    number = int(re.match(r"[0-9]+", paths[-1].name).group()) + 1 if paths else 1
    slug = re.sub(r"[\W_]+", "-", name.lower()).strip("-")[:50].strip("-") or "experiment"
    path = FOLDER / f"{number:02}-{slug}.md"
    write(path, NOTE.format(name=name, date=date.today().isoformat()))
    if not (FOLDER / "README.md").exists():
        write(FOLDER / "README.md", OVERVIEW)
        print("Created README.md. Name the required checks there, and whether higher or lower is better.")
    print(f"Created {path.name}. Write the idea and the pass rule, then run: start {number}. A baseline needs neither.")


def start(number):
    paths = [p for p in note_paths() if int(re.match(r"[0-9]+", p.name).group()) == number]
    if len(paths) != 1:
        raise Problem(f"There are {len(paths)} notes with the number {number}.")
    path = paths[0]
    lines, body = split(path)
    note, problems = read_facts(path, lines)
    if problems:
        raise Problem("\n".join(f"{path.name}: {problem}" for problem in problems))
    if note.get("decision") != "running":
        raise Problem(f"{path.name}: only a note with the decision running can start.")
    rule = section(body, RULE)
    if not rule:
        raise Problem(f"{path.name}: write the pass rule under ## {RULE} first.")
    if section(body, LESSON) is None:
        raise Problem(f"{path.name}: ## {LESSON} is missing, or an open code block or comment above it hides it.")
    mark = fingerprint(rule)
    if note.get("rule", mark) != mark:
        raise Problem(f"{path.name}: the pass rule changed after the start. Restore it, or make a new note.")
    if "rule" not in note:
        kept = [line for line in lines if line.partition(":")[0].strip() != "rule"]
        write(path, "\n".join(["---", *kept, f"rule: {mark}", "---", body.rstrip("\n")]) + "\n")
    print(f"{path.name}: the pass rule is fixed ({mark}). Run build, commit the note and the code, then run the experiment.")


def build():
    path, old, made, unanswered = make_overview()
    if made != old:
        write(path, made)
    print("The notes are complete, and the tables are up to date.")
    if unanswered:
        print("README.md: now write what the experiments show under ## Answer. check fails without it.")


def check():
    _, old, made, unanswered = make_overview()
    if made != old:
        raise Problem("README.md: the tables are out of date. Run: build")
    if unanswered:
        raise Problem("README.md: write what the experiments show under ## Answer.")
    print("The notes are complete, and the tables are up to date.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("new", help="create the next note").add_argument("idea")
    commands.add_parser("start", help="fix the pass rule, before the run").add_argument("number", type=int)
    commands.add_parser("build", help="check every note, and rebuild the overview")
    commands.add_parser("check", help="check only, and change nothing")
    options = vars(parser.parse_args())
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="backslashreplace")
    try:
        globals()[options.pop("command")](**options)
    except Problem as problem:
        print(problem, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
