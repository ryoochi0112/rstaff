---
name: staffing
description: Turn a rough idea said in a chat into filed tickets and hand each ticket to the skill its route names, the way a chief of staff staffs work. Load when the user drops a rough or half-formed idea, a problem worth fixing, or a "maybe we could…" with no plan yet, even when they ask for nothing more — "Rough idea: …", "I have an idea…", "take it from here", "turn this into tickets". Do not load it for a precise task the user wants done now, a question about existing code, or a request to clarify an idea without filing or starting anything (use grilling).
---

# Staffing — a rough idea becomes staffed tickets

Use without rstaff: grill the idea one question at a time, write each piece of work as a ticket with a falsifiable acceptance and a route, then start the skill that route names. Never ask the user which skill to use.

<!-- with-rstaff -->
## 1. File the tickets

Run `/rstaff-pm:interview` on the idea. Its Phase 4 and 5 say how a staffing run files without a confirm. In Phase 3, give each ticket a route from the table in step 2, and end its context with `Staffed: <skill name from the table, no ticket ID> — <one-line reason>.`

`lib-backlog.js add` is the only write path. Never write or edit a ticket by hand.

## 2. Staff each ticket

| The ticket needs | route | Staffed to |
|---|---|---|
| acceptance criteria not yet known | `spec` | `/rstaff-pm:spec <ID>` |
| research or a design choice before code | `plan` | `/rstaff-engineer:research <ID>: <the question the ticket leaves open>` |
| a change measured against a control | `experiment` | `/rstaff-ai:experiment <repo> --hypothesis "<the ticket's assumption>"` |
| a document people read (README, ADR, design doc, Notion page) | `none` | `/rstaff-delegation:write <ID>: <title> — <context> --to <path the ticket names, else docs/<slug>.md>` |
| code | `build` | the paste line below |
| a step only a human can take (merge, admin request, purchase) | `none` | the user |

Start the skills for the `spec`, `plan`, `experiment` and document tickets now, one after another, in this chat. Never ask the user to pick a skill or to approve a plan, a design, or the ticket list. A staffed skill's own yes/no on a draft the user can read, such as `/rstaff-delegation:write`'s, stays.

`/pstack:poteto-mode` cannot be started by the model. Give the user one line to paste into a new chat in the product repo, for all of the idea's `build` tickets together. `<CTRL>` is the control repo's absolute path. `<ENG>` is the path that `node <this skill's folder>/../../scripts/locate.js rstaff-engineer` prints.

With one `build` ticket, the line is:

```text
/pstack:poteto-mode Build <ID> from <CTRL>/var/store/backlog/<repo>.md: <title>. Follow <ENG>/rules/pstack-precedence.md. Stop at a draft PR.
```

With two or more, the line names every one of them, in dependency order: a ticket comes after each ticket it depends on.

```text
/pstack:poteto-mode Build <ID>, <ID> from <CTRL>/var/store/backlog/<repo>.md in this order, one draft PR per ticket, each with its own Closes line: <ID>: <title>; <ID>: <title>. Base a ticket's PR on another ticket's branch only when it depends on that ticket. Follow <ENG>/rules/pstack-precedence.md. Stop at the draft PRs, and name the blocker of any ticket you cannot finish.
```

A `build` ticket that depends on an open ticket outside the line stays out of it; report it as waiting on that ticket.

## 3. Report

End with one table: ID, route, staffed to, reason, result (draft PR, document, paste line, or waiting on the user or a ticket). The paste line comes last.
<!-- /with-rstaff -->
