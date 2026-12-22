---
name: verify-fix
description: Check that a merged fix is deployed, replay the bug's repro steps in the browser on the deployed Dev or STG site, take screenshots, and on a pass post one comment with the root cause and screenshots and assign the bug to the QA reporter. Use after the PR is merged ("verify bug 123", "test the fix for 37500 on dev", "test this task on stg"), in any repo. Posts nothing on a fail.
argument-hint: <bug or task id, or a feature description> [on <site URL>] [mode=scheduled]
---

# Verify fix

Follow `~/.ai-hub/agents/references/bug-task-contract.md`. Target: `$ARGUMENTS`. Browser: the site runner, `~/.ai-hub/agents/references/site-runner.md`. Claude in Chrome (`mcp__claude-in-chrome__*`) only for a page the runner cannot drive; with neither `failed: no browser`.

## Steps

1. **Entry checks.** Read the registry's Environments and Deploy check cells and the repo's `texts.md` (its Conventions cell). A bug has `<state>/DIAGNOSIS.md`; otherwise take the root cause from the PR description, else `failed: missing DIAGNOSIS.md`. `<state>/VERIFY.md` already holds a comment id: `done: already verified`.
   - **No work item** (a feature description): skip steps 2 and 8, use the user's description as the steps and the site named in the request, keep `<state>` under a slug of the feature, and end `done: verified, no work item to comment on`.
2. **Find the merge.** The PR linked to the work item: its completion time and target branch. Not completed: `waiting: not merged yet`.
3. **Environment.** The registry maps the target branch to Dev or STG; `on <site URL>` must match one of the registry's site URLs. A branch that maps to production, or the repo's prod branch: `failed: production is not tested`. A branch not in the mapping: interactive, ask; scheduled, `waiting: Q-<n>`.
   - `on dev` or `on stg` is enough: take the site URLs from the Environments cell's file (`<ENV>_ECO_URL`, `<ENV>_ADMIN_URL`). A full URL in the request must match one of them.
   - Release flow: a bug reported on STG is fixed and merged to Dev first, and QA tests it on Dev (this skill, `on dev`). The user then cherry-picks it to `stg` and asks the PR approver to approve. After the STG deploy QA tests again, so run this skill again `on stg` only when the user asks.
4. **Deploy check.** Follow the repo's Deploy check guide. A build older than the merge, or not running: `waiting: not deployed yet`. No guide: interactive, ask the user to confirm the deployment; scheduled, `waiting: Q-<n>`.
5. **Sign in** is done by the site runner with the registry's test user for that site (`<ENV>_ECO_*` for the e-commerce site, `<ENV>_ADMIN_*` for the dashboard), on the Dev or STG site of step 3. A step that needs another user: `waiting: sign in to <environment> as <user>`. If the permission check refuses a sign-in: `waiting: sign in to <environment>`. Never repeat a password in a reply, log, screenshot or comment.
6. **Replay** the work item's repro steps on the site through the website only. Needs data or a user it lacks, or steps that delete or bulk-change data: write a question and end `waiting: Q-<n>`. Write all steps in one runner script; compare numbers as text and take a screenshot only as evidence. Screenshots go to `<state>/screens/`, and crop out tokens, passwords and other clients' personal data.
7. **Judge.** Pass: the actual result equals the work item's expected result and the runner reports no slow step (10 seconds). A slow step on a screen the fix touches: `failed: slow: <step> <time>`. Fail: write `VERIFY.md`, keep the screenshots, post nothing, end `failed: fix not verified: <what was seen>`.
8. **Post** (pass only). The QA reporter is the work item's creator (`System.CreatedBy`: id, display name, unique name). Fill the repo's verified-fix shape from `texts.md`; when it has none, write this shape into `texts.md` first: @mention the QA reporter and say the bug is resolved; **Root cause** in one plain sentence a tester understands (for example "the client has 3 requests so the statement took the last request"); **Tested after the merge** with the environment and the steps replayed, no build or deploy times; **Result** in bold on its own line; one `{{img:<file name>}}` placeholder per screenshot; no retest or close request. Style: English, short, no AI attribution, only what was run.
   - Azure DevOps: check with `-DryRun`, then run `scripts/ado-comment.ps1` next to this file: organization and project from the registry's Tracker cell, `-Id`, `-HtmlFile`, `-Images`, `-AssignTo "<display name> <<unique name>>"`, and the env file and token key from the registry's Token cell. Record the `commentId` it prints. If it reports the comment posted but the assignment failed, record the comment id and end `failed: assignment failed after the comment was posted`.
   - GitHub: no images; `gh issue comment <id>` with the text and a line listing the saved screenshot paths, then `gh issue edit <id> --add-assignee <creator>`.
9. **Record** `<state>/VERIFY.md`: environment, containers and build times, merge time, steps replayed, result, screenshot paths, comment id. End `done: <work item link>`.

## Inputs
The work item or feature description, its PR, `DIAGNOSIS.md`, registry rows, the deployed site.

## Outputs
Screenshots in `<state>/screens/`, `VERIFY.md`, and on a pass one comment and one assignment; the repo's `texts.md` when it lacked a verified-fix shape; appended `STATUS.md`.

## Status
`done: <link>`, `waiting: Q-<n>`, `waiting: <reason>` (not merged yet, not deployed yet, sign in to `<environment>`), or `failed: <reason>`. Never posts, assigns or changes the state on any status but `done`. Ends with exactly one status line.
