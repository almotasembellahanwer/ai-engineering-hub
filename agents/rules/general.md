# General rules

## Answers

- Answer exactly what was asked in 1-3 lines: the result first (yes/no or the fact), one short line of proof, then stop.
- Give evidence (file:line, rows, long reports) only when asked ("are you sure?", a write-up).
- Mark what is inferred versus proven.

## Code

- Code is comment-free in every repo and language, doc comments included. Names carry the meaning; the reason goes in the PR description or the chat.
- When editing a file, existing comments on unchanged lines stay as they are.
- Change only what was asked. No drive-by refactors or unrelated cleanups.
- Follow the repo's existing conventions and reuse its helpers before writing new ones.

## Verification

- Run the tests, build or linter before saying a task is done.
- While coding, run only the tests that cover the change; run the touched projects' full tests once, at the end. After a build of the current code, test with `--no-build` (dotnet); any code change needs a new build first.
- Search from the endpoint, handler or class name with a path or glob, not the whole repo.
- Report failures and skipped steps plainly, with the output.

## Safety

- Confirm first before anything destructive or outward-facing: force-push, delete, overwrite, send, publish, deploy.
- Committing, pushing a branch and opening a PR need no confirmation.
- Never print, log or commit secrets. Never put personal data in requests to outside services.
