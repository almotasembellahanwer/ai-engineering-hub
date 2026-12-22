# Project registry

Pointers only; the content lives in each repo. Read a repo's row before working there. This copy holds sample data.

## Systems

Set with the workflow UI (`npm run hub`). Agents read only the repos of the `Active = yes` row.

| System | Active | Main repo | Related repos |
|---|---|---|---|
| Store | yes | Store API | Store worktrees, Common |
| Blog | | Blog | |

## Repos

| Repo | Path | Agent rules | Project skills | Docs / glossary | Task state |
|---|---|---|---|---|---|
| Store API | `D:\Work\store-api` | `AGENTS.md`, `CLAUDE.md` | `.claude/skills/` | `GLOSSARY.md`, `docs/` | `.scratch/<task>/` |
| Store worktrees | `D:\Work\store-api.worktrees` | same as Store API | same as Store API | Store API main-checkout paths | Store API `.scratch/<task>/` |
| Common | `D:\Work\common` | – | `.claude/skills/` | – | – |
| Blog | `D:\Work\blog` | – | – | `GLOSSARY.md`, `docs/` | – |

## Bug fixing

Read by the bug skills (`diagnose-bug`, `ship-pr`, `verify-fix` and the `bug-fixer` subagent). An empty cell means the default in `agents/references/bug-task-contract.md`. Cloud runs override the local paths and tokens below: see `agents/chains/scheduled-bugs.md`.

| Repo | Tracker | Token | Branches | Worktree | PR reviewers | Conventions | Bug evidence | Environments | Deploy check | Texts | DevOps owner | STG access |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Store API | Azure DevOps `example-org/Retail` | `ADO_PAT` in `.scratch/local-e2e.env` | base `dev`, STG `stg`, prod `main` | `D:\Work\store-api.worktrees` | Reviewer One | branch `bug/<id>` | `.claude/bug-tools/investigate.md` | `.scratch/environments.env`; keys `<ENV>_SITE_URL`, `_USER`, `_PASSWORD` | `.claude/bug-tools/deploy-check.md` | `.claude/bug-tools/texts.md` | DevOps owner | VPN profile saved locally |
