# Setup: Claude Code alone

The shortest way to start. One tool runs both loops, in separate sessions, and the project's own instruction file tells each session how.

1. Install the rstaff plugin. The [README](../../README.md#install-the-plugin) has the command.
2. Open Claude Code in your project and type `/rstaff:prep`. Answer what it asks, read the text it shows, and say yes.
3. Read the new section in your instruction file, and commit it if you want others to have it.

If you use Linear or another tracker, connect it to Claude Code first, so `prep` can look up the real names. Without one, `prep` writes a version that needs no tracker.

## Each day

1. **Decide.** In a new session, send an idea or a link. You get a short answer and one recommendation. Most end there.
2. **Record.** If it is worth doing, say "make it a ticket". Claude shows the text, you agree, and it saves a proposal.
3. **Approve.** Move the ticket to the approved state yourself, such as **Todo** in Linear.
4. **Do.** In another new session, in the same project, say "do ABC-12".
5. **Take it back.** Read the result, and accept it or say what is wrong.

Separate sessions keep the deciding and the doing apart, and each starts with a clear head.

## Known limits

- The section is an instruction, not a lock. Claude can still make a mistake, so look at what it shows before you agree.
- Claude chat and other tools without access to the project's files cannot read the section. For those, use one of the [other setups](../README.md#set-it-up).

## What has been tried

| Check | Result |
|---|---|
| `prep` on copies of three real projects, run by a fresh Claude session | It wrote only its own section, 2027-01-02. Two rounds led to changes in the text it writes |
| A fresh Claude session reads the section and says how it would handle 11 messages | It refused a ticket that was not approved, stopped at one that had changed, and kept to a stricter rule of the project, 2027-01-02. The text has been edited since |
| A real project, from idea to accepted result | Not yet |
