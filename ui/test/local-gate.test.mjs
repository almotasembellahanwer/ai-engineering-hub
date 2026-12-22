import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLocalGate } from '../lib/runner/local-gate.mjs';

const minute = 60000;

async function setup({ settings = { runner: 'local', systems: [] }, gateResult = { fire: false, reason: 'no bugs to work on', log: [], failures: [] } } = {}) {
  const runsDir = await mkdtemp(path.join(os.tmpdir(), 'local-gate-'));
  const calls = [];
  const enqueued = [];
  let time = new Date('2026-12-06T10:00:00Z');
  const gate = createLocalGate({
    runsDir,
    tickMs: 10 * minute,
    now: () => time,
    readSettings: async () => settings,
    runGate: async (dir, options) => {
      calls.push({ dir, options });
      return gateResult;
    },
    collect: async () => [],
    enqueueBugs: async (payload) => { enqueued.push(payload); },
  });
  return { gate, calls, enqueued, runsDir, advance: (ms) => { time = new Date(time.getTime() + ms); } };
}

test('a tick writes the published settings next to the run state and runs the gate for the local runner', async () => {
  const { gate, calls, runsDir } = await setup();
  await gate.tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].dir, runsDir);
  assert.equal(calls[0].options.runner, 'local');
  assert.deepEqual(JSON.parse(await readFile(path.join(runsDir, 'settings.json'), 'utf8')), { runner: 'local', systems: [] });
});

test('queued bugs are handed to the runner', async () => {
  const payload = { at: 'x', openPRs: true, bugs: [{ repo: 'Shop', id: 1, action: 'start', reason: 'new' }] };
  const { gate, enqueued } = await setup({ gateResult: { fire: true, reason: '1 bug(s) queued', log: [], failures: [], payload } });
  await gate.tick();
  assert.deepEqual(enqueued, [payload]);
  assert.equal(gate.last().reason, '1 bug(s) queued');
});

test('a tick after a long gap is skipped: windows missed while the PC was off are not caught up', async () => {
  const { gate, calls, advance } = await setup();
  await gate.tick();
  advance(10 * minute);
  await gate.tick();
  assert.equal(calls.length, 2);
  advance(3 * 60 * 60000);
  await gate.tick();
  assert.equal(calls.length, 2);
  assert.match(gate.last().reason, /missed while the PC was off/);
  advance(10 * minute);
  await gate.tick();
  assert.equal(calls.length, 3);
});

test('unreadable settings are reported and nothing runs', async () => {
  const { gate, calls } = await setup({ settings: { error: 'settings.json on bug-runs is unreadable: x' } });
  await gate.tick();
  assert.equal(calls.length, 0);
  assert.match(gate.last().reason, /unreadable/);
});

test('a gate that throws is reported and the next tick still runs', async () => {
  const runsDir = await mkdtemp(path.join(os.tmpdir(), 'local-gate-'));
  let attempts = 0;
  const gate = createLocalGate({
    runsDir, tickMs: minute, now: () => new Date('2026-12-06T10:00:00Z'),
    readSettings: async () => ({ runner: 'local', systems: [] }),
    runGate: async () => { attempts += 1; throw new Error('settings.json: bad'); },
    collect: async () => [],
    enqueueBugs: async () => {},
  });
  await gate.tick();
  assert.match(gate.last().reason, /settings.json: bad/);
  await gate.tick();
  assert.equal(attempts, 2);
});

const openSettings = {
  runner: 'local',
  openPRs: true,
  office: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 24, timezone: 'UTC' },
  systems: [
    { name: 'Shop', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 24, timezone: 'UTC', pick: [], tracker: { org: 'o', project: 'P', repo: 'r' } },
    { name: 'Off', enabled: false, days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 24, timezone: 'UTC', pick: [], tracker: { org: 'o', project: 'Q', repo: 'r' } },
    { name: 'Night', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], from: 20, to: 22, timezone: 'UTC', pick: [], tracker: { org: 'o', project: 'R', repo: 'r' } },
    { name: 'Bare', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 24, timezone: 'UTC', pick: [] },
  ],
};

function featureGate({ settings = openSettings, tags = {}, collectTagged, queued = [] } = {}) {
  const queries = [];
  const gate = createLocalGate({
    runsDir: os.tmpdir(),
    tickMs: 10 * minute,
    now: () => new Date('2026-12-06T10:00:00Z'),
    readSettings: async () => settings,
    runGate: async () => ({ fire: false, reason: 'no bugs to work on', log: [], failures: [] }),
    collect: async () => [],
    enqueueBugs: async () => {},
    readTags: async () => tags,
    collectTagged: collectTagged ?? (async (query) => { queries.push(query); return [{ id: 7, title: 'Cart' }]; }),
    enqueueFeatures: async (items) => { queued.push(...items); return items.length; },
  });
  return { gate, queries, queued };
}

test('tagged items of an open system are queued with the default tag', async () => {
  const { gate, queries, queued } = featureGate();
  await gate.tick();
  assert.deepEqual(queries, [{ org: 'o', project: 'P', tag: 'ready-for-agent' }]);
  assert.deepEqual(queued, [{ system: 'Shop', ref: '7', title: 'Cart' }]);
  assert.match(gate.last().reason, /1 feature item\(s\) queued for approval/);
});

test('systems that are off, outside their hours or without a tracker are not queried', async () => {
  const { gate, queries } = featureGate();
  await gate.tick();
  assert.deepEqual(queries.map((query) => query.project), ['P']);
});

test('nothing is queried when office hours are off or the runner is cloud', async () => {
  for (const settings of [{ ...openSettings, office: { ...openSettings.office, enabled: false } }, { ...openSettings, runner: 'cloud' }]) {
    const { gate, queries } = featureGate({ settings });
    await gate.tick();
    assert.deepEqual(queries, []);
  }
});

test('the per-system tag from the local file is used and an empty tag switches the pick-up off', async () => {
  const { gate, queries } = featureGate({ tags: { Shop: 'go-agent' } });
  await gate.tick();
  assert.equal(queries[0].tag, 'go-agent');
  const off = featureGate({ tags: { Shop: '' } });
  await off.gate.tick();
  assert.deepEqual(off.queries, []);
});

test('a failing tag query is reported and does not stop the tick', async () => {
  const { gate, queued } = featureGate({ collectTagged: async () => { throw new Error('HTTP 401'); } });
  await gate.tick();
  assert.deepEqual(queued, []);
  assert.deepEqual(gate.last().failures, ['Shop: tagged item query failed: HTTP 401']);
  assert.equal(gate.last().reason, 'no bugs to work on');
});
