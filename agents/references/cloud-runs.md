# Cloud runs

Facts for scheduled bug runs in the cloud. Read before changing `agents/chains/`, `.github/workflows/bug-gate.yml` or the cloud scheduled task.

## Flow

1. `bug-gate` (GitHub Actions, hourly at :07 UTC, no Claude) reads `settings.json` on the hub branch `bug-runs`, runs `agents/chains/gate.mjs`, and on queued bugs commits `queue.json` to `bug-runs` (`agents/chains/push-queue.mjs`) and sends a `repository_dispatch` (`event_type=bug-gate`).
2. That event fires the cloud scheduled task `scheduled-bugs-store` (`trig_EXAMPLE`) through a GitHub event trigger on `<owner>/ai-hub`. Its own cron is `0 0 1 1 *` so it only runs from the event.
3. The task follows `agents/chains/scheduled-bugs.md`.

## Settings

`agents/chains/settings.mjs` defines the shape, shared by the gate and the workflow UI:

- `runner`: `cloud` or `local`. With `local` the gate queues nothing.
- `openPRs`: one setting for the whole office.
- `office`: `enabled`, `days` (0 is Sunday), `from`, `to`, `timezone`.
- `systems`: a list of `name`, `enabled`, `days`, `from`, `to`, `timezone`, `pick` and `tracker` (`org`, `project`, `repo`). `name` is also the run state folder. A system without `tracker` cannot be switched on; `tracker` is edited only in the file.

A system's bugs are queued only when office hours and its own window are both open, each read in its own timezone. Bugs are limited to the tracker's project, picked ones included; a bug two systems return goes to the first in the list; each system has its own limit of 3. A bad office or Runner value fails the job. A bad open system, or a failed tracker query, is skipped, the others are still queued and fired, and the job then fails naming it.

An old single-schedule file is read as: office hours on all week 00:00 to 24:00 Africa/Cairo, and one system per old `repos` entry with the old window, on/off and picks. The next save from the UI rewrites it.

The workflow UI writes `settings.json` to `bug-runs` on Apply setup, one commit per change; it never writes `main`. Deleting a system removes its schedule, or resets it to the default when it has a `tracker`; creating a system does the same to an old entry of that name, and Apply setup does it to every entry that matches no system. A save or removal that cannot fetch `bug-runs` fails. A push rejected because `bug-runs` moved is retried once, by the UI and by the gate.

## Where secrets live

| Secret | Where | Used by |
|---|---|---|
| Azure DevOps PAT for the cloud task | claude.ai/code → environment selector under the message box → hover **Default** → gear → **Network secrets**: type **Basic**, host `dev.azure.com`, username any text, password the PAT | git and REST calls in the cloud run; the proxy adds the header, the session never sees it |
| Azure DevOps PAT for the gate | GitHub repo → Settings → Secrets and variables → Actions → `ADO_PAT` | `collect-bugs.mjs` in `bug-gate` (read scopes are enough) |

The Default environment's **Network access** must list `dev.azure.com`, or the cloud run cannot reach Azure DevOps.

## Gotchas

- Cloud tasks attach GitHub repos only; Store (Azure DevOps) is cloned inside the run.
- Cloud tasks clone `main` of the hub: changes to `agents/chains/` or the skills reach the run only after merge.
- `active-cycles.local.md` is gitignored, so the cloud run takes the first Bug plan in `agents/cycles.md`.
- Hub subagents are not registered in a cloud session; the run dispatches `general-purpose` agents told to follow the subagent file.
- Pushing `.github/workflows/*` from this machine needs the `gh` login's `workflow` scope (`gh auth refresh -h github.com -s workflow`).
- Cloud scheduled tasks cannot be deleted through the API; delete them at claude.ai/code/routines.
