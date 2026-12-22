import path from 'node:path';
import { execFile } from 'node:child_process';
import pty from 'node-pty';
import { runGate } from '../../../agents/chains/gate.mjs';
import { collectBugs } from '../../../agents/chains/collect-bugs.mjs';
import { collectTagged } from '../../../agents/chains/collect-tagged.mjs';
import { readState } from '../hub.mjs';
import { readSchedule } from '../schedule.mjs';
import { createRunnerService } from './service.mjs';
import { createNotifier } from './notifier.mjs';
import { createIdentifyPid, createKillPid } from './process-control.mjs';

const firstTickDelayMs = 30000;
const pollMs = 3000;

export async function startRunner(config) {
  const service = await createRunnerService({
    dir: process.env.WORKFLOW_UI_RUNNER_DIR ?? path.join(config.hubDir, '.local-runner'),
    readHubState: () => readState(config),
    spawnPty: (file, args, options) => pty.spawn(file, args, { name: 'xterm-256color', ...options }),
    readSettings: async () => {
      const { published, ...settings } = await readSchedule(config.hubDir);
      return settings;
    },
    collect: collectBugs,
    collectTagged,
    runGate,
    killPid: createKillPid({ execFile }),
    identifyPid: createIdentifyPid({ execFile }),
    notifier: createNotifier({ execFile }),
    timers: { setTimeout, clearTimeout },
    now: () => new Date(),
  });
  let polling = false;
  setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      await service.runner.poll();
    } catch {
      return;
    } finally {
      polling = false;
    }
  }, pollMs).unref();
  setTimeout(() => {
    service.gate.tick();
    setInterval(() => service.gate.tick(), service.tickMs).unref();
  }, firstTickDelayMs).unref();
  return service;
}
