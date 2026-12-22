import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readState, saveSystemInHub, deleteSystemInHub, activate, savePlanInHub, deletePlanInHub } from '../lib/hub.mjs';

const registryText = `# Project registry

## Repos

| Repo | Path | Agent rules | Project skills | Docs / glossary | Task state |
|---|---|---|---|---|---|

## Bug fixing

- untouched
`;

const cyclesText = `# Cycles

## Bug

| Plan | bug fixer |
|---|---|
| default | bug-fixer |
`;

async function makeConfig() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workflow-hub-'));
  const config = {
    registryFile: path.join(root, 'registry.md'),
    visibleSkillsFile: path.join(root, 'visible-skills.local.md'),
    claudeSettingsFile: path.join(root, 'settings.json'),
    hubSkillsDir: path.join(root, 'skills'),
    agentsSkillsDir: path.join(root, 'agents-skills'),
    claudeSkillsDir: path.join(root, 'claude-skills'),
    cyclesFile: path.join(root, 'cycles.md'),
    activeCyclesFile: path.join(root, 'active-cycles.local.md'),
    subagentsDir: path.join(root, 'subagents'),
    claudeAgentsDir: path.join(root, 'claude-agents'),
  };
  await mkdir(path.join(config.subagentsDir, 'bug-fixer'), { recursive: true });
  await writeFile(path.join(config.subagentsDir, 'bug-fixer', 'bug-fixer.md'), '');
  await mkdir(config.claudeAgentsDir);
  await writeFile(config.cyclesFile, cyclesText);
  for (const [category, name] of [['planning', 'grill-with-docs'], ['building', 'implement'], ['tools', 'ai-hub-setup']]) {
    await mkdir(path.join(config.hubSkillsDir, category, name), { recursive: true });
    await writeFile(path.join(config.hubSkillsDir, category, name, 'SKILL.md'), '');
  }
  await mkdir(config.agentsSkillsDir);
  await mkdir(config.claudeSkillsDir);
  await writeFile(config.registryFile, registryText);
  const repos = {};
  for (const name of ['Store', 'Loyalty']) {
    repos[name] = path.join(root, 'repos', name);
    await mkdir(repos[name], { recursive: true });
  }
  return { config, repos };
}

test('state lists categories, locks always-on skills and starts with the chain defaults', async () => {
  const { config } = await makeConfig();
  const state = await readState(config);
  assert.deepEqual(state.systems, []);
  assert.deepEqual(state.categories.find((category) => category.name === 'tools').skills, [{ name: 'ai-hub-setup', summary: '', active: false, locked: true }]);
  assert.deepEqual(state.dependencies, {});
});

test('saving a system with a missing folder is rejected and the registry is unchanged', async () => {
  const { config, repos } = await makeConfig();
  const input = { name: 'Store', mainRepo: { name: 'Store', path: repos.Store }, relatedRepos: [{ name: 'Gone', path: path.join(repos.Store, 'nope') }] };
  await assert.rejects(saveSystemInHub(config, input), /not a folder/);
  assert.equal(await readFile(config.registryFile, 'utf8'), registryText);
});

test('activating writes the active system, the visible list, the overrides and links every skill', async () => {
  const { config, repos } = await makeConfig();
  await saveSystemInHub(config, { name: 'Store', mainRepo: { name: 'Store', path: repos.Store }, relatedRepos: [{ name: 'Loyalty', path: repos.Loyalty }] });
  const result = await activate(config, { system: 'Store', skills: ['grill-with-docs'] });
  const registry = await readFile(config.registryFile, 'utf8');
  assert.ok(registry.includes('| Store | yes | Store | Loyalty |'));
  assert.ok(registry.endsWith('## Bug fixing\n\n- untouched\n'));
  assert.deepEqual((await readFile(config.visibleSkillsFile, 'utf8')).match(/^- .+$/gm), ['- grill-with-docs', '- ai-hub-setup']);
  assert.deepEqual(JSON.parse(await readFile(config.claudeSettingsFile, 'utf8')).skillOverrides, { implement: 'user-invocable-only' });
  assert.equal(await realpath(path.join(config.claudeSkillsDir, 'implement')), await realpath(path.join(config.hubSkillsDir, 'building', 'implement')));
  assert.deepEqual(result.problems, []);
  const visible = result.state.categories.flatMap((category) => category.skills).filter((skill) => skill.active).map((skill) => skill.name);
  assert.deepEqual(visible.sort(), ['ai-hub-setup', 'grill-with-docs']);
});

test('activating with an unknown skill is rejected and nothing is written', async () => {
  const { config } = await makeConfig();
  await assert.rejects(activate(config, { system: null, skills: ['no-such-skill'] }), /Unknown skill/);
  await assert.rejects(readFile(config.claudeSettingsFile, 'utf8'), { code: 'ENOENT' });
});

test('deleting a system keeps its repos in the registry', async () => {
  const { config, repos } = await makeConfig();
  await saveSystemInHub(config, { name: 'Store', mainRepo: { name: 'Store', path: repos.Store }, relatedRepos: [] });
  const state = await deleteSystemInHub(config, 'Store');
  assert.deepEqual(state.systems, []);
  assert.deepEqual(state.repos.map((repo) => repo.name), ['Store']);
});

test('state lists cycles, their active plan and the agent choices', async () => {
  const { config } = await makeConfig();
  const state = await readState(config);
  assert.deepEqual(state.cycles, [{ name: 'Bug', roles: ['bug fixer'], plans: [{ name: 'default', agents: { 'bug fixer': 'bug-fixer' } }], active: 'default' }]);
  assert.deepEqual(state.agents, ['main session', 'Explore', 'Plan', 'general-purpose', 'bug-fixer']);
});

test('a saved plan can be chosen and applying writes the active role table and links the agents', async () => {
  const { config } = await makeConfig();
  await savePlanInHub(config, { cycle: 'Bug', plan: { name: 'manual', agents: { 'bug fixer': 'main session' } } });
  const result = await activate(config, { system: null, skills: [], cycles: { Bug: 'manual' } });
  assert.ok((await readFile(config.activeCyclesFile, 'utf8')).includes('| Bug | manual | bug fixer | main session |'));
  assert.equal(await realpath(path.join(config.claudeAgentsDir, 'bug-fixer.md')), await realpath(path.join(config.subagentsDir, 'bug-fixer', 'bug-fixer.md')));
  assert.ok(result.linked.includes('agent bug-fixer'));
  assert.equal(result.state.cycles[0].active, 'manual');
});

test('a plan with an unknown agent is rejected and the last plan cannot be deleted', async () => {
  const { config } = await makeConfig();
  await assert.rejects(savePlanInHub(config, { cycle: 'Bug', plan: { name: 'x', agents: { 'bug fixer': 'nobody' } } }), /Unknown agent/);
  await assert.rejects(deletePlanInHub(config, { cycle: 'Bug', name: 'default' }), /at least one plan/);
  await assert.rejects(activate(config, { system: null, skills: [], cycles: { Bug: 'missing' } }), /Unknown plan/);
});
