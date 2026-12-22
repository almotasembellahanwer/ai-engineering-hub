import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const hubDir = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

export const hubConfig = {
  hubDir,
  registryFile: path.join(hubDir, 'projects', 'registry.md'),
  visibleSkillsFile: path.join(hubDir, 'agents', 'visible-skills.local.md'),
  hubSkillsDir: path.join(hubDir, 'agents', 'skills'),
  cyclesFile: path.join(hubDir, 'agents', 'cycles.md'),
  activeCyclesFile: path.join(hubDir, 'agents', 'active-cycles.local.md'),
  subagentsDir: path.join(hubDir, 'agents', 'subagents'),
  claudeAgentsDir: path.join(os.homedir(), '.claude', 'agents'),
  agentsSkillsDir: path.join(os.homedir(), '.agents', 'skills'),
  claudeSkillsDir: path.join(os.homedir(), '.claude', 'skills'),
  claudeSettingsFile: path.join(os.homedir(), '.claude', 'settings.json'),
};

export const publicDir = path.join(hubDir, 'ui', 'public');
