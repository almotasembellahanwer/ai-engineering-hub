# Bug task contract

Shared by `diagnose-bug`, `red-green-test`, `fix-bug`, `review-change`, `ship-pr`, `verify-fix` and the `bug-fixer` subagent. Each skill runs alone or inside `bug-fixer` and follows this file.

## Arguments

Every skill takes the bug id (or, for `review-change` on a branch with no bug, the branch) plus options: `mode=scheduled` and `workspace=worktree`. Options are not part of the id. A skill that does not use an option ignores it. `verify-fix` also takes `on <site URL>`: the site to test and sign in to; it must match one of the registry's site URLs, otherwise ask.

## Repo settings

Read the repo's rows in `~/.ai-hub/projects/registry.md`: the Repos table (agent rules, task state) and the Bug fixing table (tracker, token, branches, worktree, PR reviewers, conventions, bug evidence). Follow the rules files they point to. When the repo has no row or a cell is empty, use the default:

| Setting | Default |
|---|---|
| Tracker | From `git remote get-url origin`: `dev.azure.com` or `visualstudio.com` is Azure DevOps, `github.com` is GitHub. Anything else: ask the user to paste the bug (scheduled: write the question and end with `waiting: Q-<n>`). |
| Base branch | The remote default branch (`git symbolic-ref refs/remotes/origin/HEAD`). |
| Prod branch | None, so no bug counts as a production bug. |
| Task state | `.scratch/<task>/` in the main checkout, kept out of commits. |
| Worktree | `<repo folder>-wt/bug-<id>`, next to the repo. |
| Conventions | Title and commit message `bug #<id>: <summary>`; description as in `ship-pr`. |
| PR reviewers | None. |
| Bug evidence | Code, git history and tests only. |
| Environments | None: ask the user for the site (scheduled: write the question and end with `waiting: Q-<n>`). |
| Deploy check | None: ask the user to confirm the deployment (scheduled: write the question and end with `waiting: Q-<n>`). |
| Texts | None: write the comment as a question for the user instead of posting it. |
| DevOps owner | None: an environment cause becomes a question instead of an assignment. |
| STG access | Reachable directly. A VPN entry names the client and profile to connect with. |

## Task folder

`<state>` is the repo's task state with `<task>` replaced by `bug-<id>` (or, for a branch with no bug, the branch name with `/` written as `-`). It lives in the main checkout also when the work happens in a worktree, and is never committed.

| File | Owner | Content |
|---|---|---|
| `workitem.md` | `diagnose-bug` | Work item as plain text, attachments listed |
| `DIAGNOSIS.md` | `diagnose-bug` | Root cause in one sentence, numbered evidence tagged `[proven]` or `[inferred]`, the fix as `path:line -> change`, tier, production flag, `Workspace:`, `Branch:` and `Base:` |
| `TESTS.md` | `red-green-test` (`## Red`), `fix-bug` and `review-change` (`## Green`) | `## Red`: test name, command, failure output line. `## Green`: build and test commands with pass and fail counts |
| `REVIEW.md` | `review-change` | Findings with severity, `file:line` and disposition |
| `QUESTIONS.md` | any skill | Questions in the format below |
| `STATUS.md` | any skill | One appended line per run: `<yyyy-MM-dd HH:mm> <skill> <status>` |
| `VERIFY.md`, `screens/` | `verify-fix` | Environment, build, merge time, steps replayed, result, screenshot paths and the comment id; the screenshots |

## Status

Every skill ends its reply with exactly one status line and appends the same status to `<state>/STATUS.md` after the date and its name. A skill's status is everything after its name on its last line there.

- `done`: outputs written, the next skill may start. `ship-pr` adds the PR link: `done: <PR link>`.
- `waiting: Q-<n>`: blocked on a question, in `QUESTIONS.md` (scheduled) or in chat (interactive).
- `waiting: <reason>`: blocked on a condition that clears by itself, such as `not merged yet`, `not deployed yet` or `sign in to <environment>`. Run the skill again later.
- `failed: <reason>`: an error the skill could not recover from, such as a build broken before the change, an unreachable tracker, or an unmet entry check.
- `skipped: <reason>`: the step does not apply. The chain treats `skipped` from `red-green-test` as `done`, and from `diagnose-bug` as stop.

## Modes

- **interactive** (default): questions go to the chat. `DIAGNOSIS.md` is written only after the user agrees with the diagnosis.
- **scheduled** (`mode=scheduled`): nobody can answer. Questions go to `QUESTIONS.md`, `DIAGNOSIS.md` is written as soon as it is complete, and a skill that needs an answer stops with `waiting: Q-<n>`.
- Agents that cannot ask, such as the per-bug agents of a several-bug run, always run in scheduled mode. Their diagnoses are written without agreement and shown in the report.

## Entry checks

Verify the required inputs before acting. A missing file or section returns `failed: missing <file or section>`; any other unmet entry condition returns `failed: <reason>`. A skill never redoes an earlier skill's step.

## Questions

Interactive: ask in chat, numbering from `Q-1` in that run. Scheduled, and several bugs: append to `<state>/QUESTIONS.md` and show all open questions together at the end of the run, numbering from the highest `Q-<n>` already in the file. Format:

```markdown
## Q-<n> bug <id>: <question in one line>
Evidence:
1. <quote with its source: query row, log line, file:line>
Recommended: <the answer you would choose, and why, in one line>
Answer:
```

## Resume

A run that stopped on `waiting: Q-<n>` continues when the user fills `Answer:` under that question and runs the chain or the skill again. A skill that finds its question answered uses the answer and writes no new question for it; a question with an empty `Answer:` is still open, so the skill returns `waiting: Q-<n>` again with the same number. The chain restarts at the first skill whose last status line in `STATUS.md` is not `done`.

## Models

| Work | Model, effort |
|---|---|
| `diagnose-bug`, `red-green-test`, `review-change` | Opus, medium |
| The build and test runs that decide the sure check (`ship-pr` step 2) | Opus, medium |
| `fix-bug` (the fix and the simplification) | Sonnet, medium |
| The rest of `ship-pr` and `verify-fix` | the session model |
| Inside `bug-fixer` | all of the above run on the agent's own model (Sonnet, medium) |

Run each piece in an agent spawned with that model and effort. A session that already runs the right model does the work itself. Agents that cannot choose a model per sub-agent, or cannot spawn one, use their own.

## Safety

The approval for the outward steps of `ship-pr` is given once: commit, push, opening the PR, adding reviewers and linking work items need no further confirmation when the sure check holds. No merge, no force-push, no deploy.

Dev and STG are open for testing. `diagnose-bug` and `verify-fix` may sign in to their websites and write through them (create and link test data) without asking. Sign in through the site runner (`site-runner.md`), which reads the registry's test user itself; never read, type or repeat a password yourself. Database access stays SELECT only. Production is never tested, written or used as evidence for a comment.

Environment problems are reported, never fixed: no container restarts, no disk cleanup, no config changes on any environment.

Work-item comments, assignments and the state change to Committed are allowed only as `diagnose-bug` and `verify-fix` describe them, with the texts from the repo's texts file. Never print or log a token.
