---
name: rstaff-review
description: Run rstaff independent whole-branch review in a fresh read-only Codex session and record the verdict against the verified Git tree. Use for rstaff review or an independent review of a planned rstaff feature.
---

Resolve the absolute path to `../../rstaff.js` from this skill's real file location. From the target product checkout or feature worktree, invoke `node <entry> review --feature <slug>` or `node <entry> review --spec <absolute spec path>` to preview the inputs. Use `--base` for a stacked change when the user supplies one.

Add `--run` when the user has authorized running the review on the selected repository. This command starts an independent Codex session and writes local review evidence to the configured rstaff control repo. Use the host's normal approval flow if the command needs to launch a nested sandbox or write the control state outside the current workspace.

Report the actual verdict, verification status, and blocking findings. A BLOCK with a tripped breaker requires a human decision before a further round. Keep the review independent by using the command's verdict rather than authoring a replacement verdict in the current conversation.
