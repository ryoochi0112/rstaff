# Delegation cost

rstaff ships no autonomous loop. The `pstack` peer plugin drives engineering
tasks; `plugins/rstaff-engineer/rules/pstack-precedence.md` sets the limits
(merge, deploy and publish stay with the human). This page keeps the one part
that still applies: what a delegated run costs.

## Cost discipline
- **Instrument spend** — Claude hooks and delegated runs append usage to
  `var/usage.jsonl`; inspect it with `/rstaff-usage:spend` or
  `node plugins/rstaff-usage/scripts/usage.js --days 30`. An unmeasured run is
  unknown, not free.
- **The delegation layer is the expensive tool** — every `delegate.js` run
  (`/rstaff-delegation:write`, `/rstaff-delegation:doc`) incurs real cross-model
  spend. It is gated behind *explicit* invocation; nothing triggers it
  automatically.
- **codex writes are sandboxed** — `delegate.js` runs codex with
  `--approve-for-me`: `workspace-write` scoped to one working tree, with codex's
  automatic reviewer deciding any command that asks to leave it. Never
  `danger-full-access`; its sandbox guard refuses that regardless of caller.
- **No bulk MCP / persona loading** — every always-on token is paid on every turn.
- **No false currency conversion** — provider tokenizers, subscription quota,
  and API billing are separate accounting systems. Treat cross-provider token
  totals as directional evidence, not currency.

> Optional cron recipes for the recurring read-only rituals live in `docs/RITUALS.md`.
