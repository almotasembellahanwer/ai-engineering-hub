import { existsSync } from 'node:fs';
import path from 'node:path';
import { builtInAgents, mainSession } from '../cycles.mjs';
import { orchestratorPrompt } from './orchestrator.mjs';
import { slashed, taskFolder } from './compaction.mjs';

const engines = { Claude: 'claude', Codex: 'codex' };
const executableExtensions = ['.exe', '.cmd', '.bat'];

export function stepsFor(cycles, cycleName, activePlans) {
  const cycle = cycles.find((entry) => entry.name === cycleName);
  const plan = cycle?.plans.find((entry) => entry.name === activePlans[cycleName]) ?? cycle?.plans[0];
  if (!plan) return [];
  return cycle.roles.filter((role) => plan.agents[role] !== mainSession).map((role) => ({ role, agent: plan.agents[role] }));
}

const conflictRule = (stateFolder) => `If two sources or steps clash and you cannot go on, write the status line \`conflict: <what clashes>\` in STATUS.md and stop. If \`${stateFolder}CONFLICT.md\` exists when you start, its Resolution settles that conflict: follow it.`;

export function promptFor(run, { role, agent }) {
  if (run.cycle === 'Orchestrator') {
    const stateFolder = `${slashed(run.stateDir)}/${run.subject.folder ? `${run.subject.folder}/` : run.subject.bug ? `bug-${run.subject.bug}/` : ''}`;
    return orchestratorPrompt({ ask: run.subject.ask, stateFolder, repoPath: run.repoPath, verdictFile: run.subject.verdictFile, label: run.subject.label });
  }
  if (run.cycle === 'Bug' && !builtInAgents.includes(agent)) {
    const bug = run.subject.bug;
    const stateFolder = `${slashed(run.stateDir)}/bug-${bug}/`;
    return [
      `Read ~/.ai-hub/agents/subagents/${agent}/${agent}.md and follow it as your instructions for bug ${bug} with mode=scheduled workspace=worktree${run.openPRs ? '' : ' and pr=off'}.`,
      `Repo: ${run.repoPath}.`,
      `These override the registry for this run: task state \`${stateFolder}\`.`,
      'Write your progress to STATUS.md in the task state folder and stop when you are done or blocked.',
      conflictRule(stateFolder),
    ].join('\n');
  }
  if (run.subject.kind === 'feature') {
    const stateFolder = `${slashed(run.stateDir)}/${taskFolder(run)}/`;
    return [
      `You are the ${agent} agent in the ${role} role of the ${run.cycle} cycle for ${run.subject.label ?? run.subject.ref}.`,
      builtInAgents.includes(agent) ? '' : `Read ~/.ai-hub/agents/subagents/${agent}/${agent}.md and follow it as your instructions.`,
      `Spec: ${run.subject.ref} (a spec path, or a tracker issue or work item number).`,
      'Read ~/.ai-hub/agents/rules/feature.md before any code.',
      `Repo: ${run.repoPath}.`,
      `Task state: \`${stateFolder}\`. Notes from earlier roles, such as the explorer's notes, are in this folder: read them first and write yours here.`,
      'Do only your own role: other roles run in their own agents after you.',
      'Write your progress to STATUS.md in the task state folder as lines `YYYY-MM-DD HH:MM <agent> done: <result>`, `failed: <reason>` or `waiting: Q-<n>`, and stop when you are done or blocked.',
      conflictRule(stateFolder),
    ].filter(Boolean).join('\n');
  }
  return [
    `You are the ${agent} agent in the ${role} role of the ${run.cycle} cycle for ${run.subject.label ?? `bug ${run.subject.bug}`}.`,
    `Repo: ${run.repoPath}.`,
    run.stateDir ? `Task state: \`${run.stateDir}\`.` : '',
    run.stateDir ? conflictRule(`${slashed(run.stateDir)}/`) : '',
  ].filter(Boolean).join('\n');
}

export function findExecutable(name, { env = process.env, exists = existsSync } = {}) {
  for (const folder of (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)) {
    for (const extension of executableExtensions) {
      const candidate = path.join(folder, `${name}${extension}`);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

export function commandFor(engine, promptPath, { find = findExecutable, extraArgs = [] } = {}) {
  const name = engines[engine];
  if (!name) throw new Error(`Unknown engine: ${engine}`);
  const executable = find(name);
  if (!executable) throw new Error(`${name} was not found on PATH`);
  const prompt = `Follow the instructions in ${promptPath}`;
  if (/\.(cmd|bat)$/i.test(executable)) return { file: 'cmd.exe', args: ['/d', '/c', executable, prompt, ...extraArgs] };
  return { file: executable, args: [prompt, ...extraArgs] };
}
