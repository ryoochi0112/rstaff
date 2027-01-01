# The team (roster)

Each role is **invoked on demand** (a command and/or a fresh subagent), never an
always-loaded persona. Sourcing notes show where the pattern comes from (see
`THIRD_PARTY.md`). rstaff is an **engineering** team; company strategy lives in the
separate strategy repo. Generic engineering disciplines (TDD,
systematic-debugging, verification-before-completion, brainstorming) are not
roles and not rstaff skills — the roles invoke them from the **superpowers peer
plugin** per `plugins/rstaff-engineer/rules/superpowers-precedence.md`. Engineering
tasks themselves are driven by the **pstack peer plugin** (`/pstack:poteto-mode`).

| Role | Command | Does | Sourced from |
|---|---|---|---|
| **Product / PM** | `rstaff-pm` — `/rstaff-pm:interview`; fresh `rstaff-pm:critic` review | Turns a fuzzy idea into filed, falsifiable tickets: grill, adversarially test the load-bearing assumptions, show the proposal, then file only after explicit confirmation (under the `staffing` skill, the critic's pass is the confirmation). | Reuses mattpocock `grilling`; adds the adversarial pass and critic |
| **Chief of staff** | `rstaff-pm` — `staffing` skill (model-invoked) | Turns a rough idea said in a chat into filed tickets through `/rstaff-pm:interview`, with the fresh critic's pass in place of the ticket-list confirm, then hands each ticket to the skill its route names. The idea's `build` tickets end with one `/pstack:poteto-mode` line for the human to paste. | rstaff-original |
| **Backlog steward** | `rstaff-backlog` — `backlog-steward` skill (model-invoked) | Keeps a roadmap per repo: asks the goal once, scores each ticket for impact, effort and what it unblocks, orders them in steps, and sets each ticket's pri from the roadmap's rule through `lib-backlog set`. Prunes all backlogs: closes a ticket only with a receipt (merged PR, retired repo, duplicate, stale off the roadmap) and asks once whether an idle repo is parked or retired. Edits only the local backlog and roadmap files (never committed), journals each edit for `lib-journal.js undo`, then reports in one summary; never asks for approval. | rstaff-original |
| **Product / PM** | `rstaff-pm` — `/rstaff-pm:spec`; fresh `rstaff-pm:critic` review | Interrogates a rough feature idea into a one-page spec with explicit acceptance criteria — one question at a time, exploring the codebase instead of asking answerable questions. | gstack `office-hours`; mattpocock `grilling`; critic checks the criteria |
| **Data scientist** | `rstaff-ds` — `/rstaff-ds:review`; fresh `rstaff-ds:analysis-reviewer` review; `data-science` skill; `model-experiment` skill | Reviews an analysis notebook against a data-science checklist in a fresh context. Its done signal is the core `rstaff:nbgate` verify alias (`plugins/rstaff/scripts/nbgate.js`): run-order check plus a fresh-kernel run in a temporary copy. Needs Node ≥ 22.5 and a Python with `nbconvert` + `ipykernel`, or `uv` to supply them. | rstaff-original |
| **Reviewer** | `/rstaff-engineer:review` (runs pstack `interrogate`) | Runs verify, then **fresh-context** adversaries try to break the diff vs spec + DoD; only findings a run proved survive, and each one blocks (`review-severity.md`). Records the round for `/land`. Writer ≠ reviewer. | pstack `interrogate` |
| **Security** | `/secaudit` | Deeper OWASP/secret/trust-boundary pass at PR time (the inline secret-scan hook is the cheap always-on layer). | gstack `cso` / ECC `security-reviewer` |
| **QA** *(optional)* | `/qa` | Drives a real browser to test a running app; files/fixes bugs. Needs a web UI. | gstack `browse`/`qa` |
| **Evaluator** | `/eval`, `eval-runner` subagent | **Fresh-context, blocking** scoring of agent-generated *output* against a rubric (deterministic checks + grounded LLM judge); per-dimension `minScore` gate. Writer ≠ judge. Drives the product repo's own eval harness via its profile. | a product repo's agent-evals loop |
| **Experimenter** | `/experiment`, `experiment-analyst` subagent | Repo-agnostic **controlled-experiment orchestrator**: pre-registers a hypothesis, certifies the harness, runs a two-lane comparison (baseline vs change), and hands back a fresh-context **ACCEPT \| REJECT \| INCONCLUSIVE \| INVALID-HARNESS** decision. `skills/experiment-design`, `skills/agent-evaluation`, and `skills/harness-validation` carry the methodology; agent behaviour (`behaviour-classifier` subagent, `skills/behaviour-triage`) is one adapter of it, not the whole thing. | Generalized from an agent behaviour-experiment loop |
| **Release Manager** | `/land` | Merges an approved PR and verifies prod. Opening the PR is pstack's `opening-a-pr` playbook. | gstack `land-and-deploy`/`canary` |
| **Doc Engineer** | `/doc` | Generates/refreshes docs to match shipped changes. | gstack `document-*` |
| **Doc Writer (Gemini)** | `/write <what>` | Collects facts in a Claude brief, asks the Gemini adapter to draft human-readable prose, then writes the file you choose today, only after approval; Notion page creation lands once a Notion MCP is wired. | Gemini CLI via Vertex AI |
| **Researcher** | `/research <question>` | Multi-source, cited research; "search before build". Runs the `anthropic-skills:deep-research` skill on the question. Adds people checks (consent, anonymity, re-identification, personal-information law) for employee-data questions. Writes only `var/research/<repo>/` in the control repo. | ECC/claude-skills `deep-research` |
| **Ops** | `/cockpit`, `/health`, `/rstaff:setup` | Live eng dashboard from ground truth; wiring self-diagnosis; control repo and product profile scaffold. | — |
| **Token use** | `/rstaff-usage:spend` | Measures Claude plus delegated use. Parallel work fans out through `pstack:swarm` or `superpowers:dispatching-parallel-agents`. | — |

## How the roles chain
```
fuzzy idea:    /interview  →  filed ticket
one feature:   /spec  →  /pstack:poteto-mode (human types it)  →  /rstaff-engineer:review (fresh)  →  /secaudit  →  PR  →  (/qa, /land)
                              ↑ DoD = make verify ─────────────────────────────────────────────────────────────┘
review loop:   /rstaff-engineer:review BLOCK → fix under /pstack:poteto-mode → /rstaff-engineer:review
               circuit-breaker memo → /pstack:figure-it-out (step back)
```
The engineering step belongs to the **pstack peer plugin**; rstaff sets its limits
in `plugins/rstaff-engineer/rules/pstack-precedence.md`.

**Agent-output quality (not code):** `/eval <repo>` scores a product's agent *output*
against its rubric in a fresh `eval-runner` (writer ≠ judge), driving that repo's harness via
its profile — the behaviour-quality analog of the `pstack:interrogate` review. Discipline: `plugins/rstaff-ai/rules/evaluation.md`.

**Ship-safety gate for agent behaviour changes:** `/experiment` sits alongside the
`pstack:interrogate` review and `/eval` as a third gate — the review checks a diff against a spec, `/eval` checks agent
output against a rubric, and `/experiment` checks a *causal claim* ("did this model/prompt/tool
change actually help?") by certifying the harness, pre-registering the hypothesis, and running
a controlled baseline-vs-change comparison to a fresh-context decision. It can invoke `/eval`
as one rubric-quality measurement inside that comparison, but the decision is its own. Discipline:
`plugins/rstaff-ai/rules/experiment.md`.

> No standing C-suite personas. The strategy loop (`/brief → /boardroom → /decide
> → /post-mortem`) lives in the separate strategy repo, not here.
