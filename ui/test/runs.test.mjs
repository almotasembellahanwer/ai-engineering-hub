import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readState } from '../lib/hub.mjs';

async function makeHub({ main = 'Shop', taskState = {}, related = [] } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-runs-'));
  const names = [main, ...related];
  const repos = Object.fromEntries(names.map((name) => [name, path.join(root, 'repos', name)]));
  const registry = [
    '# Project registry',
    '',
    '## Systems',
    '',
    '| System | Active | Main repo | Related repos |',
    '|---|---|---|---|',
    `| Shop | yes | ${main} | ${related.join(', ')} |`,
    '',
    '## Repos',
    '',
    '| Repo | Path | Agent rules | Project skills | Docs / glossary | Task state |',
    '|---|---|---|---|---|---|',
    ...names.map((name) => `| ${name} | \`${repos[name]}\` | – | – | – | ${taskState[name] ?? '–'} |`),
    '',
  ].join('\n');
  const config = { registryFile: path.join(root, 'registry.md'), visibleSkillsFile: path.join(root, 'visible.md'), hubSkillsDir: path.join(root, 'skills'), cyclesFile: path.join(root, 'cycles.md'), activeCyclesFile: path.join(root, 'active.md'), subagentsDir: path.join(root, 'subagents') };
  await mkdir(config.hubSkillsDir);
  await writeFile(config.registryFile, registry);
  return { config, repos };
}

async function writeStatus(repo, folder, lines, stateDir = '.scratch') {
  const dir = path.join(repo, stateDir, folder);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'STATUS.md'), `${lines.join('\n')}\n`);
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

async function addCloud(config, files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-cloud-'));
  const [remote, runner, hub] = ['remote.git', 'runner', 'hub'].map((name) => path.join(root, name));
  git(root, 'init', '--quiet', '--bare', remote);
  git(root, 'init', '--quiet', hub);
  git(hub, 'remote', 'add', 'origin', remote);
  config.hubDir = hub;
  if (!files) return hub;
  git(root, 'init', '--quiet', runner);
  git(runner, 'config', 'user.name', 'test');
  git(runner, 'config', 'user.email', 'test@example.invalid');
  for (const [name, lines] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(runner, name)), { recursive: true });
    await writeFile(path.join(runner, name), `${lines.join('\n')}\n`);
  }
  git(runner, 'add', '.');
  git(runner, 'commit', '--quiet', '-m', 'runs');
  git(runner, 'push', '--quiet', remote, 'HEAD:refs/heads/bug-runs');
  return hub;
}

async function shopRuns(config) {
  return (await readState(config)).systems[0].runs;
}

test('a bug folder is one run with the last status line and its time as written', async () => {
  const { config, repos } = await makeHub();
  await writeStatus(repos.Shop, 'bug-41', ['2026-11-01 09:00 diagnose-bug done', '2026-11-01 09:30 fix-bug failed: build broken']);
  assert.deepEqual(await shopRuns(config), [{ bug: 41, result: 'fix-bug failed: build broken', at: '2026-11-01 09:30', pr: null, cost: null }]);
});

test('the PR link comes only from a ship-pr done line with an http link', async () => {
  const { config, repos } = await makeHub();
  await writeStatus(repos.Shop, 'bug-1', ['2026-11-01 09:00 ship-pr done: https://example.test/pr/7', '2026-11-02 09:00 verify-fix waiting: not deployed yet']);
  await writeStatus(repos.Shop, 'bug-2', ['2026-11-01 08:00 review-change done: https://example.test/not-a-pr']);
  await writeStatus(repos.Shop, 'bug-3', ['2026-11-01 07:00 ship-pr done: javascript:alert(1)']);
  assert.deepEqual((await shopRuns(config)).map((run) => [run.bug, run.pr]), [[1, 'https://example.test/pr/7'], [2, null], [3, null]]);
});

test('a room lists the 20 newest runs across its repos, newest first', async () => {
  const { config, repos } = await makeHub({ related: ['Shared'] });
  for (let day = 1; day <= 22; day += 1) {
    const repo = day % 2 ? repos.Shop : repos.Shared;
    await writeStatus(repo, `bug-${day}`, [`2026-11-${String(day).padStart(2, '0')} 09:00 fix-bug done`]);
  }
  assert.deepEqual((await shopRuns(config)).map((run) => run.bug), [22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
});

test('the registry task state column says where the bug folders are', async () => {
  const { config, repos } = await makeHub({ related: ['Shared'], taskState: { Shop: '`work/<task>/`', Shared: '`notes/<task>/`' } });
  await writeStatus(repos.Shop, 'bug-5', ['2026-11-01 09:00 fix-bug done'], 'work');
  await writeStatus(repos.Shared, 'bug-6', ['2026-11-02 09:00 fix-bug done'], 'notes');
  assert.deepEqual((await shopRuns(config)).map((run) => run.bug), [6, 5]);
});

test('a task state that names another repo is read in that repo', async () => {
  const { config, repos } = await makeHub({ related: ['Shop worktrees'], taskState: { Shop: '`work/<task>/`', 'Shop worktrees': 'Shop `.scratch/<task>/`' } });
  await writeStatus(repos.Shop, 'bug-6', ['2026-11-02 09:00 fix-bug done']);
  await writeStatus(repos['Shop worktrees'], 'bug-7', ['2026-11-03 09:00 fix-bug done']);
  assert.deepEqual((await shopRuns(config)).map((run) => run.bug), [6]);
});

test('a short repo name matches the one registry repo that only adds a bracketed note', async () => {
  const { config, repos } = await makeHub({ main: 'Shop (B2B)', related: ['Shop worktrees'], taskState: { 'Shop (B2B)': '`work/<task>/`', 'Shop worktrees': 'Shop `.scratch/<task>/`' } });
  await writeStatus(repos['Shop (B2B)'], 'bug-6', ['2026-11-02 09:00 fix-bug done']);
  assert.deepEqual((await shopRuns(config)).map((run) => run.bug), [6]);
});

test('a repo name that matches no repo, or more than one, is not guessed', async () => {
  const { config, repos } = await makeHub({ main: 'Shop (B2B)', related: ['Shop (B2C)', 'Tools'], taskState: { 'Shop (B2B)': '`work/<task>/`', 'Shop (B2C)': '`work/<task>/`', Tools: 'Shop `.scratch/<task>/`' } });
  for (const repo of Object.values(repos)) await writeStatus(repo, 'bug-8', ['2026-11-02 09:00 fix-bug done']);
  assert.deepEqual(await shopRuns(config), []);
});

test('missing paths, other folders and missing status files give no runs', async () => {
  const { config, repos } = await makeHub({ related: ['Gone'] });
  await writeStatus(repos.Shop, 'wi-9', ['2026-11-01 09:00 fix-bug done']);
  await mkdir(path.join(repos.Shop, '.scratch', 'bug-10'), { recursive: true });
  assert.deepEqual(await shopRuns(config), []);
});

test('a malformed last line falls back to the last parseable line', async () => {
  const { config, repos } = await makeHub();
  await writeStatus(repos.Shop, 'bug-11', ['2026-11-01 09:00 fix-bug done', 'notes written by hand']);
  await writeStatus(repos.Shop, 'bug-12', ['notes written by hand']);
  assert.deepEqual((await shopRuns(config)).map((run) => [run.bug, run.result]), [[11, 'fix-bug done']]);
});

test('main session is read as one skill name', async () => {
  const { config, repos } = await makeHub();
  await writeStatus(repos.Shop, 'bug-13', ['2026-11-01 09:00 main session done: https://example.test/pr/9']);
  await writeStatus(repos.Shop, 'bug-14', ['2026-11-01 08:00 main session failed: build broken', '2026-11-01 08:30 main session']);
  assert.deepEqual((await shopRuns(config)).map((run) => run.result), ['main session done', 'main session failed: build broken']);
});

test('a done line carrying a link shows only done in the result', async () => {
  const { config, repos } = await makeHub();
  await writeStatus(repos.Shop, 'bug-15', ['2026-11-01 09:00 ship-pr done: https://example.test/pr/7']);
  assert.deepEqual((await shopRuns(config)).map((run) => [run.result, run.pr]), [['ship-pr done', 'https://example.test/pr/7']]);
});

test('an unreadable status file empties only its own run state', async () => {
  const { config, repos } = await makeHub({ related: ['Shared'] });
  await writeStatus(repos.Shop, 'bug-16', ['2026-11-01 09:00 fix-bug done']);
  await writeStatus(repos.Shared, 'bug-17', ['2026-11-01 09:00 fix-bug done']);
  await mkdir(path.join(repos.Shop, '.scratch', 'bug-18', 'STATUS.md'), { recursive: true });
  assert.deepEqual((await shopRuns(config)).map((run) => run.bug), [17]);
});

test('cloud runs on the bug-runs branch show in the room of the repo their folder names', async () => {
  const { config } = await makeHub({ main: 'Shop (B2B)', related: ['Shop worktrees'], taskState: { 'Shop worktrees': 'Shop `.scratch/<task>/`' } });
  await addCloud(config, {
    'Shop/bug-21/STATUS.md': ['2026-11-04 09:00 ship-pr done: https://example.test/pr/21'],
    'Elsewhere/bug-22/STATUS.md': ['2026-11-04 09:00 fix-bug done'],
    'Shop/bug-23/DIAGNOSIS.md': ['no status here'],
  });
  assert.deepEqual(await shopRuns(config), [{ bug: 21, result: 'ship-pr done', at: '2026-11-04 09:00', pr: 'https://example.test/pr/21', cost: null }]);
});

test('a bug both local and in the cloud shows once, the newer one', async () => {
  const { config, repos } = await makeHub();
  await writeStatus(repos.Shop, 'bug-31', ['2026-11-01 09:00 fix-bug done']);
  await writeStatus(repos.Shop, 'bug-32', ['2026-11-05 09:00 review-change done']);
  await addCloud(config, {
    'Shop/bug-31/STATUS.md': ['2026-11-03 09:00 review-change failed: tests red'],
    'Shop/bug-32/STATUS.md': ['2026-11-02 09:00 fix-bug done'],
  });
  assert.deepEqual((await shopRuns(config)).map((run) => [run.bug, run.result]), [[32, 'review-change done'], [31, 'review-change failed: tests red']]);
});

test('the 20 newest runs are counted across local and cloud together', async () => {
  const { config, repos } = await makeHub();
  const cloud = {};
  for (let day = 1; day <= 22; day += 1) {
    const line = `2026-11-${String(day).padStart(2, '0')} 09:00 fix-bug done`;
    if (day % 2) await writeStatus(repos.Shop, `bug-${day}`, [line]);
    else cloud[`Shop/bug-${day}/STATUS.md`] = [line];
  }
  await addCloud(config, cloud);
  assert.deepEqual((await shopRuns(config)).map((run) => run.bug), [22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
});

test('without a bug-runs branch only local runs show', async () => {
  const { config, repos } = await makeHub();
  await writeStatus(repos.Shop, 'bug-41', ['2026-11-01 09:00 fix-bug done']);
  await addCloud(config, null);
  assert.deepEqual((await shopRuns(config)).map((run) => run.bug), [41]);
});

test('a git error while reading cloud run state leaves only local runs', async () => {
  const { config, repos } = await makeHub();
  await writeStatus(repos.Shop, 'bug-51', ['2026-11-01 09:00 fix-bug done']);
  const hub = await addCloud(config, {
    'Shop/bug-52/STATUS.md': ['2026-11-02 09:00 fix-bug done'],
    'Shop/bug-53/STATUS.md': ['2026-11-03 09:00 fix-bug done'],
  });
  git(hub, 'fetch', '--quiet', 'origin', 'bug-runs');
  const blob = git(hub, 'rev-parse', 'origin/bug-runs:Shop/bug-52/STATUS.md').trim();
  await rm(path.join(hub, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
  assert.deepEqual((await shopRuns(config)).map((run) => run.bug), [51]);
});
