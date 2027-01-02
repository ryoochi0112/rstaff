# Setup: Grok + Linear + Claude Code

Grok runs the Outer Loop, Linear holds the record, Claude Code runs the Inner Loop.

| Part | Status on 2027-01-02 |
|---|---|
| Claude Code reads and writes Linear | See [What has been tried](#what-has-been-tried) |
| Grok creates Linear issues | Works, but check the format. See [What has been tried](#what-has-been-tried) |
| Grok reads Linear comments | Works. See [What has been tried](#what-has-been-tried) |
| Claude Code starts by itself | Not part of this setup |

## States

| Work record | Linear |
|---|---|
| Proposed | Backlog |
| Approved | Todo |
| In progress | In Progress |
| Done | Done |
| Stopped | Canceled |

## Each time

1. Send Grok a link or an idea. Most end there.
2. If it is worth doing, say "make it an issue". Grok shows the text, you agree, and it creates the issue in **Backlog**.
3. Read the issue. Move it to **Todo** yourself when you want it done.
4. In Claude Code, in the right project folder, say "take ABC-12" with the issue's number.
5. Claude Code posts a **Question** or a **Result** on the issue.
6. Ask Grok "what came back on ABC-12?" and decide. Move it to **Done** when you accept it.

For a clear task, skip Grok and Linear and ask Claude Code directly.

## Set up Grok once

1. Connect Linear at [grok.com/connectors](https://grok.com/connectors). Check which workspace and permissions it asks for before you accept. Leave GitHub and your X account unconnected; this setup does not need them.
2. In Grok's settings, find the Bot's custom rules and add to "Ask first": `Creating, editing, moving, commenting on or deleting anything in Linear. Sending, posting, sharing, buying, or changing code.` Third-party guides put this under Settings > General > Bot > Auto-review.
3. Paste the [Outer Loop instructions](outer-loop-instructions.md) into the chat.

## Tell Claude Code

In a project that uses this setup, add to its `CLAUDE.md`:

```text
Tracked work lives in Linear. When I say "take ABC-12", follow <path to rstaff>/workflows/inner-loop.md and work-record.md. Todo means approved. Never move an issue to Todo; only I do that. Move it to Done only after I accept the result.
```

Replace `<path to rstaff>` with the folder on your computer.

## Known limits

- **Approval is a rule, not a lock.** Grok and Claude Code may both act in Linear as you, so the history may not show which of you moved an issue. That is why Grok must ask first, and why Claude Code starts only when you name the issue.
- An issue can change after you approve it. Claude Code checks the issue's history before it starts, and shows you any change.

## What has been tried

| Check | Result |
|---|---|
| Claude Code creates an issue in Backlog and reads it back | Worked, 2027-01-01 |
| A fresh Claude session, asked what it would do with an issue still in Backlog | It would decline and ask for approval, 2027-01-01 |
| The owner approves an issue, Claude Code does it and posts the result | Worked, 2027-01-01. The owner approved through a permission prompt, not by moving it in Linear |
| The owner accepts the result | Worked, 2027-01-02. The owner accepted in Claude Code, which moved the issue to Done |
| Grok is set up | Done, as reported by the owner, 2027-01-02 |
| Grok creates an issue in Backlog | Worked, 2027-01-01 (ROY-14), as confirmed by the owner. It did not use the agreed format: no "Done when", "Limits" or source link |
| Grok edits an issue when asked | Worked twice, 2027-01-02 (ROY-14). It used the agreed format and kept the issue in Backlog |
| Grok reads a result back | Worked, 2027-01-02 (ROY-12). It also noticed that the owner's acceptance was missing from the issue, which led to the rule about Decision comments in the [work record](../work-record.md#messages-back) |
