---
name: diagnose-bug
description: Fetch a bug from the repo's tracker, prepare its workspace, prove the root cause with evidence and set its tier, in any repo. Use as the first step of bug-fixer or alone when only a diagnosis is wanted ("diagnose bug 123", "find the root cause of 37500"). Never fixes anything.
argument-hint: <bug id> [mode=scheduled] [workspace=worktree]
---

# Diagnose bug

Follow `~/.ai-hub/agents/references/bug-task-contract.md` (repo settings, task folder, status line, modes, questions, safety). Bug: `$ARGUMENTS`. Run as an Opus agent, medium effort.

## Steps

1. **Collision check.** `git fetch origin`, then look for a `bug/<id>*` or `bugfix/<id>-*` branch (local or remote) and an open PR that names the id.
   - `<state>` has `STATUS.md`: this workflow's own earlier run. Resume it: keep its files, reuse the existing `bug/<id>` branch and workspace, and re-fetch `workitem.md`. Only another branch name or a PR from elsewhere is a collision.
   - No `STATUS.md`: any branch or PR hit is `skipped: collision: <what was found>`. A `<state>` folder here is another workflow's: interactive, ask in chat whether to resume it, and go on only after the yes; scheduled, `skipped: collision: state folder from another workflow`.
2. **Fetch.**
   - When the repo's bug evidence guide names a fetch script, use it.
   - Azure DevOps: the repo's Azure DevOps MCP work-item read tool when configured, else `GET https://dev.azure.com/<org>/_apis/wit/workitems/<id>?$expand=all&api-version=7.1` with the token from the registry. Never print or log the token.
   - GitHub: `gh issue view <id> --comments`.
   - Write `<state>/workitem.md` as plain text: title, type, state, severity, priority, steps, expected, actual, environment, comments, attachments (downloaded, or listed as unread), the parent's id and type.
   - Not a bug (type is not Bug, or a GitHub issue that asks for a feature): `skipped: not a bug`. Never classify from title words.
3. **Workspace.**
   - `workspace=worktree`: `git fetch origin <base>`, then `git worktree add <worktree> -b bug/<id> origin/<base>`.
   - Otherwise, main checkout: run `git status --porcelain`. If it shows changes and the current branch is the base, the prod branch, `stg`, `release/*` or another shared branch, stop and list the changes (`failed: dirty shared branch`). Otherwise commit them on the current branch by explicit path as `wip: <branch name>`, without pushing. Then `git fetch origin <base>` and `git switch -c bug/<id> origin/<base>`.
4. **Reproduce on Dev.** Before reading any code, replay the bug's steps on the Dev website with the site runner (`~/.ai-hub/agents/references/site-runner.md`), which signs in with the registry's test user; create the test data the steps need. Note the exact time of the failing or passing action and take a screenshot into `<state>/screens/`. Then read the Dev logs (the repo's bug evidence guide names the tool, for example Portainer) for that time, ±5 minutes, and for the time QA reported.
   - **No error now:** post the texts file's "Not reproduced" comment to the QA reporter (the work item's Created By) with the screenshot. If the logs show an environment cause at QA's time (step 6), add its one cause line and the time it cleared. Assign the bug to the QA reporter, set its state to `Committed`, and stop with `skipped: not reproduced`.
   - **Error reproduces:** go on.
5. **Investigate the code.** Follow the `debugging-and-error-recovery` skill and the repo's bug evidence guide. Every claim needs an evidence line: `file:line`, a log line with its timestamp, or a query row.
   - Production bug: the faulty lines also exist on the prod branch (`git fetch origin <prod>`, then `git show origin/<prod>:<path>`).
   - Cause proven from the code: go to step 7.
   - Not proven: compare Dev with STG. `git fetch origin`, then `git log origin/<stg>..origin/<base> --merges --oneline` lists the PRs merged into Dev but not into STG. Any found: write a question listing each PR number and title and stop with `waiting: Q-<n>`.
   - Same code on Dev and STG: check that the STG site answers. If it does not and the registry names a VPN, open the VPN client, fill the registry's VPN user, click Connect on the saved profile (the client keeps the password) and check again; still unreachable, or the client asks for a password or code: stop with `waiting: connect the STG VPN`. Replay the steps on the STG website the same way as on Dev and read the STG logs at that time.
6. **Locate the failure.** From the logs of the environment that failed, name where it broke: a service down or restarting, a broker or database timeout while the service is up, a resource alarm (disk, memory), or a code exception. Compare with the same containers on the other environment.
   - **Environment cause:** post the texts file's DevOps comment with the cause, the log time, the time it cleared if it did, and the screenshot. Assign the bug to the registry's DevOps owner, leave its state, and stop with `skipped: environment: <cause>`. Never restart, clean or reconfigure anything.
   - **Code cause:** go on.
   - **Two screens or endpoints disagree:** read the same data on the client-facing one (e-commerce or mobile) and quote the story's text on which must match, before recommending a reference. Not readable, or it contradicts the story: `waiting: Q-<n>` with both values and no recommendation.
   - Nothing proven: write a question and stop with `waiting: Q-<n>`. Never fix a hypothesis, and never report an `[inferred]` line as the cause.
7. **Tier.**
   - **Easy:** one project, about 20 changed lines or fewer, no SQL, no migration, no message or API contract change, no new endpoint.
   - **Normal:** anything else that is not gated.
   - **Gated:** a production bug; a bug that did not reproduce on the dev environment on the first try; or a fix that needs a migration, a data repair, or a shared or public contract change. A Gated bug is fixed and tested like a Normal one, then waits for approval in `ship-pr`.
8. **Write `DIAGNOSIS.md`** (interactive: after the user agrees with the diagnosis; scheduled: now): the root cause in one sentence, the numbered evidence, the fix as `path:line -> change`, the tier, whether it is a production bug, and `Workspace: <path>`, `Branch: bug/<id>`, `Base: <base>`.

## Inputs
Bug id, registry rows, the tracker, the repo.

## Outputs
`workitem.md`, `DIAGNOSIS.md`, `screens/`, a workspace on `bug/<id>`, appended `STATUS.md`; on a no-repro or environment stop, one work-item comment and an assignment.

## Status
`done`, `waiting: Q-<n>`, `waiting: connect the STG VPN`, `failed: <reason>`, or `skipped: <reason>` (collision, not a bug, not reproduced, environment). Ends with exactly one status line.
