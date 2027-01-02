# Third-party attribution

rstaff cherry-picks *mechanisms* (patterns, structure, occasional adapted text)
from several MIT-licensed projects. We **adapt** rather than copy wholesale, and we
install nothing from them automatically. No upstream file is vendored verbatim.
Licences verified 2026-10-10 with `gh api repos/<owner>/<repo>/license`; holder and
year are copied from each upstream LICENSE file.

| Source | License | What rstaff borrows | How |
|---|---|---|---|
| [garrytan/gstack](https://github.com/garrytan/gstack) | MIT © 2026 Garry Tan | The role-chain *shape* (`spec → review → qa → ship → canary`), the merge-then-canary steps of `land`. | Pattern reference; `plugins/rstaff/commands/land.md`. |
| [obra/superpowers](https://github.com/obra/superpowers) | MIT © 2025 Jesse Vincent | **Now a peer plugin, not a source to vendor** (since v0.8.0): the docs and the `grilling` skill name its skills. Nothing depends on it. Still borrowed as a *pattern*: file-based handoffs. | Nothing vendored. |
| [cursor/plugins — pstack](https://github.com/cursor/plugins/tree/main/pstack) | MIT; author Lauren Tan | **A peer plugin, not a source to vendor** (since v0.14.0): `/rstaff:review` runs its `interrogate` skill from your installed copy. Nothing from pstack is copied into rstaff. | `plugins/rstaff/commands/review.md`. |
| [mattpocock/skills](https://github.com/mattpocock/skills) | MIT © 2026 Matt Pocock | The **grilling** interview discipline (one question at a time; explore the codebase instead of asking answerable questions), the user-invoked orchestrator/model-invoked discipline split, compact handoffs that point to existing artifacts, and isolated two-axis (spec vs quality) review. | `plugins/rstaff/skills/grilling/`; the command/skill split across `plugins/`. |
| [forrestchang/andrej-karpathy-skills](https://github.com/forrestchang/andrej-karpathy-skills) | MIT (declared in upstream README; no LICENSE file upstream) | **Surgical-changes** taste rules (every changed line traces to the request; no drive-by refactor; cheap "is this overcomplicated?" self-tests) + the "state the tradeoff / escape hatch" convention. (Canonical repo; `multica-ai/…` is a fork — attribution corrected 2026-08-09.) | the "Surgical changes" rule in `CLAUDE.md`. |
| [affaan-m/ECC](https://github.com/affaan-m/ECC) | MIT © 2026 Affaan Mustafa | Security hook patterns (secret scan, `--no-verify` block), `rules/common/*` conventions, selective-install manifest pattern, security checklist. | Clean-room re-implementation of the *patterns* in `plugins/*/hooks/*` and `plugins/*/rules/*`; checklist adapted into `SECURITY.md`. No ECC code copied. |
| [alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills) | MIT © 2025 Alireza Rezvani | Security hook *patterns*. (The single-reviewer rubric it once supplied left with the `reviewer` agent in 0.18.0. The Chief-of-Staff decision loop this repo once borrowed moved to the separate strategy repo when strategy was split out.) | Clean-room re-implementation of the patterns in `plugins/*/hooks/lib.js`. |

**Deliberately NOT adopted:** the C-suite / agency **persona rosters**
(agency-agents' 232 agents, gstack's `plan-*`/`design-*` persona suite + iOS tier,
ECC's 67 agents / 271 skills / 14 bundled MCP configs). We take the *one good
mechanism* from each and refuse the roster breadth + context bloat — consistent with
the thesis that leverage is in memory and gates, not personas.

> Anything vendored from these repos is scanned before use; see "Vendored skills are
> code" in `SECURITY.md`.
