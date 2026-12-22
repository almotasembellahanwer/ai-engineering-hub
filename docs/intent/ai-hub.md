# Intent: AI workflow hub

Confirmed 2026-11-16.

- **Outcome:** `repo_home` is a private GitHub repo and the single control center for AI work. It holds the shared skills (the one real copy), one global `AGENTS.md` with preferences and rules, the `ai-hub-setup` skill for upkeep, and a registry pointing to each repo's own rules, skills, docs and task-state folders.
- **User:** me, switching between Claude Code and Codex (directly or through Orca), across several repos, in parallel.
- **Why now:** too many unused or duplicate skills, context lost when switching agents or repos, nothing versioned.
- **Success:** any agent opened anywhere gets the same skills and preferences; from the hub it can find any repo's rules and task state; the `ai-hub-setup` Check reports all OK; a fresh clone plus running `ai-hub-setup` reproduces the setup.
- **Constraint:** project content (memory, task state, glossaries) stays in its own repo and is never pushed from here. Every deletion is backed up first.
- **Out of scope:** moving project files into the hub; changing tool-managed folders (`~/.claude/skills/synced`, plugins, credentials, sessions); Cursor/Copilot; committing to project repos.

## Rules

- Skills: one real copy in `agents/skills/<category>/`. Every other location is a link, never a copy. Exceptions: claude.ai-synced skills, plugin skills, and project-only skills inside a project repo.
- Preferences: one `agents/AGENTS.md`, read by every agent.
- Project knowledge: lives in the project; the hub only points to it.

## Change log

- 2026-11-17: scripts replaced by the `ai-hub-setup` skill and one commit hook; skills grouped by category; paths updated to match.
