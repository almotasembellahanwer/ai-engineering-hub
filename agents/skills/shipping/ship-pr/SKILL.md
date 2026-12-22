---
name: ship-pr
description: Run the sure check on a fixed and reviewed bug, then commit, push, open the pull request with the bug and its parent story linked and the registry's reviewers added. Use as the last step of bug-fixer or alone ("ship bug 123"). Gated bugs wait for approval.
argument-hint: <bug id> [mode=scheduled]
---

# Ship PR

Follow `~/.ai-hub/agents/references/bug-task-contract.md`. Bug: `$ARGUMENTS`. Run in the session model. The outward steps below are pre-approved once when the sure check holds.

## Steps

1. **Entry checks.** `DIAGNOSIS.md`, `TESTS.md` and `REVIEW.md` exist in `<state>`, otherwise `failed: missing <file>`. Then `node ~/.ai-hub/agents/chains/check-status.mjs <state>/STATUS.md` exits 0, otherwise `failed: status: <its first line>`.
2. **Sure check.** All five hold, or the bug waits with a question and `waiting: Q-<n>`:
   1. the root cause in `DIAGNOSIS.md` is proven with evidence;
   2. the regression test failed before the fix and passes after it (Normal and Gated): `## Red` and `## Green` agree;
   3. the build and every test of the touched projects pass: re-run them now in an Opus agent (medium effort) and compare with `## Green`;
   4. no Critical or Important finding is open in `REVIEW.md`;
   5. when the diff changes a query or how often one runs, `REVIEW.md` has `## Performance`.
3. **Gated tier.** Ask for approval with the root cause, the diff summary and the test result, recommended answer "approve". Interactive: in chat. Scheduled: write the question and end with `waiting: Q-<n>`; continue only when its `Answer:` is a yes on a later run. Go on only after the yes.
4. **Commit** by explicit paths, never the state folder. Title and message follow the repo's conventions; with none, `bug #<id>: <summary>`, or `story #<story id> > bug #<id>: <summary>` when the parent is a story.
5. **Push:** `git push -u origin bug/<id>`.
6. **Open the PR** from `bug/<id>` into the base branch. Azure DevOps: the repo's Azure DevOps MCP tools (create the PR, link the work items, add reviewers), else the REST API with the same token. GitHub: GitHub's MCP or `gh pr create`. Never print or log the token.
7. **Link** the bug, and its parent when the parent is a User Story or Product Backlog Item. **Add** the registry's PR reviewers as optional reviewers and @mention them on the description's last line (Azure DevOps markdown: `@<identity id>`, ids from the MCP's identity lookup).
8. **Description**, at most 12 lines unless the repo's conventions say otherwise: **Root cause** (one sentence with the file), **Changes** (one line per file), **Tests** (commands and counts from `TESTS.md`; "not run" for anything skipped), then the mentions.
9. Stop when the PR is open. Deploying, testing on the dev site, commenting on or reassigning the work item belong to other workflows.

## Inputs
`DIAGNOSIS.md`, `TESTS.md`, `REVIEW.md`, the workspace, registry rows.

## Outputs
A commit, a pushed branch and an open PR; the appended `STATUS.md` line carries its link.

## Status
`done: <PR link>`, `waiting: Q-<n>`, or `failed: <reason>`. Ends with exactly one status line.
