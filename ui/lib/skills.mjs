import { readdir, lstat, realpath, symlink, unlink, access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const alwaysOnSkills = ['ai-hub-setup'];
export const skillDependencies = {};
export const defaultOnSkills = ['verify-fix', 'diagnose-bug', 'red-green-test', 'fix-bug', 'review-change', 'ship-pr'];
export const hiddenSetting = 'user-invocable-only';
const ignoredCategories = new Set(['synced']);

async function sortedFolders(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

async function exists(location) {
  try {
    await access(location);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export async function listCategories(hubSkillsDir) {
  const categories = [];
  for (const category of await sortedFolders(hubSkillsDir)) {
    if (ignoredCategories.has(category)) continue;
    const skills = [];
    for (const name of await sortedFolders(path.join(hubSkillsDir, category))) {
      if (await exists(path.join(hubSkillsDir, category, name, 'SKILL.md'))) skills.push(name);
    }
    categories.push({ name: category, skills });
  }
  return categories;
}

export async function readSkillSummary(skillFile) {
  const frontmatter = (await readFile(skillFile, 'utf8')).match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  const description = frontmatter.match(/^description:\s*(.*)$/m)?.[1].trim().replace(/^(["'])(.*)\1$/, '$2') ?? '';
  return description.split(/(?<=[.!?])\s/)[0];
}

export function parseVisibleSkills(text) {
  return text.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2).trim()).filter(Boolean);
}

export function renderVisibleSkills(categories, ticked) {
  const wanted = new Set(ticked);
  const sections = categories
    .map((category) => ({ name: category.name, skills: category.skills.filter((skill) => wanted.has(skill)) }))
    .filter((category) => category.skills.length > 0)
    .map((category) => [`## ${category.name}`, ...category.skills.map((skill) => `- ${skill}`)].join('\n'));
  return ['# Visible skills', '', 'Written by the workflow UI. Skills listed here are visible to Claude; every other hub skill is linked but only runs when the user types its name.', '', sections.join('\n\n'), ''].join('\n');
}

export function assertDependenciesTicked(ticked) {
  const wanted = new Set(ticked);
  for (const [owner, dependencies] of Object.entries(skillDependencies)) {
    if (!wanted.has(owner)) continue;
    const missing = dependencies.filter((skill) => !wanted.has(skill));
    if (missing.length > 0) throw new Error(`${owner} calls ${missing.join(', ')}; keep them visible while ${owner} is visible`);
  }
}

async function linkState(location, expectedTarget) {
  try {
    if (!(await lstat(location)).isSymbolicLink()) return 'foreign';
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    throw error;
  }
  try {
    return (await realpath(location)) === expectedTarget ? 'correct' : 'wrong';
  } catch (error) {
    if (error.code === 'ENOENT') return 'broken';
    throw error;
  }
}

function problem(skill, location, state) {
  const reason = state === 'foreign' ? 'a real folder or file is in the way' : 'a link points outside the hub';
  return { skill, location, reason };
}

async function ensureLink(skill, location, linkTarget, expectedTarget, report) {
  const state = await linkState(location, expectedTarget);
  if (state === 'correct') return true;
  if (state === 'foreign' || state === 'wrong') {
    report.problems.push(problem(skill, location, state));
    return false;
  }
  if (state === 'broken') await unlink(location);
  await symlink(linkTarget, location, 'junction');
  if (!report.linked.includes(skill)) report.linked.push(skill);
  return true;
}

export async function linkAllSkills({ hubSkillsDir, agentsSkillsDir, claudeSkillsDir }) {
  const report = { linked: [], problems: [] };
  for (const category of await listCategories(hubSkillsDir)) {
    for (const skill of category.skills) {
      const hubFolder = await realpath(path.join(hubSkillsDir, category.name, skill));
      const agentsLink = path.join(agentsSkillsDir, skill);
      if (await ensureLink(skill, agentsLink, hubFolder, hubFolder, report)) {
        await ensureLink(skill, path.join(claudeSkillsDir, skill), agentsLink, hubFolder, report);
      }
    }
  }
  return report;
}

async function readSettings(settingsFile) {
  try {
    return JSON.parse(await readFile(settingsFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

export async function writeSkillOverrides(settingsFile, categories, visible) {
  const settings = await readSettings(settingsFile);
  const shown = new Set([...visible, ...alwaysOnSkills]);
  const overrides = { ...(settings.skillOverrides ?? {}) };
  for (const skill of categories.flatMap((category) => category.skills)) {
    if (shown.has(skill)) delete overrides[skill];
    else overrides[skill] = hiddenSetting;
  }
  const next = { ...settings };
  if (Object.keys(overrides).length > 0) next.skillOverrides = overrides;
  else delete next.skillOverrides;
  await writeFile(settingsFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
}
