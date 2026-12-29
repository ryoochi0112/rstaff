---
name: report
description: Shape a report so a busy person gets the answer on one screen — the answer first, one chart if it helps, why, one doubt, the decision needed, and details folded away. Load when the user asks for a report, a summary of results or findings, a write-up of an analysis, a comparison, an investigation or an experiment, or says a report is too long, too vague or hard to read — "report the results", "write up what you found", "summarize this for me to decide", 「レポートにまとめて」, 「結果を報告して」. Use it together with a domain report skill: that skill owns the facts, this one the shape. Do not load it for a direct question with a one-line answer, a commit message or pull request text, a README or other reference docs, editing a notebook, or the output of a command or skill that sets its own format, such as a code review or a security audit.
---

# Report — one screen, answer first

The reader is busy, often on a phone, and reads only the first screen. Four faults make them send a report back: it is too long, too vague, has nothing to look at, or is hard to read.

Use without rstaff: nothing else is needed. Follow this file.

## The shape

Write these parts in this order. The text above Details is at most about 12 short lines: 400 Japanese characters or 150 English words. A chart comes on top of that, kept small.

1. **Answer.** At most two sentences that answer the question that was asked, with the number that matters and what it is compared with. A reader who stops here knows the result.
2. **Chart.** One, only if it shows the answer faster than the sentence did. See below.
3. **Why.** Two or three points that carry the answer, one sentence each, with the evidence in it. Do not repeat the answer or read the chart aloud. Leave out what you tried and what did not matter.
4. **Doubt.** At most two sentences: the one thing most likely to make the answer wrong, and what would settle it. Pick the biggest; the others go under Details.
5. **Decision.** At most two sentences: what the reader must decide, and which option you recommend and why. If there is nothing to decide, say so in one line.
6. **Details.** Method, full tables, other doubts, sources, how to repeat it. Fold them.

This is the right length. The facts are made up:

```markdown
## 結論
先週の遅配率は6.5%で、前の週の4.0%から2.5ポイント上がりました。増えたのは大阪だけです。

**遅配が増えたのは大阪だけ**
| 拠点 | 前の週 | 先週 |
|---|---|---|
| 大阪 | 4.1% | **11.8%** |
| 東京 | 3.9% | 3.8% |

## 理由
- 大阪の遅配47件のうち39件は、火曜に始めた新しい仕分け手順の後に起きました。
- 手順を変えていない東京は横ばいです。

## 気になる点
同じ火曜に大雨があり、影響を分けられません。今週の晴れた日の数字で確かめられます。

## 決めてほしいこと
大阪を元の手順に戻すかどうかです。すぐ戻せるので、今週だけ戻すことを勧めます。

## 詳細
- 出典: 配送記録、先週1,200件。
```

## Language

Write in Japanese by default, whatever language the request or the data is in. Use another language only when the user asks for one, or names a reader who needs it. Keep code, commands, file names and quoted text as they are.

In Japanese, use these headings: 結論, 理由, 気になる点, 決めてほしいこと, 詳細. The chart needs no heading. Use plain です・ます sentences, and explain a technical term or an abbreviation the first time, or leave it out.

## Not vague

- Give the number, its unit, the sample size or period, and what it is compared with: "遅配率は6.5%で、先週の4.0%から2.5ポイント上がりました（1,200件中78件）", not "遅配がやや増えました".
- Name things. Say which file, which customer group, which day.
- Say what you measured and what you infer, in different sentences.
- Never fill a gap with a guess. If a number is missing, say it is missing. If the data cannot answer the question, that is the answer.

## The chart

- Draw one when the answer is a comparison of three or more values, a trend, or a distribution. Skip it for one or two numbers; the sentence is faster.
- One chart, one message. Its title says the message, not the topic: "遅配が増えたのは大阪だけ", not "拠点別の遅配率".
- Label values directly, start bars at zero, and highlight the one item the answer is about.
- Use what the place can show: a real chart in a page, document or notebook; in chat or a terminal, a small text bar chart or a table of at most five rows.
- Plot only values you have. Never draw an illustrative line.

## Folding

Use `<details><summary>詳細</summary>` … `</details>` where the place renders it, such as GitHub, a web page or a Markdown document. In a chat reply or a terminal, do not use the tags, because they can show as raw text. Put Details last under its heading, in at most five lines: the method, the source and the other doubts first. If more is worth keeping, attach or link a file when the session can give the reader one. Otherwise say in one line what you left out and offer it.

## With a domain skill

When another skill knows the subject, such as a sport, a market or a product, it decides what matters and which facts are right. Put its result into this shape, and move its extra sections under Details. If the user, the repo, or the command or skill that is running sets a format, follow that format and keep only the rules here that fit it.

## Before you send it

Read only what is above Details, and fix it if any answer is no:
- Does the first sentence answer the question that was asked?
- Is the text at most about 12 short lines, and the chart small? Count it. If it is over, cut words and move points to Details; do not send it long.
- Does every claim have a number or a named thing behind it?
- Is there exactly one doubt, and is it the one that matters most?
- Can the reader act on it without opening Details?
