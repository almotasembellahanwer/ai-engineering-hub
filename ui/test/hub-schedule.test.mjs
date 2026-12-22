import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { activate, deleteSystemInHub, saveSystemInHub } from '../lib/hub.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });

async function makeHub() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hub-schedule-'));
  const at = (...parts) => path.join(root, ...parts);
  const config = {
    hubDir: at('hub'),
    registryFile: at('registry.md'),
    visibleSkillsFile: at('visible-skills.local.md'),
    claudeSettingsFile: at('settings.json'),
    hubSkillsDir: at('skills'),
    agentsSkillsDir: at('agents-skills'),
    claudeSkillsDir: at('claude-skills'),
    cyclesFile: at('cycles.md'),
    activeCyclesFile: at('active-cycles.local.md'),
    subagentsDir: at('subagents'),
    claudeAgentsDir: at('claude-agents'),
  };
  for (const folder of [config.claudeAgentsDir, config.agentsSkillsDir, config.claudeSkillsDir, at('skills', 'planning', 'grill-with-docs'), at('repos', 'Store')]) await mkdir(folder, { recursive: true });
  await writeFile(at('skills', 'planning', 'grill-with-docs', 'SKILL.md'), '');
  await writeFile(config.cyclesFile, '# Cycles\n\n## Bug\n\n| Plan | bug fixer |\n|---|---|\n| default | main session |\n');
  await writeFile(config.registryFile, '# Project registry\n\n## Repos\n\n| Repo | Path | Agent rules | Project skills | Docs / glossary | Task state |\n|---|---|---|---|---|---|\n');
  const remote = at('remote.git');
  git(root, 'init', '--quiet', '--bare', remote);
  git(root, 'init', '--quiet', config.hubDir);
  git(config.hubDir, 'config', 'user.name', 'test');
  git(config.hubDir, 'config', 'user.email', 'test@example.invalid');
  git(config.hubDir, 'commit', '--quiet', '--allow-empty', '-m', 'init');
  git(config.hubDir, 'remote', 'add', 'origin', remote);
  const addSystem = () => saveSystemInHub(config, { name: 'Store', mainRepo: { name: 'Store', path: at('repos', 'Store') }, relatedRepos: [] });
  const refusePushes = async () => {
    const hook = path.join(remote, 'hooks', 'pre-receive');
    await writeFile(hook, '#!/bin/sh\nexit 1\n');
    await chmod(hook, 0o755);
  };
  const allowPushes = () => rm(path.join(remote, 'hooks', 'pre-receive'));
  const published = () => JSON.parse(git(remote, 'show', 'bug-runs:settings.json'));
  return { config, remote, addSystem, refusePushes, allowPushes, published };
}

async function publishRaw(hubDir, text) {
  git(hubDir, 'checkout', '--quiet', '--orphan', 'seed');
  await writeFile(path.join(hubDir, 'settings.json'), text);
  git(hubDir, 'add', 'settings.json');
  git(hubDir, 'commit', '--quiet', '-m', 'seed');
  git(hubDir, 'push', '--quiet', 'origin', 'HEAD:refs/heads/bug-runs');
}

const window = { enabled: true, days: [0], from: 8, to: 16, timezone: 'Africa/Cairo' };
const schedule = (changes = {}) => ({ runner: 'cloud', openPRs: false, office: window, systems: [{ name: 'Store', ...window, pick: [] }], ...changes });
const openPRsLine = async (config) => (await readFile(config.activeCyclesFile, 'utf8')).match(/^Open PRs: \w+/m)[0];

test('S1: applying publishes the schedule and writes the Open PRs setting', async () => {
  const { config, addSystem, published } = await makeHub();
  await addSystem();
  const result = await activate(config, { system: null, skills: [], schedule: schedule() });
  assert.equal(result.schedule.pushed, true);
  assert.equal(result.scheduleError, null);
  assert.equal(published().systems[0].from, 8);
  assert.equal(await openPRsLine(config), 'Open PRs: off');
  assert.equal(result.state.schedule.office.to, 16);
});

test('S3 and S4: an invalid schedule is rejected before anything is written', async () => {
  const { config, remote } = await makeHub();
  for (const bad of [schedule({ runner: 'moon' }), schedule({ systems: [{ name: 'Blog', ...window, pick: [] }] })]) {
    await assert.rejects(activate(config, { system: null, skills: [], schedule: bad }));
    for (const file of [config.activeCyclesFile, config.visibleSkillsFile, config.claudeSettingsFile]) await assert.rejects(readFile(file, 'utf8'), { code: 'ENOENT' });
  }
  assert.equal(git(remote, 'for-each-ref').trim(), '');
});

test('S5: a failed publish keeps the other setup changes and reports the schedule problem', async () => {
  const { config, refusePushes } = await makeHub();
  await refusePushes();
  const result = await activate(config, { system: null, skills: ['grill-with-docs'], schedule: schedule() });
  assert.match(result.scheduleError, /could not publish to bug-runs/);
  assert.equal(result.schedule, null);
  assert.ok((await readFile(config.visibleSkillsFile, 'utf8')).includes('- grill-with-docs'));
  assert.equal(await openPRsLine(config), 'Open PRs: off');
});

test('D10 and U11: unreadable settings leave the office working and Apply keeps Open PRs', async () => {
  const { config } = await makeHub();
  await publishRaw(config.hubDir, '{');
  await activate(config, { system: null, skills: [], schedule: null });
  await writeFile(config.activeCyclesFile, (await readFile(config.activeCyclesFile, 'utf8')).replace('Open PRs: on', 'Open PRs: off'));
  const result = await activate(config, { system: null, skills: [], schedule: null });
  assert.match(result.state.schedule.error, /unreadable/);
  assert.ok(result.state.categories.length);
  assert.equal(await openPRsLine(config), 'Open PRs: off');
});

test('D12 and U8: deleting a system publishes the removal of its schedule', async () => {
  const { config, addSystem, published } = await makeHub();
  await addSystem();
  await activate(config, { system: 'Store', skills: [], schedule: schedule() });
  const state = await deleteSystemInHub(config, 'Store');
  assert.equal(state.scheduleError, null);
  assert.deepEqual([published().systems[0].enabled, published().systems[0].from], [false, 7]);
});

test('U8: a removal that cannot be published is reported and the system is still deleted', async () => {
  const { config, addSystem, refusePushes } = await makeHub();
  await addSystem();
  await activate(config, { system: 'Store', skills: [], schedule: schedule() });
  await refusePushes();
  const state = await deleteSystemInHub(config, 'Store');
  assert.match(state.scheduleError, /could not publish/);
  assert.deepEqual(state.systems, []);
});

const storeDefault = { name: 'Store', enabled: false, days: [0, 1, 2, 3, 4], from: 7, to: 19, timezone: 'Africa/Cairo', pick: [], tracker: { org: 'example-org', project: 'Retail', repo: 'store-api' } };
const stray = { ...window, name: 'gone', pick: [3] };

async function leftBehind() {
  const hub = await makeHub();
  await hub.addSystem();
  await activate(hub.config, { system: 'Store', skills: [], schedule: schedule({ systems: [{ name: 'Store', ...window, pick: [9] }] }) });
  await hub.refusePushes();
  await deleteSystemInHub(hub.config, 'Store');
  await hub.allowPushes();
  return hub;
}

test('D12 and U8: the next Apply resets or removes every schedule that matches no system', async () => {
  const { config, remote, published } = await makeHub();
  await publishRaw(config.hubDir, JSON.stringify(schedule({ systems: [{ ...storeDefault, ...window, pick: [9] }, stray] })));
  const result = await activate(config, { system: null, skills: [], schedule: schedule({ systems: [] }) });
  assert.equal(result.scheduleError, null);
  assert.deepEqual(published().systems, [storeDefault]);
  assert.equal((await activate(config, { system: null, skills: [], schedule: schedule({ systems: [] }) })).schedule.pushed, false);
  assert.equal(git(remote, 'rev-list', '--count', 'bug-runs').trim(), '2');
});

test('D12: a system created with a previously used name starts with the default schedule', async () => {
  const { addSystem, published } = await leftBehind();
  assert.equal(published().systems[0].enabled, true);
  const state = await addSystem();
  assert.equal(state.scheduleError, null);
  assert.deepEqual(published().systems.find((system) => system.name === 'Store'), storeDefault);
  assert.equal(state.schedule.systems.find((system) => system.name === 'Store').enabled, false);
});

test('D12: editing an existing system leaves its schedule alone', async () => {
  const { config, addSystem, published } = await makeHub();
  await addSystem();
  await activate(config, { system: 'Store', skills: [], schedule: schedule() });
  assert.equal((await addSystem()).scheduleError, null);
  assert.equal(published().systems[0].from, 8);
});

test('U8: a new system whose old schedule cannot be reset is still created and the problem reported', async () => {
  const { addSystem, refusePushes } = await leftBehind();
  await refusePushes();
  const state = await addSystem();
  assert.match(state.scheduleError, /could not publish/);
  assert.deepEqual(state.systems.map((system) => system.name), ['Store']);
});
