import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkSchedule, readSchedule, removeSchedule, saveSchedule, validateSchedule } from '../lib/schedule.mjs';
import { draftSchedule, schedulePayload } from '../public/office.js';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
}

async function makeHub() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'schedule-'));
  const [remote, hub, other] = ['remote.git', 'hub', 'other'].map((name) => path.join(root, name));
  git(root, 'init', '--quiet', '--bare', remote);
  for (const clone of [hub, other]) {
    git(root, 'init', '--quiet', clone);
    git(clone, 'config', 'user.name', 'test');
    git(clone, 'config', 'user.email', 'test@example.invalid');
    git(clone, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    git(clone, 'remote', 'add', 'origin', remote);
  }
  return { hub, remote, other };
}

async function publishFile(other, name, text) {
  if (git(other, 'ls-remote', '--heads', 'origin', 'bug-runs')) {
    git(other, 'fetch', '--quiet', 'origin', 'bug-runs');
    git(other, 'checkout', '--quiet', '-B', 'bug-runs', 'FETCH_HEAD');
  } else {
    git(other, 'checkout', '--quiet', '--orphan', 'bug-runs');
  }
  await writeFile(path.join(other, name), text);
  git(other, 'add', name);
  git(other, 'commit', '--quiet', '-m', name);
  git(other, 'push', '--quiet', 'origin', 'bug-runs');
}

async function addHook(repo, hooksDir, name, body) {
  const file = path.join(repo, hooksDir, name);
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
}

async function moveRemoteBeforePush({ hub, other }) {
  const slashed = other.replaceAll('\\', '/');
  const marker = `${hub.replaceAll('\\', '/')}/.git/moved`;
  await addHook(hub, '.git/hooks', 'pre-push', [
    `[ -f "${marker}" ] && exit 0`,
    `touch "${marker}"`,
    'unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_PREFIX',
    `cd "${slashed}"`,
    'git fetch --quiet origin bug-runs 2>/dev/null && git checkout --quiet -B bug-runs FETCH_HEAD || git checkout --quiet -B bug-runs',
    'echo state > state.txt && git add state.txt && git commit --quiet -m state && git push --quiet origin bug-runs',
  ].join('\n'));
}

const saved = (remote) => JSON.parse(git(remote, 'show', 'bug-runs:settings.json'));
const commits = (remote) => Number(git(remote, 'rev-list', '--count', 'bug-runs'));
const everyDay = [0, 1, 2, 3, 4, 5, 6];
const office = { enabled: true, days: everyDay, from: 0, to: 24, timezone: 'Africa/Cairo' };
const store = { name: 'Store', enabled: true, days: [0, 1], from: 8, to: 16, timezone: 'Europe/London', pick: [12] };
const idle = { name: 'Blog', enabled: false, days: [0, 1, 2, 3, 4], from: 7, to: 19, timezone: 'Africa/Cairo', pick: [] };
const input = (changes = {}) => ({ runner: 'cloud', openPRs: false, office, systems: [store, idle], ...changes });
const oldFile = JSON.stringify({ enabled: true, openPRs: true, days: [0], from: 9, to: 17, timezone: 'UTC', pick: [], note: 'keep' });

test('U9: an unpublished schedule reads the defaults, off and marked not published', async () => {
  const { hub } = await makeHub();
  const schedule = await readSchedule(hub);
  assert.deepEqual([schedule.published, schedule.office.enabled, schedule.runner, schedule.systems[0].enabled], [false, false, 'cloud', false]);
});

test('S1: office hours, schedules, Runner and Open PRs are published in one commit', async () => {
  const { hub, remote } = await makeHub();
  await saveSchedule(hub, input({ runner: 'local' }));
  assert.equal(commits(remote), 1);
  const file = saved(remote);
  assert.deepEqual([file.runner, file.openPRs, file.office], ['local', false, office]);
  assert.deepEqual(file.systems, [{ ...store, tracker: { org: 'example-org', project: 'Retail', repo: 'store-api' } }]);
  const result = await saveSchedule(hub, input({ openPRs: true, office: { ...office, from: 8 } }));
  assert.equal(result.pushed, true);
  assert.equal(commits(remote), 2);
  assert.deepEqual([saved(remote).openPRs, saved(remote).office.from, saved(remote).runner], [true, 8, 'cloud']);
  assert.equal(git(hub, 'worktree', 'list').trim().split('\n').length, 1);
});

test('S2: saving an unchanged schedule makes no commit', async () => {
  const { hub, remote } = await makeHub();
  await saveSchedule(hub, input());
  assert.equal((await saveSchedule(hub, input())).pushed, false);
  assert.equal(commits(remote), 1);
});

test('M6 and M7: the first save of an old file is one commit in the new shape that keeps unknown keys', async () => {
  const { hub, remote, other } = await makeHub();
  await publishFile(other, 'settings.json', oldFile);
  const { published, ...loaded } = await readSchedule(hub);
  assert.equal(published, true);
  assert.equal((await saveSchedule(hub, loaded)).pushed, true);
  assert.equal(commits(remote), 2);
  const file = saved(remote);
  assert.deepEqual(Object.keys(file).sort(), ['note', 'office', 'openPRs', 'runner', 'systems']);
  assert.deepEqual([file.note, file.office.enabled, file.systems[0].from, file.systems[0].tracker.project], ['keep', true, 9, 'Retail']);
});

test('M7 and S6: a save keeps keys and systems it does not know about, and the last save wins', async () => {
  const { hub, remote, other } = await makeHub();
  const stored = { ...input(), office: { ...office, color: 'red' }, systems: [{ ...store, from: 1, owner: 'me', tracker: { org: 'o', project: 'P', repo: 'R' } }, { ...idle, name: 'elsewhere' }] };
  await publishFile(other, 'settings.json', JSON.stringify(stored));
  await saveSchedule(hub, input({ systems: [{ ...store, tracker: { org: 'evil', project: 'x', repo: 'y' } }] }));
  const file = saved(remote);
  assert.deepEqual(file.systems.map((system) => system.name), ['Store', 'elsewhere']);
  assert.deepEqual([file.systems[0].from, file.systems[0].owner, file.systems[0].tracker.org, file.office.color], [8, 'me', 'o', 'red']);
});

test('S3: invalid values are rejected before anything is written, naming the office or system', async () => {
  const { hub, remote } = await makeHub();
  const cases = [
    [input({ office: { ...office, from: 20, to: 2 } }), /^Office hours: Hours/],
    [input({ office: { ...office, timezone: 'Nowhere' } }), /^Office hours: Timezone/],
    [input({ runner: 'moon' }), /Runner/],
    [input({ systems: [{ ...store, days: [7] }] }), /^Store: Days/],
    [input({ systems: [{ ...store, pick: ['-5'] }] }), /^Store: Picked/],
    [input({ systems: [{ ...store, pick: [0] }] }), /^Store: Picked/],
  ];
  for (const [bad, message] of cases) await assert.rejects(saveSchedule(hub, bad), { message });
  assert.equal(git(remote, 'for-each-ref').trim(), '');
});

test('picked bugs drop duplicates and days are sorted', () => {
  const [system] = validateSchedule(input({ systems: [{ ...store, pick: [12, 34, 12], days: [3, 1, 3] }] })).systems;
  assert.deepEqual([system.pick, system.days], [[12, 34], [1, 3]]);
});

test('S4: a system without tracker data cannot be switched on', async () => {
  const { hub, remote } = await makeHub();
  const wanted = input({ systems: [{ ...idle, enabled: true }] });
  await assert.rejects(checkSchedule(hub, wanted), /Blog is not set up for scheduled runs/);
  await assert.rejects(saveSchedule(hub, wanted), /Blog is not set up for scheduled runs/);
  assert.equal(git(remote, 'for-each-ref').trim(), '');
});

test('S5: a refused push fails with the reason from git', async () => {
  const { hub, remote } = await makeHub();
  await addHook(remote, 'hooks', 'pre-receive', 'exit 1');
  await assert.rejects(saveSchedule(hub, input()), /could not publish to bug-runs.*(rejected|declined)/);
  assert.equal(git(hub, 'worktree', 'list').trim().split('\n').length, 1);
});

test('D9: a push rejected because bug-runs moved is merged again and retried once', async () => {
  for (const existing of [true, false]) {
    const repos = await makeHub();
    if (existing) await publishFile(repos.other, 'settings.json', oldFile);
    await moveRemoteBeforePush(repos);
    assert.equal((await saveSchedule(repos.hub, input())).pushed, true);
    assert.equal(git(repos.remote, 'show', 'bug-runs:state.txt').trim(), 'state');
    assert.equal(saved(repos.remote).openPRs, false);
  }
});

test('U10: an unreachable remote still shows the cached values', async () => {
  const { hub } = await makeHub();
  await saveSchedule(hub, input());
  git(hub, 'remote', 'set-url', 'origin', path.join(hub, 'gone.git'));
  const schedule = await readSchedule(hub);
  assert.deepEqual([schedule.published, schedule.systems[0].from, schedule.systems[0].timezone], [true, 8, 'Europe/London']);
});

test('U11: unreadable settings are reported instead of thrown', async () => {
  for (const text of ['{', '{"systems":{}}', '{"office":{"days":5},"systems":[]}', '{"systems":[{"name":"Store","pick":"1"}]}']) {
    const { hub, other } = await makeHub();
    await publishFile(other, 'settings.json', text);
    assert.match((await readSchedule(hub)).error, /unreadable/);
  }
});

test('D12: removing a system schedule publishes it at once and a new one starts fresh', async () => {
  const { hub, remote, other } = await makeHub();
  const custom = { ...idle, name: 'Other', enabled: true, tracker: undefined, from: 2 };
  await publishFile(other, 'settings.json', JSON.stringify(input({ systems: [{ ...store, tracker: { org: 'o', project: 'P', repo: 'R' } }, custom] })));
  assert.equal((await removeSchedule(hub, 'Other')).pushed, true);
  assert.deepEqual(saved(remote).systems.map((system) => system.name), ['Store']);
  await removeSchedule(hub, 'Store');
  assert.deepEqual(saved(remote).systems, [{ ...idle, name: 'Store', tracker: { org: 'o', project: 'P', repo: 'R' } }]);
  assert.equal(commits(remote), 3);
});

test('D12: removing a schedule that was never published writes nothing', async () => {
  const { hub, remote } = await makeHub();
  assert.equal((await removeSchedule(hub, 'Store')).pushed, false);
  assert.equal(git(remote, 'for-each-ref').trim(), '');
});

test('S1: a save or removal that cannot fetch bug-runs fails instead of reporting success', async () => {
  const { hub } = await makeHub();
  await saveSchedule(hub, input());
  git(hub, 'remote', 'set-url', 'origin', path.join(hub, 'gone.git'));
  await assert.rejects(saveSchedule(hub, input()), /could not publish to bug-runs: fatal/);
  await assert.rejects(removeSchedule(hub, 'Blog'), /could not publish to bug-runs: fatal/);
});

test('S1: a remote without a bug-runs branch gets it created, even with a stale cached branch', async () => {
  const { hub, remote } = await makeHub();
  await saveSchedule(hub, input());
  git(remote, 'update-ref', '-d', 'refs/heads/bug-runs');
  assert.equal((await saveSchedule(hub, input())).pushed, true);
  assert.equal(commits(remote), 1);
});

test('U6: every saved field, timezone included, loads back into the draft', async () => {
  const { hub } = await makeHub();
  const names = ['Store', 'Blog'];
  const edited = draftSchedule(await readSchedule(hub), names);
  Object.assign(edited, { runner: 'local', openPRs: false });
  Object.assign(edited.office, { enabled: true, days: [1, 5], from: 3, to: 21, timezone: 'Asia/Tokyo' });
  Object.assign(edited.rooms[0], { enabled: true, days: [2, 6], from: 5, to: 23, timezone: 'America/New_York', pickText: '41, 7' });
  Object.assign(edited.rooms[1], { days: [4], from: 1, to: 2, timezone: 'Europe/Paris', pickText: '9' });
  await saveSchedule(hub, schedulePayload(edited), names);
  assert.deepEqual(draftSchedule(await readSchedule(hub), names), { ...edited, published: true });
});
