---
name: rstaff-dispatch
description: Preview or launch rstaff feature dispatch from existing task ledgers, using isolated Git worktrees, Codex workers and local checkpoints. Use when the user asks to dispatch one or more planned rstaff features.
---

Resolve the absolute path to `../../rstaff.js` from this skill's real file location. From the primary product checkout, use `node <entry> dispatch <slug> [<slug> ...]` to preview up to three features. Specs and ledgers must already exist in the rstaff control repo. Confirm the target, slugs, and review policy before starting a live run.

Add `--run` only when the user authorizes model sessions and local checkpoint commits for those features. Keep the ledger's cross-provider review route by default. Add `--codex-review` only when the user explicitly opts into a fresh Codex reviewer on the same task; the checkpoint records that choice. Use the host's normal approval flow for the isolated worktrees and control files. The dispatcher stops at a local review handoff.

Report the per-feature status, relevant worktree, and stop reason. For `ready_for_review`, use `$rstaff-review` from that worktree if requested. After inspecting an edited candidate, `--resume-edits` permits re-verification and fresh review of that candidate. A stop or BLOCK preserves the worktree for inspection.
