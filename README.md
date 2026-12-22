# AI Engineering Hub

A personal hub that turns Claude Code and Codex into a repeatable engineering team: shared skills, subagents and global rules that run real bug fixes and features from a tracker ticket to a reviewed pull request, plus a local workflow UI that schedules and supervises the agents.

This is a public showcase of my private hub. Project data, company names and third-party skills are left out; `projects/registry.md` holds sample data.

## What it does

- **Bug cycle:** a `bug-fixer` subagent takes one work item and runs it end to end: prove the root cause with evidence (`diagnose-bug`), write a regression test that fails for that reason (`red-green-test`), fix until the build and tests are green (`fix-bug`), get a fresh-agent review (`review-change`), open the PR (`ship-pr`), then replay the bug in a browser on the deployed Dev or STG site (`verify-fix`). Several bugs run in parallel, one agent each.
- **Feature cycle:** spec, architect, parallel implementers working test-first in isolated git worktrees (`implement-spec`, `implement`), then review, QA, business, scope, simplification and query-performance checks before the PR. Roles come from `agents/cycles.md`, never hard-coded.
- **Scheduled runs:** an hourly gate (`agents/chains/gate.mjs`, `.github/workflows/bug-gate.yml`) starts a cloud agent only when bugs are queued, with resumable run state.
- **Workflow UI (`ui/`):** a Node.js server and browser UI to pick the active system, choose which skills agents see, set office hours and limits, and run agents as terminals on the local machine. It includes an "Ask me" queue for agent questions and approvals, an orchestrator for judgment calls, and automatic context handoff and compaction for long runs.
- **Guardrails:** global rules in `agents/AGENTS.md` and `agents/rules/general.md`, and a pre-commit hook that blocks emails, tokens, private keys and broken encoding.

## Layout

| Path | What |
|---|---|
| `agents/AGENTS.md`, `agents/rules/` | Global rules for every agent |
| `agents/cycles.md` | Bug, Feature and Investigation cycles and their roles |
| `agents/skills/<category>/<name>/` | Skills for the bug and feature cycles, handoff, token audit and hub setup |
| `agents/subagents/` | `bug-fixer`, `implementer`, `investigator`, `orchestrator` |
| `agents/chains/` | Scheduled bug collection, selection and the hourly gate |
| `ui/` | Workflow UI, local runner and tests |
| `docs/` | Intent and ADRs |

## Run it

Needs Node 24.

```
npm install
npm test
npm run hub
```

## Stack

Node.js, Claude Code, Codex, GitHub Actions, Azure DevOps and GitHub APIs, xterm.js, node-pty, Playwright.

## License

MIT. See `LICENSE`.
