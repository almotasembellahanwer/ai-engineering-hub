import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDefaults, inWindow, localTime, windowProblem, parsePick } from '../../agents/chains/settings.mjs';

const everyDay = [0, 1, 2, 3, 4, 5, 6];
const storeTracker = { org: 'example-org', project: 'Retail', repo: 'store-api' };
const oldEntry = { name: 'Store', ...storeTracker };
const old = { enabled: true, openPRs: false, timezone: 'Europe/London', days: [1, 2], from: 9, to: 17, pick: [11, 12], repos: [oldEntry] };

test('M1: an old file moves its window, picks and tracker to the Store schedule', () => {
  assert.deepEqual(withDefaults(old), {
    runner: 'cloud',
    openPRs: false,
    office: { enabled: true, days: everyDay, from: 0, to: 24, timezone: 'Africa/Cairo' },
    systems: [{ name: 'Store', enabled: true, days: [1, 2], from: 9, to: 17, timezone: 'Europe/London', pick: [11, 12], tracker: storeTracker }],
  });
});

test('M1: values the old file left out keep their old defaults', () => {
  const [system] = withDefaults({ enabled: true }).systems;
  assert.deepEqual([system.days, system.from, system.to, system.timezone, system.pick], [[0, 1, 2, 3, 4], 7, 19, 'Africa/Cairo', []]);
  assert.equal(withDefaults({}).openPRs, true);
});

test('M2: a migrated file reads back unchanged', () => {
  const migrated = withDefaults(old);
  assert.deepEqual(withDefaults(JSON.parse(JSON.stringify(migrated))), migrated);
});

test('M3: with no file everything is off, the runner is cloud and Store has its tracker', () => {
  assert.deepEqual(withDefaults(null), {
    runner: 'cloud',
    openPRs: true,
    office: { enabled: false, days: everyDay, from: 0, to: 24, timezone: 'Africa/Cairo' },
    systems: [{ name: 'Store', enabled: false, days: [0, 1, 2, 3, 4], from: 7, to: 19, timezone: 'Africa/Cairo', pick: [], tracker: storeTracker }],
  });
});

test('M4: an old file with empty or missing repos gets the Store tracker', () => {
  for (const repos of [[], undefined]) {
    const { systems } = withDefaults({ ...old, repos });
    assert.deepEqual(systems.map((system) => [system.name, system.tracker]), [['Store', storeTracker]]);
  }
});

test('M5: each old repo entry gets its own schedule with the old window and picks', () => {
  const { systems } = withDefaults({ ...old, repos: [oldEntry, { name: 'Gold', org: 'o', project: 'P', repo: 'R' }] });
  assert.deepEqual(systems.map((system) => [system.name, system.from, system.to, system.pick, system.tracker.repo]), [['Store', 9, 17, [11, 12], 'store-api'], ['Gold', 9, 17, [11, 12], 'R']]);
});

test('M7: unknown keys are kept, in old and new files', () => {
  const migrated = withDefaults({ ...old, note: 'keep', repos: [{ ...oldEntry, base: 'Dev' }] });
  assert.equal(migrated.note, 'keep');
  assert.equal(migrated.systems[0].tracker.base, 'Dev');
  const again = withDefaults({ extra: 1, office: { color: 'red' }, systems: [{ name: 'Store', owner: 'me' }] });
  assert.deepEqual([again.extra, again.office.color, again.systems[0].owner], [1, 'red', 'me']);
});

test('a file that is not the expected shape is unreadable', () => {
  for (const raw of [[], 'x', { systems: {} }, { office: 5 }, { systems: [null] }, { systems: [{ enabled: true }] }]) {
    assert.throws(() => withDefaults(raw), /settings\.json/);
  }
});

test('G12: the window includes from, excludes to, and to may be 24', () => {
  const window = { days: [0], from: 7, to: 19, timezone: 'UTC' };
  assert.equal(inWindow(window, new Date('2026-11-29T07:00:00Z')), true);
  assert.equal(inWindow(window, new Date('2026-11-29T19:00:00Z')), false);
  assert.equal(inWindow({ ...window, to: 24 }, new Date('2026-11-29T23:59:00Z')), true);
});

test('G14: no days selected is closed', () => {
  assert.equal(inWindow({ days: [], from: 0, to: 24, timezone: 'UTC' }, new Date('2026-11-29T07:00:00Z')), false);
});

test('local time comes from the timezone, not UTC', () => {
  assert.deepEqual(localTime(new Date('2026-11-29T05:30:00Z'), 'Africa/Cairo'), { day: 0, hour: 7 });
});

test('a window problem names the bad field', () => {
  const window = { days: [0], from: 7, to: 19, timezone: 'Africa/Cairo' };
  assert.equal(windowProblem(window), null);
  assert.match(windowProblem({ ...window, days: [7] }), /Days/);
  assert.match(windowProblem({ ...window, from: 19, to: 7 }), /Hours/);
  assert.match(windowProblem({ ...window, timezone: 'Mars/Base' }), /Timezone/);
  assert.match(windowProblem({ ...window, timezone: undefined }), /Timezone/);
});

test('S3: picked-bug text keeps bad tokens as typed instead of reshaping them', () => {
  assert.deepEqual(parsePick(' 12, 34 56;12 '), [12, 34, 56]);
  assert.deepEqual(parsePick('-5, 12a34, abc'), ['-5', '12a34', 'abc']);
  assert.deepEqual(parsePick(''), []);
});
