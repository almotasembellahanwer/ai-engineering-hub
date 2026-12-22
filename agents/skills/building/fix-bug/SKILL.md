---
name: fix-bug
description: Apply a diagnosed bug's fix, get the build and tests green with the regression test unchanged, then simplify the change in a fresh agent. Use after red-green-test inside bug-fixer or alone when DIAGNOSIS.md exists ("apply the fix for bug 123"). Does not review or ship.
argument-hint: <bug id> [mode=scheduled]
---

# Fix bug: the green half

Follow `~/.ai-hub/agents/references/bug-task-contract.md`. Bug: `$ARGUMENTS`. Run the fix and the simplification as Sonnet agents, medium effort; re-run the tests yourself.

## Steps

1. **Entry checks.** `<state>/DIAGNOSIS.md` must exist with a proven root cause and a fix as `path:line -> change`. `<state>/TESTS.md` must hold `## Red`, or `skipped: easy` for an Easy bug. Otherwise `failed: missing DIAGNOSIS.md`, `failed: missing red test` or `failed: root cause not proven`.
2. **Apply the fix** in the workspace from `DIAGNOSIS.md`, following the repo's rules and changing only what the fix needs. Spawn a Sonnet agent: "In `<path>`, apply the fix in `<state>/DIAGNOSIS.md`. Do not edit the regression test. Build the touched projects and run the regression test and the tests that cover the changed classes until they pass. List the files you changed."
3. **Prove green.** Build and run the same tests yourself. For Normal and Gated bugs, the regression test from `## Red` must now pass. If the tests do not pass after the agent's attempt, `failed: tests red: <summary>` with the failing output.
4. **Simplify.** Spawn a fresh Sonnet agent: "Follow the `code-simplification` skill on the changes of `git diff origin/<base>...HEAD` plus uncommitted changes in `<path>`. Keep behaviour identical, touch only changed code, re-run `<test commands>`, and list what you changed."
5. **Run the build and the touched projects' full tests yourself** after the simplification, and write `## Green` in `TESTS.md`: the commands and the pass and fail counts. If they do not pass, `failed: tests red: <summary>` with the failing output.

## Inputs
`DIAGNOSIS.md`, `TESTS.md` (`## Red`), the workspace.

## Outputs
The fix and its simplification in the workspace (uncommitted), `TESTS.md` with `## Green`, appended `STATUS.md`.

## Status
`done`, `failed: <reason>`, or `waiting: Q-<n>` when the fix needs a decision the diagnosis does not cover (a migration, a data repair, a contract change on a bug not tiered Gated). Ends with exactly one status line.
