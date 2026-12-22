---
name: red-green-test
description: Write the regression test for a diagnosed bug and prove it fails for the diagnosed reason before any fix exists. Use after diagnose-bug, inside bug-fixer or alone ("write the failing test for bug 123"). Skipped for Easy bugs.
argument-hint: <bug id> [mode=scheduled]
---

# Red-green test: the red half

Follow `~/.ai-hub/agents/references/bug-task-contract.md`. Bug: `$ARGUMENTS`. Run as an Opus agent, medium effort. The green half is `fix-bug`.

## Steps

1. **Entry checks.** `<state>/DIAGNOSIS.md` must exist and name the workspace, the branch and the tier, and its root cause must be proven. Otherwise `failed: missing DIAGNOSIS.md` or `failed: root cause not proven`.
2. **Easy tier:** write `## Red` as `skipped: easy` in `<state>/TESTS.md` and end with `skipped: easy`.
3. **Write the test** in the workspace, following the `test-driven-development` skill and the repo's rules. It reproduces the reported scenario, uses the project's existing test project and style, and touches no production code.
4. **Run it** and confirm it fails for the reason stated in `DIAGNOSIS.md`:
   - It fails on the diagnosed behaviour: record `## Red` in `TESTS.md` with the test name, the exact run command and the failure output line.
   - It passes without the fix, or fails for another reason (compile error, setup, unrelated assertion): the diagnosis does not match reality. Write a question with the output as evidence and end with `waiting: Q-<n>`.
   - No test project exists for the touched area: write a question and end with `waiting: Q-<n>`.
5. Leave the test uncommitted in the workspace.

## Inputs
`DIAGNOSIS.md`, the workspace.

## Outputs
A failing regression test in the workspace, `TESTS.md` with `## Red`, appended `STATUS.md`.

## Status
`done`, `waiting: Q-<n>`, `failed: <reason>`, or `skipped: easy`. Ends with exactly one status line.
