---
description: Prune — tidy the rstaff memory store. Proposes merges, retirements and re-scopes, changes nothing until you say yes, then applies them in one journaled write you can undo.
allowed-tools: Bash, Read
---

Tidy the memory store that session start reads (`var/store/memory/memory.md`).
Use it when session start says entries are `not shown`, or whenever a tidy is due.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib-memory.js" prune --propose` with the
   longest Bash timeout (600000 ms). It can make two model calls, each up to 10
   minutes; if the timeout ends it, run it again in the background and wait for it.
   Show its numbered list as-is. Each line is a type (`merge`, `retire`, `re-scope`), the
   memory ids, and a one-line reason; an `as:` line under it is the new statement.
   Nothing is changed yet. This step makes up to two model calls, each capped at $0.50
   (`RSTAFF_MEMORY_PRUNE_MAX_USD`), so at most $1.00. The first merges paraphrases and moves repo-only
   preferences to their repo. When that call cannot run, the list still has the
   word-overlap proposals, and a `consolidation skipped:` line says why; show it.
   A `consolidation: N model proposals dropped` line counts model items the checks refused.
   A `retire` whose reason quotes `your reply` is a memory taken from a short pick such as
   "A" or "Yes, open PR" that the second capped call judged a choice for one task. When
   that call cannot run, or its request is over the size limit, a `picks skipped:` line
   says why and no such memory is listed.
2. If it proposes nothing, say so in one line and stop.
3. Ask one question: apply all of them? Wait for a clear "yes". Anything else
   applies nothing.
4. On "yes", run the `apply:` command the list printed. Report the journal id and
   the `undo:` command it prints, so one command puts the store back.
