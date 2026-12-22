# Scheduled bug run

Instructions for the cloud scheduled task. The GitHub Actions workflow `bug-gate` decides each hour, without Claude, whether there is work: it reads `settings.json` on the `bug-runs` branch (Runner, office hours, each system's schedule, Open PRs), runs the collector, writes `queue.json` there and fires this task only when a bug is queued. The run starts in the hub checkout with no local machine access. Azure DevOps authentication is added by the environment's network proxy: never look for, set, print or log a token, and never put credentials in URLs or headers.

Setup facts, secrets and gotchas: `~/.ai-hub/agents/references/cloud-runs.md`.

## Repos

| Repo | Org | Project | Git repo | Base |
|---|---|---|---|---|
| Store | `example-org` | `Retail` | `store-api` | `Dev` |

## Setup

1. `ln -sfn "$PWD" ~/.ai-hub` so every `~/.ai-hub/...` path in the skills resolves to this checkout.
2. Run state lives on the hub branch `bug-runs`. `git fetch origin bug-runs`; if it exists, `git worktree add ../runs bug-runs`, otherwise `git worktree add --orphan -b bug-runs ../runs`. The state folder for a repo is `../runs/<repo>/`.
3. Clone each repo: `git clone https://dev.azure.com/<org>/<project>/_git/<git repo> ../<repo>`.

## Pick bugs

Read `../runs/queue.json`. If it is missing or its `at` is more than two hours old, stop and report `no queue`. Its `bugs` list holds each bug to work on (`repo`, `id`, `action`, `reason`) and `openPRs` holds the PR setting.

## Fix

The bug fixer is the first plan's `bug fixer` in the Bug section of `agents/cycles.md`.

For every `start` or `resume`, in one message, dispatch a `general-purpose` agent with this prompt:

> Read `~/.ai-hub/agents/subagents/<agent>/<agent>.md` and follow it as your instructions for bug `<id>` with `mode=scheduled workspace=worktree` and `pr=off` when the queue's `openPRs` is false. Repo: `<abs path of ../<repo>>`. These override the registry for this run: task state `<abs path of ../runs/<repo>>/bug-<id>/`, worktree `<abs path of ../<repo>-wt>/bug-<id>`, tracker auth by the network proxy (call the Azure DevOps REST API and git without a token). Return your final report.

If the bug fixer is `main session`, follow that file yourself for each bug, one after another.

## Save state

After every agent returns, even on failure: in `../runs`, delete `queue.json`, `git add -A`, commit as `runs: <yyyy-MM-dd HH:mm> <ids>` and `git push origin bug-runs`. Never commit inside the repo clones except what the bug fixer's own steps commit and push.

## Report

End with one line per bug from the queue (id, decision, and the bug fixer's status line when it ran), then every open question. The user answers a question by filling `Answer:` in `<repo>/bug-<id>/QUESTIONS.md` on the `bug-runs` branch; the next run resumes it.
