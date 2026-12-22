import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { defaultSchedule, hasTracker, officeProblem, scheduleProblem, withDefaults } from '../../agents/chains/settings.mjs';

const run = promisify(execFile);
const branch = 'bug-runs';
export const runsRef = `origin/${branch}`;
const credentialFlags = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];
const attempts = 2;

async function git(cwd, args) {
  const { stdout } = await run('git', args, { cwd, windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
  return stdout;
}

export async function tryGit(cwd, args) {
  try {
    return await git(cwd, args);
  } catch {
    return null;
  }
}

const fetchArgs = [...credentialFlags, 'fetch', '--quiet', 'origin', branch];

async function cachedRuns(hubDir) {
  const head = (await tryGit(hubDir, ['rev-parse', '--verify', '--quiet', runsRef]))?.trim() ?? null;
  const text = head ? await tryGit(hubDir, ['show', `${head}:settings.json`]) : null;
  return { head, text };
}

async function fetchRuns(hubDir) {
  await tryGit(hubDir, fetchArgs);
  return cachedRuns(hubDir);
}

async function fetchPublished(hubDir) {
  try {
    await git(hubDir, fetchArgs);
  } catch (error) {
    const heads = await tryGit(hubDir, [...credentialFlags, 'ls-remote', '--heads', 'origin', branch]);
    if (heads?.trim() !== '') throw pushFailure(error);
    return { head: null, text: null };
  }
  return cachedRuns(hubDir);
}

function scheduleFields({ enabled, days, from, to, timezone }) {
  return { enabled, days: Array.isArray(days) ? [...new Set(days)].sort() : days, from, to, timezone };
}

export function validateSchedule(input) {
  const { runner, openPRs, office, systems = [] } = input ?? {};
  const wanted = { runner, openPRs, office: scheduleFields(office ?? {}) };
  const officeError = officeProblem(wanted);
  if (officeError) throw new Error(officeError);
  return {
    ...wanted,
    systems: systems.map((system) => {
      const schedule = { name: system.name, ...scheduleFields(system), pick: system.pick ?? [] };
      const problem = scheduleProblem(schedule);
      if (problem) throw new Error(`${system.name}: ${problem}`);
      return { ...schedule, pick: [...new Set(schedule.pick)] };
    }),
  };
}

function merge(current, wanted) {
  const systems = [...current.systems];
  for (const system of wanted.systems) {
    const index = systems.findIndex((entry) => entry.name === system.name);
    const next = index === -1 ? system : { ...systems[index], ...system };
    if (next.enabled && !hasTracker(next)) throw new Error(`${system.name} is not set up for scheduled runs`);
    if (index !== -1) systems[index] = next;
    else if (!isDeepStrictEqual(next, { name: next.name, ...defaultSchedule() })) systems.push(next);
  }
  return { ...current, runner: wanted.runner, openPRs: wanted.openPRs, office: { ...current.office, ...wanted.office }, systems };
}

function assertReadable(settings) {
  for (const { days, pick = [] } of [settings.office, ...settings.systems]) {
    if (!Array.isArray(days) || !Array.isArray(pick)) throw new Error('settings.json: days and pick must be lists');
  }
  return settings;
}

const parse = (text) => (text ? JSON.parse(text) : null);

export async function readSchedule(hubDir) {
  const { text } = await fetchRuns(hubDir);
  try {
    return { ...assertReadable(withDefaults(parse(text))), published: Boolean(text) };
  } catch (error) {
    return { error: `settings.json on ${branch} is unreadable: ${error.message}` };
  }
}

export async function checkSchedule(hubDir, input) {
  const wanted = validateSchedule(input);
  const { text } = await fetchRuns(hubDir);
  let current;
  try {
    current = assertReadable(withDefaults(parse(text)));
  } catch {
    return;
  }
  merge(current, wanted);
}

function pushFailure(error) {
  const lines = (error.stderr ?? '').split(/\r?\n/).filter((line) => /rejected|^fatal|^error/.test(line.trim()));
  return new Error(`could not publish to ${branch}: ${lines[0]?.trim() ?? error.message.split(/\r?\n/)[0]}`);
}

async function commitSettings(hubDir, head, settings, message) {
  const worktree = await mkdtemp(path.join(os.tmpdir(), 'bug-runs-'));
  await rm(worktree, { recursive: true, force: true });
  try {
    if (head) {
      await git(hubDir, ['worktree', 'add', '--detach', worktree, head]);
    } else {
      await git(hubDir, ['worktree', 'add', '--detach', worktree]);
      await git(worktree, ['checkout', '--orphan', `${branch}-new`]);
      await tryGit(worktree, ['rm', '-rf', '--quiet', '.']);
    }
    await writeFile(path.join(worktree, 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    await git(worktree, ['add', 'settings.json']);
    await git(worktree, ['commit', '--quiet', '-m', message]);
    await git(worktree, [...credentialFlags, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`]);
  } finally {
    await tryGit(hubDir, ['worktree', 'remove', '--force', worktree]);
    await tryGit(hubDir, ['branch', '-D', `${branch}-new`]);
  }
}

async function publish(hubDir, change, messageFor) {
  for (let attempt = 1; ; attempt += 1) {
    const { head, text } = await fetchPublished(hubDir);
    const stored = parse(text);
    const next = change(stored);
    if (!next || isDeepStrictEqual(stored, next)) return { settings: next, pushed: false };
    try {
      await commitSettings(hubDir, head, next, messageFor(next));
      await fetchRuns(hubDir);
      return { settings: next, pushed: true };
    } catch (error) {
      const latest = await fetchPublished(hubDir).catch(() => null);
      const moved = latest !== null && latest.head !== head;
      if (attempt === attempts || !moved) throw pushFailure(error);
    }
  }
}

const onOff = (value) => (value ? 'on' : 'off');

function withoutStrays(settings, names) {
  if (!names) return settings;
  return settings.systems.filter((system) => !names.includes(system.name)).reduce((kept, system) => without(kept, system.name), settings);
}

export async function saveSchedule(hubDir, input, names) {
  const wanted = validateSchedule(input);
  const { settings, pushed } = await publish(
    hubDir,
    (stored) => withoutStrays(merge(withDefaults(stored), wanted), names),
    (next) => `settings: office hours ${onOff(next.office.enabled)}, PRs ${onOff(next.openPRs)}, runner ${next.runner}`,
  );
  return { ...settings, published: true, pushed };
}

function without(settings, name) {
  const systems = settings.systems.flatMap((system) => {
    if (system.name !== name) return [system];
    return hasTracker(system) ? [{ name, ...defaultSchedule(), tracker: system.tracker }] : [];
  });
  return { ...settings, systems };
}

export async function removeSchedule(hubDir, name) {
  const { pushed } = await publish(
    hubDir,
    (stored) => {
      if (!stored) return null;
      const settings = withDefaults(stored);
      const next = without(settings, name);
      return isDeepStrictEqual(settings, next) ? null : next;
    },
    () => `settings: remove the schedule of ${name}`,
  );
  return { pushed };
}
