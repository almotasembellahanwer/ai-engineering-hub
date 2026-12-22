import path from 'node:path';
import { openSystems } from '../../../agents/chains/gate.mjs';
import { tagFor } from '../../../agents/chains/collect-tagged.mjs';
import { withDefaults } from '../../../agents/chains/settings.mjs';
import { writeJson } from '../json-file.mjs';

const missedTicks = 2;

export function createLocalGate({ runsDir, tickMs, now, readSettings, runGate, collect, enqueueBugs, collectTagged = null, readTags = async () => ({}), enqueueFeatures = async () => 0 }) {
  let lastTick = null;
  let last = { at: null, reason: 'not run yet', failures: [] };

  const record = (reason, failures = []) => {
    last = { at: now().toISOString(), reason, failures };
  };

  async function pickUpTagged(settings, at, failures) {
    const tags = await readTags();
    const items = [];
    for (const system of openSystems(withDefaults(settings), at, 'local')) {
      const tag = tagFor(tags, system.name);
      if (!tag) continue;
      const { org, project } = system.tracker;
      try {
        for (const item of await collectTagged({ org, project, tag })) items.push({ system: system.name, ref: String(item.id), title: item.title });
      } catch (error) {
        failures.push(`${system.name}: tagged item query failed: ${error.message}`);
      }
    }
    return items.length ? enqueueFeatures(items) : 0;
  }

  return {
    last: () => last,

    async tick() {
      const at = now();
      const gap = lastTick ? at.getTime() - lastTick.getTime() : 0;
      lastTick = at;
      if (gap > missedTicks * tickMs) return record('window missed while the PC was off: skipped');
      try {
        const settings = await readSettings();
        if (settings.error) return record(settings.error);
        await writeJson(path.join(runsDir, 'settings.json'), settings);
        const result = await runGate(runsDir, { now: at, collect, runner: 'local' });
        if (result.fire) await enqueueBugs(result.payload);
        const failures = [...result.failures];
        const queued = collectTagged ? await pickUpTagged(settings, at, failures) : 0;
        record(queued ? `${result.reason}; ${queued} feature item(s) queued for approval` : result.reason, failures);
      } catch (error) {
        record(error.message);
      }
    },
  };
}
