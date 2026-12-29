---
name: report
description: Shape a report so a busy person gets the answer on one screen — the answer first, one chart if it helps, why, one doubt, the decision needed, and details folded away. Load when the user asks for a report, a summary of results or findings, a write-up of an analysis, a comparison, an investigation or an experiment, or says a report is too long, too vague or hard to read — "report the results", "write up what you found", "summarize this for me to decide", 「レポートにまとめて」, 「結果を報告して」. Use it together with a domain report skill: that skill owns the facts, this one the shape. Do not load it for a direct question with a one-line answer, a commit message or pull request text, a README or other reference docs, editing a notebook, or the output of a command or skill that sets its own format, such as a code review or a security audit.
argument-hint: language, for example ja
---

# Report — one screen, answer first

The reader is busy, often on a phone, and reads only the first screen. Four faults make them send a report back: it is too long, too vague, has nothing to look at, or is hard to read.

Use without rstaff: nothing else is needed. Follow this file.

## The shape

Write these parts in this order, each under its own heading except the chart. The text above Details is at most about 12 short lines: 150 English words or 400 Japanese characters. A chart comes on top of that, kept small.

1. **Answer.** At most two sentences that answer the question that was asked, with the number that matters and what it is compared with. A reader who stops here knows the result.
2. **Chart.** One, only if it shows the answer faster than the sentence did. See below.
3. **Why.** Two or three points that carry the answer, one sentence each, with the evidence in it. Do not repeat the answer or read the chart aloud. Leave out what you tried and what did not matter.
4. **Doubt.** At most two sentences: the one thing most likely to make the answer wrong, and what would settle it. Pick the biggest; the others go under Details.
5. **Decision.** At most two sentences: what the reader must decide, and which option you recommend and why. If there is nothing to decide, say so in one line.
6. **Details.** Method, full tables, other doubts, sources, how to repeat it. Fold them.

This is the right length. The facts are made up:

```markdown
## Answer
Late deliveries rose to 6.5% last week, from 4.0% the week before. Only Osaka got worse.

**Only Osaka got worse**
| Depot | Week before | Last week |
|---|---|---|
| Osaka | 4.1% | **11.8%** |
| Tokyo | 3.9% | 3.8% |

## Why
- 39 of Osaka's 47 late deliveries came after its new sorting steps started on Tuesday.
- Tokyo kept the old steps and did not change.

## Doubt
Heavy rain began the same Tuesday, so the two effects are mixed. This week's dry days will separate them.

## Decision
Should Osaka go back to the old steps? I recommend yes, for this week only, because it is easy to undo.

## Details
- Source: delivery log, 1,200 deliveries last week.
```

## Language

Write in English by default, whatever language the request or the data is in. Another language is an option. Use the first of these that names one:

1. The request or this skill's argument: "in Japanese", 「日本語で」, or `ja` typed after the skill's name.
2. A reader the user names who needs another language.
3. A saved setting: a line `Report language: <language>` in the instructions you already have, such as CLAUDE.md or the repo's profile. Do not search for one.

When the user asks for every report in a language, offer to add that line to their CLAUDE.md. Translate the headings too; in Japanese they are 結論, 理由, 気になる点, 決めてほしいこと, 詳細, with plain です・ます sentences. Keep code, commands, file names and quoted text as they are. Explain a technical term or an abbreviation the first time, or leave it out.

## Not vague

- Give the number, its unit, the sample size or period, and what it is compared with: "6.5% of deliveries were late (78 of 1,200), up from 4.0% the week before", not "late deliveries rose somewhat".
- Name things. Say which file, which customer group, which day.
- Say what you measured and what you infer, in different sentences.
- Never fill a gap with a guess. If a number is missing, say it is missing. If the data cannot answer the question, that is the answer.

## The chart

- Draw one when the answer is a comparison of three or more values, a trend, or a distribution. Skip it for one or two numbers; the sentence is faster.
- One chart, one message. Its title says the message, not the topic: "Only Osaka got worse", not "Late deliveries by depot".
- Label values directly, start bars at zero, and highlight the one item the answer is about.
- Use what the place can show: a real chart in a page, document or notebook; in chat or a terminal, a small text bar chart or a table of at most five rows.
- Plot only values you have. Never draw an illustrative line.

## Folding

Use `<details><summary>Details</summary>` … `</details>` where the place renders it, such as GitHub, a web page or a Markdown document. In a chat reply or a terminal, do not use the tags, because they can show as raw text. Put Details last under its heading, in at most five lines: the method, the source and the other doubts first. If more is worth keeping, attach or link a file when the session can give the reader one. Otherwise say in one line what you left out and offer it.

## With a domain skill

When another skill knows the subject, such as a sport, a market or a product, it decides what matters and which facts are right. Put its result into this shape, and move its extra sections under Details. If the user, the repo, or the command or skill that is running sets a format, follow that format and keep only the rules here that fit it.

## Before you send it

Read only what is above Details, and fix it if any answer is no:
- Does the first sentence answer the question that was asked?
- Is the text at most about 12 short lines, and the chart small? Count it. If it is over, cut words and move points to Details; do not send it long.
- Does every claim have a number or a named thing behind it?
- Is there exactly one doubt, and is it the one that matters most?
- Can the reader act on it without opening Details?
