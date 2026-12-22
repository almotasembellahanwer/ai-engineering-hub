import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseRegistry, renderRegistry, saveSystem, deleteSystem, setActiveSystem } from './registry.mjs';
import { parseCycles, renderCycles, parseActiveCycles, renderActiveCycles, resolveActive, savePlan, deletePlan, listAgentChoices, linkAllAgents } from './cycles.mjs';
import { cloudRuns, systemRuns } from './runs.mjs';
import { checkSchedule, readSchedule, removeSchedule, saveSchedule } from './schedule.mjs';
import { listCategories, parseVisibleSkills, renderVisibleSkills, linkAllSkills, writeSkillOverrides, assertDependenciesTicked, alwaysOnSkills, defaultOnSkills, skillDependencies, readSkillSummary } from './skills.mjs';

async function readRegistry(config) {
  const text = await readFile(config.registryFile, 'utf8');
  return { text, registry: parseRegistry(text) };
}

async function writeRegistry(config, text, registry) {
  await writeFile(config.registryFile, renderRegistry(text, registry), 'utf8');
}

async function visibleSkillNames(config, categories) {
  const known = new Set(categories.flatMap((category) => category.skills));
  try {
    return new Set(parseVisibleSkills(await readFile(config.visibleSkillsFile, 'utf8')).filter((skill) => known.has(skill)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return new Set(defaultOnSkills.filter((skill) => known.has(skill)));
}

export async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

async function readCycles(config) {
  return parseCycles(await readOptional(config.cyclesFile));
}

async function readCycleState(config) {
  const cycles = await readCycles(config);
  const active = resolveActive(cycles, parseActiveCycles(await readOptional(config.activeCyclesFile)));
  return { cycles: cycles.map((cycle) => ({ ...cycle, active: active[cycle.name] })), agents: await listAgentChoices(config.subagentsDir) };
}

export async function savePlanInHub(config, { cycle, plan, originalName }) {
  const cycles = savePlan(await readCycles(config), cycle, plan ?? {}, await listAgentChoices(config.subagentsDir), originalName);
  await writeFile(config.cyclesFile, renderCycles(cycles), 'utf8');
  return readState(config);
}

export async function deletePlanInHub(config, { cycle, name }) {
  await writeFile(config.cyclesFile, renderCycles(deletePlan(await readCycles(config), cycle, name)), 'utf8');
  return readState(config);
}

async function withRuns({ systems, repos }, cloud) {
  return Promise.all(systems.map(async (system) => {
    const names = new Set([system.mainRepo, ...system.relatedRepos]);
    return { ...system, runs: await systemRuns(repos.filter((repo) => names.has(repo.name)), repos, cloud) };
  }));
}

export async function readState(config) {
  const { registry } = await readRegistry(config);
  const categories = await listCategories(config.hubSkillsDir);
  const visible = await visibleSkillNames(config, categories);
  const schedule = config.hubDir ? await readSchedule(config.hubDir) : null;
  return {
    systems: await withRuns(registry, await cloudRuns(config.hubDir)),
    dependencies: skillDependencies,
    ...await readCycleState(config),
    schedule,
    repos: registry.repos.map(({ name, path: repoPath }) => ({ name, path: repoPath })),
    categories: await Promise.all(categories.map(async (category) => ({
      name: category.name,
      skills: await Promise.all(category.skills.map(async (name) => ({
        name,
        summary: await readSkillSummary(path.join(config.hubSkillsDir, category.name, name, 'SKILL.md')),
        active: visible.has(name),
        locked: alwaysOnSkills.includes(name),
      }))),
    }))),
  };
}

async function assertFolder(repoPath) {
  const stats = await stat(repoPath ?? '').catch(() => null);
  if (!stats?.isDirectory()) throw new Error(`Repo path is not a folder: "${repoPath}"`);
}

export async function saveSystemInHub(config, input) {
  for (const entry of [input.mainRepo, ...(input.relatedRepos ?? [])]) await assertFolder(entry?.path);
  const { text, registry } = await readRegistry(config);
  const next = saveSystem(registry, { ...input, relatedRepos: input.relatedRepos ?? [] });
  await writeRegistry(config, text, next);
  const added = next.systems.slice(registry.systems.length);
  const scheduleError = added.length ? await resetSchedule(config, added[0].name) : null;
  return { ...await readState(config), scheduleError };
}

async function resetSchedule(config, name) {
  if (!config.hubDir) return null;
  try {
    await removeSchedule(config.hubDir, name);
    return null;
  } catch (error) {
    return error.message;
  }
}

export async function deleteSystemInHub(config, name) {
  const { text, registry } = await readRegistry(config);
  await writeRegistry(config, text, deleteSystem(registry, name));
  const scheduleError = await resetSchedule(config, name);
  return { ...await readState(config), scheduleError };
}

async function currentOpenPRs(config) {
  return !/^Open PRs: off\r?$/m.test(await readOptional(config.activeCyclesFile));
}

export async function activate(config, { system, skills, cycles: chosenPlans = {}, schedule }) {
  const { text, registry } = await readRegistry(config);
  const updated = system ? setActiveSystem(registry, system) : registry;
  const categories = await listCategories(config.hubSkillsDir);
  const known = new Set(categories.flatMap((category) => category.skills));
  const unknown = skills.filter((skill) => !known.has(skill));
  if (unknown.length > 0) throw new Error(`Unknown skill: ${unknown.join(', ')}`);
  const visible = [...new Set([...skills, ...alwaysOnSkills])];
  assertDependenciesTicked(visible);
  const cycles = await readCycles(config);
  for (const [cycle, plan] of Object.entries(chosenPlans)) {
    if (!cycles.find((entry) => entry.name === cycle)?.plans.some((entry) => entry.name === plan)) throw new Error(`Unknown plan for ${cycle}: ${plan}`);
  }
  if (schedule && config.hubDir) await checkSchedule(config.hubDir, schedule);
  const openPRs = schedule?.openPRs ?? await currentOpenPRs(config);
  const report = await linkAllAgents(config, await linkAllSkills(config));
  if (cycles.length > 0) await writeFile(config.activeCyclesFile, renderActiveCycles(cycles, resolveActive(cycles, chosenPlans), { openPRs }), 'utf8');
  await writeFile(config.visibleSkillsFile, renderVisibleSkills(categories, visible), 'utf8');
  await writeSkillOverrides(config.claudeSettingsFile, categories, visible);
  await writeRegistry(config, text, updated);
  let scheduleResult = null;
  let scheduleError = null;
  if (schedule && config.hubDir) {
    try {
      scheduleResult = await saveSchedule(config.hubDir, schedule, updated.systems.map((entry) => entry.name));
    } catch (error) {
      scheduleError = error.message;
    }
  }
  return { ...report, schedule: scheduleResult, scheduleError, state: await readState(config) };
}
