import { readFile } from 'node:fs/promises';

export const compactAtPercent = 40;
export const autocompactPercent = 45;
const codexKey = 'model_post_turn_compact_threshold_percent';

export function agentEnv(engine, base) {
  return engine === 'Claude' ? { ...base, CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: String(autocompactPercent) } : { ...base };
}

export function codexCompactWarning(configText) {
  const match = new RegExp(`^\\s*${codexKey}\\s*=\\s*(\\d+)`, 'm').exec(configText ?? '');
  if (match && Number(match[1]) === autocompactPercent) return null;
  const found = match ? `it is ${match[1]}` : 'it is not set';
  return { id: 'codex-compact-threshold', text: `Codex agents will not compact in time: add ${codexKey} = ${autocompactPercent} to ~/.codex/config.toml (${found}).` };
}

export async function readCodexWarning(configPath) {
  let text = '';
  try {
    text = await readFile(configPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return codexCompactWarning(text);
}

export const slashed = (value) => value.replaceAll('\\', '/').replace(/\/$/, '');

export function taskFolder(run) {
  if (run.cycle === 'Bug') return `bug-${run.subject.bug}`;
  if (run.cycle !== 'Feature' || run.subject.ref == null) return null;
  const slug = String(run.subject.ref).replace(/[^\w.]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(-60);
  return `feature-${slug}`;
}

export function workspaceFor(run) {
  const base = slashed(run.stateDir);
  const folder = taskFolder(run);
  return folder ? `${base}/${folder}` : base;
}

export const handoffInput = (workspace) => `/run-handoff ${workspace}\r`;
export const compactInput = (workspace) => `/compact continue from ${workspace}/HANDOFF.md\r`;
export const continueInput = (workspace) => `Continue your task from ${workspace}/HANDOFF.md.\r`;

export async function contextFromFile(file) {
  try {
    const percent = JSON.parse(await readFile(file, 'utf8'))?.context_window?.used_percentage;
    return typeof percent === 'number' ? percent : null;
  } catch {
    return null;
  }
}
