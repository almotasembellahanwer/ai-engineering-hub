---
name: review-change
description: Review a branch's diff in a fresh read-only agent with the code-review-and-quality skill, apply every Critical and Important finding, and re-run the tests. Use after fix-bug inside bug-fixer or alone on any branch ("review this change", "review bug 123's fix").
argument-hint: <bug id or branch> [mode=scheduled]
---

# Review change

Follow `~/.ai-hub/agents/references/bug-task-contract.md`. Target: `$ARGUMENTS`. Run the review as an Opus agent, medium effort.

## Steps

1. **Entry checks.** The workspace has a diff: `git diff origin/<base>...HEAD` plus uncommitted changes is not empty. Otherwise `failed: nothing to review`. `<state>/DIAGNOSIS.md` is optional; when present it gives the root cause and the base branch, otherwise use the registry's base branch.
2. **Review.** Spawn a fresh, read-only agent: "Follow the `code-review-and-quality` skill on the same diff in `<path>`. Root cause per `<state>/DIAGNOSIS.md` when it exists. Do not edit files. Return findings with severity, `file:line` and the fix."
3. **Apply** every Critical and Important finding. Minor findings are listed, not applied. A finding you can prove wrong is dispositioned `rejected: <proof>` and is not open.
4. **When a finding was applied, re-run the build and the tests** of the touched projects and update `## Green` in `TESTS.md` when it exists.
5. **Performance,** when the diff changes a query or how often one runs: the Feature cycle's `performance` agent (inside `bug-fixer`, do it yourself) runs the changed path read-only against Dev data and writes `## Performance` in `REVIEW.md`: time before and after, and the query count per request. Over 10 seconds, over twice the time before, or a query count that grows with clients or rows is an Important finding.
6. **Write `REVIEW.md`:** every finding with its severity, `file:line` and disposition (`applied`, `listed`, `rejected: <proof>`, or `open: <reason>`).
7. Any Critical or Important finding still open: write a question with the finding as evidence and end with `waiting: Q-<n>`.

## Inputs
The workspace diff, `DIAGNOSIS.md` when present.

## Outputs
`REVIEW.md`, applied fixes in the workspace (uncommitted), appended `STATUS.md`.

## Status
`done`, `waiting: Q-<n>`, or `failed: <reason>`. Ends with exactly one status line.
