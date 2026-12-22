---
name: token-audit
description: Analyze Claude Code sessions and show what consumed the most tokens, with a ranked plan to cut it. Covers CLAUDE.md, AGENTS.md, rules, skills, MCP tool lists, file reads, tool calls, agent replies and subagents across all repos. Use whenever the user asks what is burning tokens, why usage is high, how to reduce token consumption, or to audit "this session" or "today's sessions", even if they do not name this skill.
---

# Token audit

Report where tokens went and what to change. This skill is plan-only: apply no fixes unless the user asks afterward.

## Run

Map the user's words to one scope. If they name none, ask, because the scope changes the result.

| User says | Arguments |
|---|---|
| this session | `--session current` |
| today's sessions | `--date today` |
| yesterday | `--date yesterday` |
| a specific day | `--date YYYY-MM-DD` |
| last N days | `--days N` |
| a session id | `--session <id>` |

```
py "<this skill's folder>/scripts/token_audit.py" <arguments>
```

The script parses the transcripts, adds a new dated section to the top of `~/.ai-hub/reports/token-usage.md`, and prints a short summary.

Work from the printed summary only. Transcripts and the report are large, so reading them would add to the usage this skill is meant to reduce.

## Answer

Reply in chat with the ranked list, 5-10 items:

```
1. <consumer>: <tokens> (<percent>, estimated)
   Evidence: <what caused it>
   Fix: <one concrete change>
```

Then add:
- which fix to apply first: the largest consumer with a fix the user controls;
- the report path.

Sharpen a generic fix when the evidence names a specific file, skill or tool. Keep the numbers as printed.

## Reading the numbers

- Totals come from usage recorded in the transcripts. Consumer shares are estimates, so label them as estimated.
- Ranking uses weighted tokens, which reflect relative cost: cache reads count x0.1 and output x5. Raw totals are mostly cache reads and would hide what matters.
- Phases: Planning runs until the first Write/Edit, Build until the last, Verify is everything after. A session with no edits is all Planning.
- Codex sessions are not covered.
