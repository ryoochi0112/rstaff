#!/usr/bin/env bash
# Skill-diff eval gate: `make evals SKILL=<s>` for every skill the branch touches, and
# `make evals SKILL=<s> CASE=<case>` for every eval case whose own files or invoked command it touches.
# A command maps to the cases whose prompt starts with it (/rstaff-pm:interview ...); a command
# no case invokes runs nothing. A file directly in a suite dir runs the whole suite; a gone case is skipped.
# Usage: make evals-changed, or maintainer/skill-diff-evals.sh [changed path ...].
# With no arguments it diffs HEAD against the real base, origin/<origin HEAD>.
# A skill whose directory and eval suites are both gone is a deletion and is skipped.
# A skill that exists with no suite is a coverage gap and fails. A failing suite stops the run.
set -u
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root" || exit 1

if [ "$#" -gt 0 ]; then
  changed_paths="$(printf '%s\n' "$@")"
else
  base="$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's@^origin/@@')"; base="${base:-main}"
  git rev-parse --verify --quiet "origin/$base" >/dev/null || { echo "UNRESOLVED BASE origin/$base: resolve it before opening the PR"; exit 1; }
  changed_paths="$(git diff --name-only --no-renames "origin/$base...HEAD")" || exit 1
fi

touched_skills="$(printf '%s\n' "$changed_paths" | sed -nE 's#^plugins/[^/]+/skills/([^/]+)(/.*)?$#\1#p' | sort -u)"
# One line per changed command or eval-case path: "run<TAB><skill><TAB><case glob>" or "note<TAB><text>".
case_targets="$(printf '%s\n' "$changed_paths" | node -e '
const fs = require("node:fs");
const cases = fs.globSync("plugins/*/evals/*/*/case.yaml").sort().map((file) => {
  const [, , , suite, dir] = file.split("/");
  const prompt = String(JSON.parse(fs.readFileSync(file, "utf8")).execution?.prompt ?? "");
  return { suite, name: `${suite}-${dir}`, head: prompt.trimStart().split(/\s/, 1)[0] };
});
const skillOf = (suite) => suite.replace(/-(trigger|compliance)$/, "");
for (const p of fs.readFileSync(0, "utf8").split("\n").filter(Boolean)) {
  const command = p.match(/^plugins\/([^/]+)\/commands\/([^/]+)\.md$/);
  if (command) {
    const name = `/${command[1]}:${command[2]}`;
    const hits = cases.filter((c) => c.head === name);
    if (!hits.length) console.log(`note\tNo eval case invokes ${name}: no evals run for it.`);
    for (const c of hits) console.log(`run\t${skillOf(c.suite)}\t${c.name}`);
    continue;
  }
  const evalPath = p.match(/^plugins\/([^/]+)\/evals\/([^/]+)\/([^/]+)(\/.*)?$/);
  if (!evalPath) continue;
  const [, plugin, suite, entry, rest] = evalPath;
  const dir = rest === undefined ? `plugins/${plugin}/evals/${suite}` : `plugins/${plugin}/evals/${suite}/${entry}`;
  if (!fs.existsSync(dir)) console.log(`note\tEval ${dir} is gone: deletion, skipped.`);
  else console.log(`run\t${skillOf(suite)}\t${rest === undefined ? `${suite}-*` : `${suite}-${entry}`}`);
}
')" || { echo "Could not map changed command and eval-case paths to eval cases. STOP; do not open the PR."; exit 1; }

if [ -z "$touched_skills" ] && [ -z "$case_targets" ]; then
  echo "No changed path under plugins/*/{skills,commands,evals}/**: no evals run."
  exit 0
fi
case_targets="$(printf '%s\n' "$case_targets" | sort -u)"

while IFS= read -r skill; do
  [ -n "$skill" ] || continue
  suite_exists=0
  skill_exists=0
  for plugin in plugins/*; do
    [ ! -d "$plugin/skills/$skill" ] || skill_exists=1
    if [ -d "$plugin/evals/$skill-trigger" ] || [ -d "$plugin/evals/$skill-compliance" ]; then
      suite_exists=1
    fi
  done
  if [ "$suite_exists" = 0 ]; then
    if [ "$skill_exists" = 0 ]; then
      echo "Skill $skill and its plugins/*/evals/$skill-{trigger,compliance} suite are both gone: deletion, skipped."
      continue
    fi
    echo "Skill $skill exists but has no plugins/*/evals/$skill-{trigger,compliance} suite: coverage gap. STOP; do not open the PR."
    exit 1
  fi
  make evals SKILL="$skill" </dev/null || { status=$?; echo "Skill eval gate failed for $skill. STOP; do not open the PR."; exit "$status"; }
done <<EOF
$touched_skills
EOF

# A skill already run whole above covers its cases.
while IFS="$(printf '\t')" read -r kind skill glob; do
  [ -n "$kind" ] || continue
  if [ "$kind" = note ]; then echo "$skill"; continue; fi
  ! printf '%s\n' "$touched_skills" | grep -qxF "$skill" || continue
  make evals SKILL="$skill" CASE="$glob" </dev/null || { status=$?; echo "Skill eval gate failed for $skill case $glob. STOP; do not open the PR."; exit "$status"; }
done <<EOF
$case_targets
EOF
