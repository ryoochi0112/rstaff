# Third-party attribution

rstaff cherry-picks *mechanisms* (patterns, structure, occasional adapted text)
from several MIT-licensed projects. We **adapt** rather than copy wholesale, and we
install nothing from them automatically. No upstream file is vendored verbatim.
Licences verified 2026-10-10 with `gh api repos/<owner>/<repo>/license`; holder and
year are copied from each upstream LICENSE file.

| Source | License | What rstaff borrows | How |
|---|---|---|---|
| [garrytan/gstack](https://github.com/garrytan/gstack) | MIT © 2026 Garry Tan | The role-chain *shape* (`spec → review → qa → ship → canary`), `/office-hours` product interrogation (→ `/spec`), the `/qa` health-score rubric + self-regulation caps, checkpoint-commit handoff, template→SKILL.md anti-drift idea, browser-QA daemon (optional upstream install). | Pattern/shape reference; `plugins/rstaff-pm/commands/spec.md`, `plugins/rstaff-engineer/commands/qa.md`. The browser daemon, if used, is installed upstream, not vendored. |
| [obra/superpowers](https://github.com/obra/superpowers) | MIT © 2025 Jesse Vincent | **Now a peer plugin, not a source to vendor** (since v0.8.0): rstaff's role commands invoke `superpowers:{test-driven-development,systematic-debugging,verification-before-completion,brainstorming,receiving-code-review,writing-plans}` directly; the previously vendored TDD + systematic-debugging adaptations were removed so identical skill names don't shadow each other. Still borrowed as *patterns*: file-based handoffs and risk-scaled model selection. | Peer-plugin contract: `plugins/rstaff-engineer/rules/superpowers-precedence.md`. |
| [cursor/plugins — pstack](https://github.com/cursor/plugins/tree/main/pstack) | MIT; author Lauren Tan | **A peer plugin, not a source to vendor** (since v0.14.0): `rstaff-engineer` depends on `pstack@cursor-plugins`, and a human starts an engineering task with `/pstack:poteto-mode`. Nothing from pstack is copied into rstaff. | Peer-plugin contract: `plugins/rstaff-engineer/rules/pstack-precedence.md`. |
| [mattpocock/skills](https://github.com/mattpocock/skills) | MIT © 2026 Matt Pocock | The **grilling** interview discipline (one question at a time; explore the codebase instead of asking answerable questions), the user-invoked orchestrator/model-invoked discipline split, compact handoffs that point to existing artifacts, and isolated two-axis (spec vs quality) review. | `plugins/rstaff-pm/skills/grilling/`; the command/skill split across `plugins/`. |
| [forrestchang/andrej-karpathy-skills](https://github.com/forrestchang/andrej-karpathy-skills) | MIT (declared in upstream README; no LICENSE file upstream) | **Surgical-changes** taste rules (every changed line traces to the request; no drive-by refactor; cheap "is this overcomplicated?" self-tests) + the "state the tradeoff / escape hatch" convention. (Canonical repo; `multica-ai/…` is a fork — attribution corrected 2026-08-09.) | `plugins/rstaff-engineer/rules/surgical-changes.md`. |
| [affaan-m/ECC](https://github.com/affaan-m/ECC) | MIT © 2026 Affaan Mustafa | Hook-lifecycle memory spine (SessionStart/PreCompact/SessionEnd), security hook patterns (secret scan, `--no-verify` block), `rules/common/*` conventions, selective-install manifest pattern, security checklist. | Clean-room re-implementation of the *patterns* in `plugins/*/hooks/*` and `plugins/*/rules/*`; checklist adapted into `SECURITY.md`. No ECC code copied. |
| [alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills) | MIT © 2025 Alireza Rezvani | Memory and security hook *patterns*. (The single-reviewer rubric it once supplied left with the `reviewer` agent in 0.18.0. The Chief-of-Staff decision loop this repo once borrowed moved to the separate strategy repo when strategy was split out.) | Clean-room re-implementation of the patterns in `plugins/*/hooks/lib.js`. |

**Deliberately NOT adopted:** the C-suite / agency **persona rosters**
(agency-agents' 232 agents, gstack's `plan-*`/`design-*` persona suite + iOS tier,
ECC's 67 agents / 271 skills / 14 bundled MCP configs). We take the *one good
mechanism* from each and refuse the roster breadth + context bloat — consistent with
the thesis that leverage is in memory and gates, not personas.

> Anything vendored from these repos is scanned before use; see "Vendored skills are
> code" in `SECURITY.md`.
