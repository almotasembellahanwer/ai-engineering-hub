import { readdir, access, lstat, realpath, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';

export const mainSession = 'main session';
export const builtInAgents = ['Explore', 'Plan', 'general-purpose'];

const cyclesIntro = 'Edited by the workflow UI. Each plan assigns one agent to each role of its cycle; `main session` means the session does the role itself. The active plan per cycle is in `active-cycles.local.md`.';
const activeIntro = 'Written by the workflow UI. For each role, dispatch the agent named here; `main session` means do the role yourself. If this table is missing, use the first plan of each cycle in `~/.ai-hub/agents/cycles.md`.';

function cells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

function isSeparator(line) {
  return /^\|(\s*:?-+:?\s*\|)+\s*$/.test(line.trim());
}

export function parseCycles(text) {
  const cycles = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(/^## (.+)$/);
    if (heading) {
      current = { name: heading[1].trim(), roles: [], plans: [] };
      cycles.push(current);
      continue;
    }
    if (!current || !line.trim().startsWith('|') || isSeparator(line)) continue;
    const row = cells(line);
    if (current.roles.length === 0 && row[0] === 'Plan') {
      current.roles = row.slice(1);
      continue;
    }
    current.plans.push({ name: row[0], agents: Object.fromEntries(current.roles.map((role, index) => [role, row[index + 1] ?? mainSession])) });
  }
  return cycles;
}

export function renderCycles(cycles) {
  const sections = cycles.map((cycle) => [
    `## ${cycle.name}`,
    '',
    `| Plan | ${cycle.roles.join(' | ')} |`,
    `|---|${cycle.roles.map(() => '---|').join('')}`,
    ...cycle.plans.map((plan) => `| ${plan.name} | ${cycle.roles.map((role) => plan.agents[role]).join(' | ')} |`),
  ].join('\n'));
  return ['# Cycles', '', cyclesIntro, '', sections.join('\n\n'), ''].join('\n');
}

export function parseActiveCycles(text) {
  const active = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|') || isSeparator(line)) continue;
    const [cycle, plan] = cells(line);
    if (cycle !== 'Cycle' && !(cycle in active)) active[cycle] = plan;
  }
  return active;
}

export function resolveActive(cycles, chosen) {
  return Object.fromEntries(cycles.map((cycle) => {
    const plan = cycle.plans.find((entry) => entry.name === chosen[cycle.name]) ?? cycle.plans[0];
    return [cycle.name, plan?.name ?? null];
  }));
}

export function renderActiveCycles(cycles, active, { openPRs = true } = {}) {
  const rows = cycles.flatMap((cycle) => {
    const plan = cycle.plans.find((entry) => entry.name === active[cycle.name]);
    return plan ? cycle.roles.map((role) => `| ${cycle.name} | ${plan.name} | ${role} | ${plan.agents[role]} |`) : [];
  });
  return ['# Active cycles', '', activeIntro, '', `Open PRs: ${openPRs ? 'on' : 'off'}`, '', '| Cycle | Plan | Role | Agent |', '|---|---|---|---|', ...rows, ''].join('\n');
}

function assertCellText(value, label) {
  if (!value || /[|\r\n]/.test(value)) throw new Error(`${label} must be non-empty and cannot contain "|" or line breaks`);
}

export function savePlan(cycles, cycleName, plan, agents, originalName) {
  const cycle = cycles.find((entry) => entry.name === cycleName);
  if (!cycle) throw new Error(`Unknown cycle: ${cycleName}`);
  const name = plan.name?.trim();
  assertCellText(name, 'Plan name');
  if (cycle.plans.some((entry) => entry.name === name && entry.name !== originalName)) throw new Error(`${cycleName} already has a plan named ${name}`);
  const allowed = new Set(agents);
  const assigned = {};
  for (const role of cycle.roles) {
    const agent = plan.agents?.[role];
    if (!allowed.has(agent)) throw new Error(`Unknown agent for ${role}: ${agent}`);
    assigned[role] = agent;
  }
  const next = { name, agents: assigned };
  const index = cycle.plans.findIndex((entry) => entry.name === originalName);
  const plans = index === -1 ? [...cycle.plans, next] : cycle.plans.map((entry, position) => (position === index ? next : entry));
  return cycles.map((entry) => (entry === cycle ? { ...cycle, plans } : entry));
}

export function deletePlan(cycles, cycleName, planName) {
  const cycle = cycles.find((entry) => entry.name === cycleName);
  if (!cycle) throw new Error(`Unknown cycle: ${cycleName}`);
  if (!cycle.plans.some((entry) => entry.name === planName)) throw new Error(`Unknown plan: ${planName}`);
  if (cycle.plans.length === 1) throw new Error(`${cycleName} needs at least one plan`);
  return cycles.map((entry) => (entry === cycle ? { ...cycle, plans: cycle.plans.filter((plan) => plan.name !== planName) } : entry));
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

export async function listHubAgents(subagentsDir) {
  let entries;
  try {
    entries = await readdir(subagentsDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const names = [];
  for (const entry of entries) {
    if (entry.isDirectory() && await exists(path.join(subagentsDir, entry.name, `${entry.name}.md`))) names.push(entry.name);
  }
  return names.sort();
}

export async function listAgentChoices(subagentsDir) {
  return [mainSession, ...builtInAgents, ...await listHubAgents(subagentsDir)];
}

async function linkFileState(location, expectedTarget) {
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

export async function linkAllAgents({ subagentsDir, claudeAgentsDir }, report) {
  for (const name of await listHubAgents(subagentsDir)) {
    const hubFile = await realpath(path.join(subagentsDir, name, `${name}.md`));
    const location = path.join(claudeAgentsDir, `${name}.md`);
    const state = await linkFileState(location, hubFile);
    if (state === 'correct') continue;
    if (state === 'foreign' || state === 'wrong') {
      report.problems.push({ skill: `agent ${name}`, location, reason: state === 'foreign' ? 'a real file is in the way' : 'a link points outside the hub' });
      continue;
    }
    if (state === 'broken') await unlink(location);
    await symlink(hubFile, location, 'file');
    report.linked.push(`agent ${name}`);
  }
  return report;
}
