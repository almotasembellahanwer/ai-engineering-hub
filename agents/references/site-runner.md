# Site runner

Drives the Dev and STG dashboard and e-commerce sites with Playwright in one command. It reads the test user from the environments file, signs in, runs a steps script and prints one line per step. Run `npm install` once in `~/.ai-hub` if `playwright-core` is missing.

```
node ~/.ai-hub/agents/skills/testing/verify-fix/scripts/site.mjs --env dev --site admin --steps <steps.mjs> --state <state> --env-file <the registry's environments file>
```

`--env`: `dev` or `stg`. `--site`: `admin` (dashboard) or `eco` (e-commerce). `--slow-ms` defaults to 10000; `--headed` shows the window.

Write the steps script in `<state>`:

```js
export default async ({ page, timed, shot, log, origin }) => {
  await timed('statement page', async () => {
    await page.goto(`${origin}/<path>`);
    await page.locator('table tbody tr').first().waitFor();
  });
  log(JSON.stringify(await page.$$eval('table tbody tr', (rows) => rows.map((row) => [...row.cells].map((cell) => cell.innerText)))));
  await shot('statement');
};
```

- Put the whole replay in one script and log only the values the check needs.
- Set filters through the form or the page's URL, then read the page back to confirm they took.
- Exit code 0: every step ran. 1: a step failed. 2: a step was slower than the limit.
- The signed-in profile is kept next to the environments file in `browser/`, so it stays out of commits.
