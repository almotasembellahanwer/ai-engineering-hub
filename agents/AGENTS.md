# Global rules (all agents, all repos)

Edit only the hub copy: `~/.ai-hub/agents/AGENTS.md`.

@rules/general.md
@active-cycles.local.md

## Code

- This overrides any skill that allows comments, including `clean-code-guard`.

## Workflow

- Each cycle role is filled by the agent the Active cycles table names; the workflow UI sets it. Never hard-code an agent for a role.
- For bug or work-item numbers to solve, dispatch the Bug cycle's bug fixer once per bug (several bugs: in parallel, in one message), with `pr=off` when the Active cycles file says `Open PRs: off`.
- Feature cycle: run its roles in table order. After the reviewer's fixes, `qa`, `business` and `scope` check the diff against the spec in parallel, one message; then `simplifier` runs the `simplify` skill and `performance` checks the changed queries. Apply findings that hold up; whoever changes the code runs the tests (rules/general.md), and the main session runs the full suite itself once, before the PR. A line of the story text the diff does not meet blocks the PR until the user accepts the difference.
- `qa` also gets read-only Dev data: every distinct value, NULL included, of each column a changed query filters or joins on; the query's own totals on Dev (opening + lines = closing); and the old endpoint's or screen's output when one exists.
- When a subagent returns `waiting: Q-<n>`, ask the user, write the answer under `Answer:` in its `QUESTIONS.md` and dispatch it again.
- Each fix round, and each re-dispatch, is a new agent given pointers (spec, diff command, findings file, worktree). `SendMessage` is for steering an agent that is still running.
- The `investigator` is read-only. A replay that creates test data goes to a `general-purpose` agent with the site runner (`~/.ai-hub/agents/references/site-runner.md`), on Dev or STG.

## Where things live

- **Repos:** the active system is the `Active = yes` row of the Systems table in `~/.ai-hub/projects/registry.md`. Work in its main and related repos only; before working in one, read its Repos row and follow what it points to.
- **Switching agents:** the user runs the `handoff` skill; the next agent reads the document path the user gives it.
- **Hub upkeep** (new machine, new skill, new repo, broken links): the `ai-hub-setup` skill.
- Project knowledge (task notes, decisions, glossaries) stays in its repo; the hub holds pointers only.
