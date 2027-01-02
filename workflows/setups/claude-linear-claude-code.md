# Setup: Claude + Linear + Claude Code

Claude runs the Outer Loop, Linear holds the record, Claude Code runs the Inner Loop. The states, the daily steps and the Claude Code part are the same as in the [Grok setup](grok-linear-claude-code.md); read "Claude" where it says "Grok".

There are two ways to run it. Nothing here has been tried yet.

| | Claude chat project | Claude Duet |
|---|---|---|
| Acts when | You write to it | You write to it, and on its own: a morning brief and checks every few hours |
| Linear writes | Each tool can be set to "Always ask" | Anthropic's help pages do not say whether "Always ask" applies |
| Where the rules go | Project instructions | A standing rule you tell it |
| Usage | Only when you use it | Background work counts toward your weekly limit |
| Available | Claude plans with projects and connectors | Pro, Max, Ultra and Team. Not in the UK, Switzerland or the EEA |

**Start with the chat project.** It is the one where the "ask first" rule has a documented setting behind it. Try Duet after that.

## Claude chat project

1. Go to [your connectors](https://claude.ai/customize/connectors/yours), connect Linear if it is not there, and select it.
2. Open the **Permissions** tab. Set every tool that creates, updates, comments or deletes to **Always ask**. This option is still rolling out. If you do not see it, choose "Needs approval" and keep the chat in Manual mode.
3. Do not use "Blocked" on the update tool. Claude Code may use the same connection, and it has to move issues to In Progress.
4. At [claude.ai/projects](https://claude.ai/projects), create a project. Choose **Set project instructions**, paste the [Outer Loop instructions](outer-loop-instructions.md), and save.
5. Start each Outer Loop chat inside that project.

## Claude Duet

1. Open [claude.ai/duet](https://claude.ai/duet) or the app. Apps already connected to Claude carry over, so Linear should be there.
2. Paste the [Outer Loop instructions](outer-loop-instructions.md), then add:

```text
Keep this as a standing rule: always ask me before you create, edit, move, comment on or delete anything in Linear, even a small change. In your own checks and briefs you may read Linear and tell me what you see, but never change it.
```

3. Look in **Settings > Rules** (or **Rules and instructions**) to see that the rule was saved.
4. Test it on a throwaway idea: say "make it an issue" and see whether it asks before it writes. If it does not ask, use the chat project instead.
5. To stop it working on its own, select **Pause all scheduled tasks** in Duet's settings.

## Compare it with Grok

1. Send the same link to both. Use one you have not decided on.
2. Compare: could it open the link, did it separate claims from facts, and was the recommendation one you would follow?
3. Say "make it an issue" in **one** of them only, or you get two records.
4. When the result is back, ask the other one "what came back on ABC-12?" It should be able to continue from Linear alone.

One link shows whether a tool works. It does not show which is better; use several before you choose.

## Known limits

- Whether Claude can open an X post from a link is not confirmed. If it cannot, paste the text.
- "Always ask" stops a silent change, but the prompt will also appear for a move to Todo. Decline that one and move the issue yourself.

## Sources

Anthropic's help pages, read on 2027-01-02: [Claude Duet](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet), [connectors](https://support.claude.com/en/articles/11176164), [tool permissions](https://support.claude.com/en/articles/13345190-get-started-with-claude-cowork), [projects](https://support.claude.com/en/articles/9519177-how-can-i-create-and-manage-projects).
