---
name: ai-hub-setup
description: Set up, check or repair the AI hub links on this machine, add a shared skill, or register a repo. Use on a new machine, after installing or updating a skill, when a skill or the global rules are missing in Claude or Codex, or when the user says "set up the hub", "check the hub", "add this repo to the hub".
---

# AI hub setup

The hub is the git repo the user cloned. Each skill and rule file exists once, in the hub; every other location is a link to it.

Skills live at `<hub>/agents/skills/<category>/<name>/SKILL.md`. Agents only find skills one level deep, so each skill also gets a flat link in `~/.agents/skills` and `~/.claude/skills`.

## Target state

| Location | Must be | Points to |
|---|---|---|
| `~/.ai-hub` | directory junction | the hub repo |
| hub git config `core.hooksPath` | `.githooks` | – |
| `~/.agents` | real folder (keeps the installer's `.skill-lock.json`) | – |
| `~/.agents/skills` | real folder holding only junctions, plus `synced` | – |
| `~/.agents/skills/<name>`, one per hub skill | directory junction | `~/.ai-hub/agents/skills/<category>/<name>` |
| `~/.claude/skills/<name>`, one per hub skill | directory junction | `~/.agents/skills/<name>` |
| `~/.claude/agents/<name>.md`, one per `investigator.md`-style file in `<hub>/agents/subagents/<name>/` (only the agent file, never its helper files) | file symbolic link | `~/.ai-hub/agents/subagents/<name>/<name>.md` |
| `~/.claude/CLAUDE.md` | file whose only line is `@~/.ai-hub/agents/AGENTS.md` | – |
| `~/.claude/settings.json` `permissions.allow` | contains `Read(~/.ai-hub/**)` | – |
| `~/.claude/settings.json` `skillOverrides` | `user-invocable-only` for every hub skill not listed in `<hub>/agents/visible-skills.local.md` and not `ai-hub-setup`; no entry for the listed ones | – |
| `~/.codex/AGENTS.md` | file symbolic link (needs Windows Developer Mode) | `~/.ai-hub/agents/AGENTS.md` |
| `~/.copilot/skills/<name>`, `~/.config/opencode/skills/<name>`, `~/.gemini/skills/<name>`, `~/.gemini/antigravity/skills/<name>`, only where that tool folder already has skill entries | directory junction | `~/.agents/skills/<name>` |
| every row under "Repo links" in `~/.ai-hub/projects/registry.md`, only where the repo exists on this machine | directory junction | the row's target |

Every hub skill is linked. Which ones Claude sees is the `skillOverrides` row: the visible names are in `<hub>/agents/visible-skills.local.md` (written by the workflow UI, `npm run hub`; if the file is missing, the visible ones are `verify-fix` and the five bug skills `bug-fixer` runs). A hidden skill still runs when the user types `/<name>`. Leave other `skillOverrides` entries (plugin skills) alone; the workflow UI writes this row when the user applies a setup, so Check only compares it.

Leave alone, and skip in every check: both `synced` folders (claude.ai sync owns them), Orca's skills (real folders written by `orca skills install`; the names come from `orca skills list`), plugin folders, credentials, sessions.

## Set up or repair

1. For each row, look at what is at the location now.
2. Correct: leave it. Missing: create it.
3. Wrong (a real folder or file where a link belongs, or a link to the wrong place): show the user what is there and ask before replacing it. Back it up first if it holds anything not in the hub.
4. Delete a junction as a link only; never recurse into it.
5. Write text files as UTF-8 without BOM.
6. File symbolic links: Windows PowerShell 5.1 asks for admin even with Developer Mode on; `mklink` from cmd does not.

Done when every row is correct.

## Check

Report one line per row: OK, missing or wrong. Also check:
- every `~/.claude/skills/<name>` resolves to a folder with a `SKILL.md`;
- no skill name appears both in `~/.claude/skills` and in an enabled plugin;
- every path in `~/.ai-hub/projects/registry.md` exists, or is marked as not on this machine.

End with `ALL OK` or the number of problems.

## Add a shared skill

0. A new skill must fill a gap the existing skills leave; say which gap before adding it.
1. Install for the agents in use only: `npx skills add <repo> -a claude-code -a codex`. Other targets refill dozens of copy folders under `~/`.
2. The installer leaves a real folder at `~/.agents/skills/<name>` (skip Orca's own skills). Suggest a category (an existing folder under `<hub>/agents/skills/`), confirm with the user, and move the folder there.
3. Run Set up to create both flat links, then commit in the hub.

## Register a repo

Add one row to the Repos table in `~/.ai-hub/projects/registry.md` (path, agent rules, project skills, docs/glossary, task state), and any links to "Repo links". Add the repo to a system in the Systems table (as its main repo or a related repo); the workflow UI does both. Pointers only. Commit.
