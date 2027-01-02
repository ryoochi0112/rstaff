# Work record

One record per piece of work, kept in one tracker. Other places link to it and do not copy it.

## Request

```markdown
**Outcome:** what should be true afterwards, and for whom
**Why:** the reason, and the source link
**Done when:** what someone could check
**Limits:** what is out of scope, or must not happen
**Unknown:** what is still open
```

Drop a line that adds nothing. Write "unknown" rather than guess.

## State

| State | Means | Who moves it here |
|---|---|---|
| Proposed | Worth considering, or parked. Nobody may start | Either loop, when the person agrees to record it |
| Approved | May be started as written | **The person only** |
| In progress | Started: being worked on, waiting for an answer, or waiting for acceptance | Inner Loop |
| Done | The person accepted the result | The person, or a tool they just told to |
| Stopped | Will not be done | The person, or a tool they just told to |

The person approves by moving the record themselves. A tool never moves a record to Approved, even when it believes the person already agreed. It asks the person to move it.

**If the request text changes after approval,** do not start, or stop at a safe point. Show the person what changed. Their direct yes to you is enough to go on, because they already moved the record. Typo fixes, labels and priority do not count as changes. A comment that adds work does.

**If the answer to a Question changes the request,** that answer approves the change. Note it as a Decision.

**If the person rejects a result,** the record stays in progress and their correction is the next instruction.

"The person" is whoever owns the outcome. In a team, name them in the record.

## Messages back

Add a comment to the record. Start it with one of these words:

```markdown
**Question:** the decision needed, the options, and a recommendation
**Update:** what changed that matters
**Result:** what was done. Evidence: links or output. Not checked: what remains. Next: who does what
**Decision:** what the person decided, and why
```

**When the person approves or accepts somewhere else,** such as in a chat, the tool adds a **Decision** comment with their exact words, where they said them, and what they apply to. It does this before any move it is allowed to make, and the move to Approved still belongs to the person. It never builds a decision out of earlier messages.

Anyone should be able to continue from the record alone, without the original chat.

## What a tracker needs

The five states, comments, and a way to see whether the text changed after approval. If it lacks one, say how you cover it. In a Markdown file, for example, write the state and the messages in the file and keep it in git.

## Without a tracker

Copy the request and the messages between tools as they are. Say "not tracked" at the top. Approval is the person's own message asking for the work. Someone has to choose where the record lives before two tools start editing it.
