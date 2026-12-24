# rstaff control-repo Makefile.
# (Product repos get their own Makefile from plugins/rstaff/templates/Makefile.sample.)
# Company strategy + its doc-check gate live in a separate repository.

.PHONY: verify check install health test evals evals-changed ablate backlog-check core-only e2e-install public-tree release

# Machine load. Several sessions and reviewers share one machine, and each used
# to start its own full suite with one test process per core. Two limits keep it cool:
# - maintainer/verify-slot.js lets one `make verify` / `make test` run at a time; the rest
#   wait in line. The slot belongs to this make process and frees itself when make exits.
#   RSTAFF_VERIFY_SLOT=off skips it.
# - TEST_JOBS caps the test processes of that one run (`make verify TEST_JOBS=8` to raise).
TEST_JOBS ?= 4

# The full test suite under test/** (node:test, zero deps): core, per-layer, maintainer and hook contract tests.
test:
	@node maintainer/verify-slot.js $$PPID || true
	@node --test --test-concurrency=$(TEST_JOBS) 'test/**/*.test.js'
	@node maintainer/verify-slot.js --release $$PPID || true

# Validate the plugin itself, in spec order: manifests (strict x7) + hook syntax -> leak scan
# (first, so a red CI log shows its <file>:<line> <term> lines) -> every test
# (inventory, builtin-names and vendored tests run here) -> core alone -> skill lint -> static
# health.
verify:
	@node maintainer/verify-slot.js $$PPID || true
	@bash install/install-apply.sh >/dev/null && echo "✅ plugin verify passed"
	@node maintainer/leak-scan.js $(if $(wildcard rstaff.json),,--all)
	@echo "→ full test suite (test/**: core, per-layer, maintainer and hook contract tests)" && node --test --test-concurrency=$(TEST_JOBS) 'test/**/*.test.js'
	@$(MAKE) --no-print-directory core-only
	@node maintainer/lib-skill-lint.js
	@node plugins/rstaff/scripts/health.js --static
	@node maintainer/verify-slot.js --release $$PPID || true

# AC6': the core test subset must pass with ONLY plugins/rstaff present. Copy core and
# test/core/ into a fresh temp tree (no sibling plugins, no maintainer/) and run it there with
# RSTAFF_CORE_ROOT pointing at the copy; a core test that reaches a sibling or maintainer/
# fails to resolve it. CLAUDE_CONFIG_DIR and HOME point at empty dirs so locate() cannot
# see the operator's installed plugins registry. The temp tree is removed on any exit.
core-only:
	@tmp=$$(cd "$$(mktemp -d "$${TMPDIR:-/tmp}/rstaff-core-only.XXXXXX")" && pwd -P) && trap 'rm -rf "$$tmp"' EXIT && \
	mkdir -p "$$tmp/plugins" "$$tmp/test" && cp -R plugins/rstaff "$$tmp/plugins/rstaff" && cp -R test/core "$$tmp/test/core" && \
	mkdir -p "$$tmp/claude-config" "$$tmp/home" && \
	echo "→ core-only subset" && cd "$$tmp" && RSTAFF_CORE_ROOT="$$tmp/plugins/rstaff" CLAUDE_CONFIG_DIR="$$tmp/claude-config" HOME="$$tmp/home" USERPROFILE="$$tmp/home" node --test --test-concurrency=$(TEST_JOBS) 'test/core/**/*.test.js'

# Validate the live backlog store of the resolved control repo ($$RSTAFF_HOME, else
# the nearest rstaff.json); deliberately outside verify.
backlog-check:
	@node plugins/rstaff/scripts/lib-backlog.js validate

# Full machine diagnosis (is the cockpit actually wired up on THIS machine?).
health:
	@node plugins/rstaff/scripts/health.js

# Everything (CI runs this).
check: verify

unexport OUT
public-tree:
	@node maintainer/build-public-tree.js --out $(call shellquote,$(value OUT)) --verify

install:
	@bash install/install-apply.sh

# Take merged plugin changes live, one step per run: open the version-bump PR, then after
# its merge reinstall. make release [VERSION=X.Y.Z] (default: patch +1). Only a VERSION
# typed on the make command line counts; an exported shell VERSION is someone else's.
unexport VERSION
release:
	@node maintainer/release.js --home $(call shellquote,$(CURDIR))$(if $(filter command line,$(origin VERSION)), --version $(call shellquote,$(value VERSION)))

# POSIX single-quote escaping for a value that reaches the shell: close the quote, emit an
# escaped quote, reopen. Wrapping a value in bare '' is NOT quoting — a ' inside the value
# closes the wrapper and everything after it is parsed as shell.
shellquote = '$(subst ','\'',$(1))'

# Online skill evals (paid model runs, outside offline verify).
# make evals [SKILL=<s>] [CASE=<glob>] [RUNS=<n>] [KEEP_TEMP=<any non-empty, even 0>] [COMPETITORS=off]
# maintainer/run-evals.js evaluates a dependency-free copy of each owning plugin. Trigger
# cases run beside the competitor set (marketplace plugins + declared peers) unless
# COMPETITORS=off; a competitor missing from the plugin cache fails the run before it starts:
# SKILL selects owners and the <s>-* case glob, else every eval plugin runs; it fails on an
# unknown skill or the first failed plugin. Empty value = unset. Any recipe failure makes
# make itself exit 2 (the runner keeps the exact code). Native cases pin per-mode runs and
# subject budgets; 0.6 preserves trigger 2/3 and compliance 3/5 majorities; Haiku judges.
# Injection stages: $(value X) stops make expanding payloads such as $(shell ...) in the
# recipe; shellquote escapes quotes before shell parsing. unexport is needed too: GNU Make
# 3.81 exports command-line variables to the recipe environment and expands them while doing
# so, so SKILL='$(shell ...)' would run even though the recipe never reads it. make -n
# builds no recipe environment and cannot see this, so
# test/maintainer/skill-evals-coverage.test.js runs real make with a stub claude.
unexport SKILL CASE RUNS KEEP_TEMP COMPETITORS
evals:
	@node "$(dir $(lastword $(MAKEFILE_LIST)))maintainer/run-evals.js" --skill $(call shellquote,$(value SKILL)) --case $(call shellquote,$(value CASE)) --runs $(call shellquote,$(value RUNS)) --keep-temp $(call shellquote,$(value KEEP_TEMP)) --competitors $(call shellquote,$(value COMPETITORS))

# The skill-diff eval gate run before a PR opens (pstack-precedence.md): make evals for
# each skill under plugins/*/skills/** that the branch diff against origin's base touches,
# and for each eval case the diff touches directly or through the command its prompt invokes.
evals-changed:
	@bash "$(dir $(lastword $(MAKEFILE_LIST)))maintainer/skill-diff-evals.sh"

# Online body ablation; deliberately outside verify.
ablate:
	@node "$(dir $(lastword $(MAKEFILE_LIST)))maintainer/ablate/ablate.js" --skill $(call shellquote,$(value SKILL))

# Online install check (network + claude CLI); deliberately outside verify.
e2e-install:
	bash maintainer/e2e-install.sh
