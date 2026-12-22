---
name: run-handoff
description: Write a handoff document for an office run so the session can be compacted and continued. Use when the office types /run-handoff at 40% context use, or when a run's context is getting full.
argument-hint: "<run workspace folder>"
---

Write a handoff document summarising the current conversation so this agent, after a compact, or a fresh agent can continue the work.

Save it as `HANDOFF.md` in the run's workspace: the folder given in the arguments, else the task state folder named in your prompt. Never write it to the temporary directory.

Include a "suggested skills" section naming which skills the next turn should call the Skill tool for.

Do not duplicate content already captured in other artifacts (specs, plans, ADRs, issues, commits, diffs, STATUS.md, QUESTIONS.md). Reference them by path or URL instead.

Redact any sensitive information, such as API keys, passwords, or personally identifiable information.

Reply with one line: the path of the file written.
