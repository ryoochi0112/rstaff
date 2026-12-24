---
name: rstaff-verify
description: Run rstaff's project verification and record a passing receipt for the current Git working tree. Use for rstaff verify, completion gates, and final verification of code changes on projects with an rstaff profile or a Makefile verify target.
---

Run from the target Git checkout. Read the repository's verification instructions and confirm the configured command is appropriate for the task. The shared rstaff verifier resolves the control repo using `RSTAFF_HOME`, a parent with `rstaff.json`, or `~/.rstaff`. It uses that project's profile or the root Makefile's `verify` target.

Run `node` with the absolute path to `../../rstaff.js`, resolved relative to this skill's real file location, and the argument `verify`. If the Codex Stop hook supplied a complete command with its session ID, use that command to record the result for the active gate.

A pass requires both a zero exit from the project command and a receipt matching the current working tree. If the runner reports missing configuration, report that and use the repository's documented checks without claiming an rstaff pass. If tests change tracked or unignored files, inspect those changes and rerun on the intended tree. Report the result and any coverage gaps. A verification receipt is evidence of tests, not an independent review or approval to ship.
