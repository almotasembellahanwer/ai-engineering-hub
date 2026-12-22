import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectBugs } from './collect-bugs.mjs';
import { selectBugs } from './select-bugs.mjs';
import { hasTracker, inWindow, officeProblem, scheduleProblem, withDefaults } from './settings.mjs';

async function readSettings(file) {
  try {
    return withDefaults(JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return withDefaults();
    throw error;
  }
}

function closedReason(settings, now, runner) {
  if (settings.runner !== runner) return runner === 'cloud' ? `Runner is ${settings.runner}: nothing runs in the cloud` : `Runner is ${settings.runner}: nothing runs locally`;
  if (!settings.office.enabled) return 'office hours are off';
  if (!inWindow(settings.office, now)) return 'outside office hours';
  return null;
}

function systemBlock(system, now) {
  if (system.enabled === false) return { skipped: 'schedule is off' };
  const problem = scheduleProblem(system) ?? (hasTracker(system) ? null : 'not set up for scheduled runs');
  if (problem) return { failed: problem };
  return inWindow(system, now) ? {} : { skipped: 'outside its hours' };
}

export function openSystems(settings, now, runner) {
  if (closedReason(settings, now, runner)) return [];
  return settings.systems.filter((system) => {
    const { skipped, failed } = systemBlock(system, now);
    return !skipped && !failed;
  });
}

export async function runGate(runsDir, { now = new Date(), collect = collectBugs, runner = 'cloud' } = {}) {
  const settings = await readSettings(path.join(runsDir, 'settings.json'));
  const problem = officeProblem(settings);
  if (problem) throw new Error(`settings.json: ${problem}`);
  const log = [];
  const failures = [];
  const done = (reason) => ({ fire: false, reason, log, failures });
  const closed = closedReason(settings, now, runner);
  if (closed) return done(closed);
  const queue = [];
  const claimed = new Set();
  let open = 0;
  for (const system of settings.systems) {
    const { skipped, failed } = systemBlock(system, now);
    if (skipped) log.push(`${system.name}: ${skipped}`);
    if (failed) failures.push(`${system.name}: ${failed}`);
    if (skipped || failed) continue;
    open += 1;
    const { org, project, repo } = system.tracker;
    let bugs;
    try {
      bugs = await collect({ org, project, repo, state: path.join(runsDir, system.name), pick: system.pick });
    } catch (error) {
      failures.push(`${system.name}: tracker query failed: ${error.message}`);
      continue;
    }
    for (const id of system.pick.filter((picked) => !bugs.some((bug) => bug.id === picked))) {
      log.push(`${system.name}: picked bug ${id} skipped: missing or not in project ${project}`);
    }
    const key = (bug) => `${org.toLowerCase()}/${bug.id}`;
    const fresh = bugs.filter((bug) => !claimed.has(key(bug)));
    for (const bug of fresh) claimed.add(key(bug));
    for (const decision of selectBugs(fresh, now, settings)) {
      if (decision.action === 'skip') log.push(`${system.name}: bug ${decision.id} skipped: ${decision.reason}`);
      else queue.push({ repo: system.name, ...decision });
    }
  }
  if (queue.length === 0) return done(open === 0 ? 'no system is open' : 'no bugs to work on');
  const payload = { at: now.toISOString(), openPRs: settings.openPRs, bugs: queue };
  await writeFile(path.join(runsDir, 'queue.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return { fire: true, reason: `${queue.length} bug(s) queued`, log, failures, payload };
}

export function report({ log, reason, failures }) {
  for (const line of log) console.log(line);
  console.log(reason);
  for (const failure of failures) console.error(`failed: ${failure}`);
  if (failures.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await runGate(process.argv[2] ?? 'runs');
  report(result);
  if (process.env.GITHUB_OUTPUT) await writeFile(process.env.GITHUB_OUTPUT, `fire=${result.fire}\n`, { flag: 'a' });
}
