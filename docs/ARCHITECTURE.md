# Architecture

rstaff is two things in one repo:

1. **Workflows** (`workflows/`): tool-neutral documents. Nothing executes them; people and AI tools read and follow them. They do not need the plugin.
2. **The plugin** (`plugins/rstaff/`): safety hooks, a fresh review and a few small skills for Claude Code.

Operator state lives in neither. It is in the **control repo**, the folder `RSTAFF_HOME` names, marked by `rstaff.json`.

```
rstaff/
  workflows/                           # Outer Loop, Inner Loop, work record, setups
  .claude-plugin/marketplace.json      # marketplace manifest → ./plugins/rstaff
  plugins/rstaff/                      # the plugin
    hooks/hooks.json + *.js            # guard-bash, secret-scan, guard-context
    commands/                          # prep, review, land, health
    skills/                            # grilling, report
    scripts/                           # prep, health, review rounds, hook bridge
    rules/                             # security, review-severity
    templates/                         # Makefile.sample, profile.sample.md
    evals/                             # skill behavior eval suites
  install/  maintainer/  test/  docs/

<control repo>/
  rstaff.json                          # the marker
  profiles/<repo>.md                   # optional: check command and facts per repo
  var/review-rounds/                   # recorded review rounds
  var/sessions/                        # the hook marker and long-session state
```

## The hooks

- **PreToolUse(Bash) → `guard-bash.js`** denies `--no-verify` and other known ways to skip git hooks, and asks before clearly destructive commands. It is a policy guard, not a security boundary; see `SECURITY.md`.
- **PreToolUse(Write|Edit|MultiEdit|Bash) + UserPromptSubmit → `secret-scan.js`** blocks known secret formats from being written, run or sent.
- **UserPromptSubmit → `guard-context.js`** warns when a session gets very long, once per size. `RSTAFF_CONTEXT_WARN` and `RSTAFF_CONTEXT_INSIST` set the sizes in tokens; `RSTAFF_CONTEXT_CEILING=off` turns the warning off. It also writes the marker that tells `/rstaff:health` the hooks run.

No hook adds text to an ordinary session or chooses a skill for you.

### Where the hooks run from
It depends on how the marketplace was added:

- **From GitHub:** from the plugin cache, `~/.claude/plugins/cache/rstaff/rstaff/<version>/`. The cache is keyed by **version**, so a change goes live only after a version bump and an update.
- **From a local folder:** from that folder. A pull or an edit there goes live in the next session, with no update and no version bump. Switching that folder to another branch switches the hooks too. Hooks that run through the bridge below are the exception: they come from the cache and need the update.

With a source checkout at hand, `/rstaff:health` shows which one applies as `installed copy current`, and replays the guard tests against the copy that runs.

A plugin that left rstaff stays installed after an update, but Claude Code stops loading it once the marketplace is refreshed or the local folder no longer has it. `/rstaff:health` lists it as `retired rstaff plugins`, with the commands that remove it and keep `rstaff`.

**When a policy blocks plugin hooks.** A managed `allowManagedHooksOnly` stops every
plugin hook, so no rstaff guard runs. Some organizations' managed hooks run the hooks in
`settings.json`. There, one entry per event calls `plugins/rstaff/scripts/hook-bridge.js`,
which runs what the installed `hooks.json` declares for that event. The entry
finds the installed copy through the plugin registry (it needs `jq`) and lists no tools, so a version bump needs no edit
unless it adds a new event, which health then reports.
`/rstaff:health` reports the policy as `hook policy`; `hook-bridge.js check` prints the block
to add. The human adds it; nothing in rstaff writes hooks into settings. An event the
managed hook does not forward stays off.

Pinned by `test/hook-delivery.test.js`: every module in `plugins/rstaff/hooks/` must be
wired in `hooks.json`, and its commands must never anchor on the working tree.

## The control repo
`lib.js → resolveHome` looks at `$RSTAFF_HOME`, then walks up from the current folder for an `rstaff.json`, then uses `~/.rstaff`.

This repo carries no `rstaff.json`, so a clone holds only code. `install/install-apply.sh --install` keeps an
`RSTAFF_HOME` that already points at a control repo. `/rstaff:health` finds the source checkout through the registered `rstaff`
marketplace when that is a local folder (`scripts/source-root.js`).

**Cloud sessions.** Plugins synced from a claude.ai account sit in
`~/.claude/plugins/synced/<account>/`, with no marketplace and no install registry.
There `/rstaff:health` asks for neither, reads the hook marker from
`~/.rstaff/var/sessions/`, and names fixes for the cloud environment's settings
instead of a shell profile (`scripts/cloud.js`). A control repo is optional there.

## Setting up a project
`/rstaff:prep` writes one section into a project's instruction file, between `rstaff:prep` markers that carry a version. Claude finds the facts and drafts the text; `scripts/prep.js` picks the file and does the write. The script refuses when the markers are damaged or the file changed since it was shown, and it never changes a byte outside the markers.

## Review and merge
`/rstaff:review` runs the repo's check command, then pstack's `interrogate` in a fresh context, graded by `rules/review-severity.md`. `scripts/lib-review-rounds.js` records each round with a hash of the reviewed tree. `/rstaff:land` refuses to merge unless the last round passed on the tree being merged. Two blocks in a row trip a breaker that asks for a step back.

pstack is not a declared dependency. A missing dependency stops a plugin from loading, and that would turn off the safety hooks too. `/rstaff:review` stops and says so when pstack is missing, and `/rstaff:health` warns.

## The `make verify` contract
A repo that uses `/rstaff:review` has one command that runs its type checks, lint and
tests. It is the only signal that a code change is done. `make verify` is the
default; a profile can name another. A starter `Makefile` is at `plugins/rstaff/templates/Makefile.sample`. No hook enforces it.

## Maintaining the skills

`test/maintainer/skill-conventions.test.js` pins `maintainer/lib-skill-lint.js`:
F1–F5 cover frontmatter and file structure, S1–S2 cover skill layout and the pinned
roster, and R1–R5 cover cross-references. When lint goes red, fix the artifact or consciously
edit the pinned list in `lib-skill-lint.js`. Never loosen a check to make a violation disappear.

Skill evals live in `plugins/<owner>/evals/<name>-{trigger,compliance}/<case>/case.yaml`. They are paid model runs, outside `make verify`.
`make evals` runs them on a dependency-free copy of each plugin, and results land in `var/evals/<plugin>/<ts>/`. The knobs are
`SKILL=<name>`, `CASE=<glob>` (needs `SKILL`), `RUNS=<n>`, `KEEP_TEMP=<any non-empty value>` and `COMPETITORS=off`.
Trigger cases run beside the competitor set a real install has: every plugin in the marketplace, every peer a
manifest lists in `dependencies`, and every peer a case names in a `sibling:` tag, which today is `superpowers`. A peer missing from the plugin cache fails the run before any agent starts.
`make evals-changed` runs the suites of the skills the branch touches.

## Status (v0.23.0)
- **Workflows:** first version, with a Grok + Linear + Claude Code setup in use and a Claude setup not yet tried. Each setup page lists what has been tried.
- **Plugin:** reduced from eight plugins to three in 0.21.0 and to one in 0.22.0. [v0.8-retirement.md](v0.8-retirement.md) says what left and why.
