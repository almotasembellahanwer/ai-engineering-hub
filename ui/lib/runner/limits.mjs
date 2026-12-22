import { readJson, writeJson } from '../json-file.mjs';

export const defaultLimits = { office: 4, system: 2 };

const isCount = (value) => Number.isInteger(value) && value > 0;
const clampSystem = ({ office, system }) => (isCount(system) && isCount(office) ? Math.min(system, office) : system);

export function limitsProblem({ office, system }) {
  if (!isCount(office) || !isCount(system)) return 'Limits must be positive whole numbers';
  if (system > office) return 'The system limit cannot be above the office limit';
  return null;
}

export function normalizeLimits(raw) {
  if (!isCount(raw?.office) || !isCount(raw?.system)) return { ...defaultLimits };
  return { office: raw.office, system: clampSystem(raw) };
}

export function pickNext(queue, running, { office, system }) {
  if (running.length >= office) return null;
  const perSystem = new Map();
  for (const { system: name } of running) perSystem.set(name, (perSystem.get(name) ?? 0) + 1);
  return queue.find((job) => (perSystem.get(job.system) ?? 0) < system) ?? null;
}

export async function readLimits(file) {
  return normalizeLimits(await readJson(file, null));
}

export async function saveLimits(file, wanted) {
  const clamped = { office: wanted?.office, system: clampSystem({ office: wanted?.office, system: wanted?.system }) };
  const problem = limitsProblem(clamped);
  if (problem) throw new Error(problem);
  await writeJson(file, clamped);
  return clamped;
}
