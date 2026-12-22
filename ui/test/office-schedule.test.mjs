import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftSchedule, officeNote, officeSwitches, roomState, schedulePayload } from '../public/office.js';
import { withDefaults } from '../../agents/chains/settings.mjs';

const sundayNoon = new Date('2026-11-29T12:00:00Z');
const window = { enabled: true, days: [0], from: 0, to: 24, timezone: 'UTC' };
const tracker = { org: 'o', project: 'p', repo: 'r' };
const stored = (changes = {}) => ({ ...withDefaults({ office: window, systems: [{ name: 'Store', ...window, from: 3, pick: [4, 5], tracker }] }), published: true, ...changes });
const names = ['Store', 'Blog'];

test('U3: the room state line is the first that applies', () => {
  const draft = draftSchedule(stored(), names);
  const [store, Blog] = draft.rooms;
  const closed = { ...window, from: 0, to: 1 };
  const cases = [
    [{ ...draft, runner: 'local', office: { ...window, enabled: false } }, store, 'Runner local'],
    [{ ...draft, office: { ...closed, enabled: false } }, Blog, 'office off'],
    [{ ...draft, office: closed }, Blog, 'outside office hours'],
    [draft, Blog, 'not set up for scheduled runs'],
    [draft, { ...store, enabled: false, ...{ from: 0, to: 1 } }, 'system off'],
    [draft, { ...store, from: 0, to: 1 }, 'outside system hours'],
    [draft, store, 'open'],
  ];
  for (const [schedule, room, expected] of cases) assert.equal(roomState(schedule, room, sundayNoon), expected);
});

test('a room has one entry per system, with the default for a system the file does not know', () => {
  const draft = draftSchedule(stored(), names);
  assert.deepEqual(draft.rooms.map((room) => [room.name, room.enabled, room.from, room.pickText, room.setUp]), [['Store', true, 3, '4, 5', true], ['Blog', false, 7, '', false]]);
});

test('U7 and U8: a refresh keeps unsaved edits, adds new rooms with the default and drops deleted ones', () => {
  const draft = draftSchedule(stored(), names);
  draft.rooms[0].from = 11;
  draft.office.to = 20;
  const next = draftSchedule(stored(), ['Store', 'orca'], draft);
  assert.deepEqual(next.rooms.map((room) => [room.name, room.from]), [['Store', 11], ['orca', 7]]);
  assert.equal(next.office.to, 20);
});

test('U11: unreadable settings give no editable schedule', () => {
  assert.equal(draftSchedule({ error: 'unreadable' }, names), null);
  assert.equal(draftSchedule(null, names), null);
});

test('Apply sends every field, with picked text parsed and bad tokens kept', () => {
  const draft = draftSchedule(stored(), ['Store']);
  draft.rooms[0].pickText = '8, abc';
  assert.deepEqual(schedulePayload(draft), {
    runner: 'cloud',
    openPRs: true,
    office: window,
    systems: [{ name: 'Store', enabled: true, days: [0], from: 3, to: 24, timezone: 'UTC', pick: [8, 'abc'] }],
  });
  assert.equal(schedulePayload(null), null);
});

test('U7 and U8: unreadable settings after a system change keep the unsaved edits and block saving', () => {
  const draft = draftSchedule(stored(), names);
  draft.rooms[0].from = 11;
  draft.office.to = 20;
  const held = draftSchedule({ error: 'unreadable' }, ['Store', 'orca'], draft);
  assert.deepEqual(held.rooms.map((room) => [room.name, room.from, room.setUp]), [['Store', 11, true], ['orca', 7, false]]);
  assert.deepEqual([held.office.to, held.error, schedulePayload(held)], [20, 'unreadable', null]);
  const readable = draftSchedule(stored(), ['Store', 'orca'], held);
  assert.deepEqual([readable.error, schedulePayload(readable).systems[0].from, readable.office.to], [undefined, 11, 20]);
});

test('D12: a room added since the page loaded starts with the default even when the file still has its name', () => {
  const draft = draftSchedule(stored(), ['Blog']);
  const [, store] = draftSchedule(stored(), ['Blog', 'Store'], draft).rooms;
  assert.deepEqual([store.enabled, store.from, store.pickText, store.setUp], [false, 7, '', true]);
});

test('U11: with unreadable settings the office switch, Open PRs and room states are unknown, not off', () => {
  const held = draftSchedule({ error: 'unreadable' }, names, draftSchedule(stored(), names));
  for (const draft of [null, held]) {
    const { office, openPRs } = officeSwitches(draft);
    assert.deepEqual([office, openPRs], [
      { text: 'Office hours unknown', pressed: 'mixed' },
      { text: 'Open PRs unknown · also for bug runs you start', pressed: 'mixed' },
    ]);
  }
  assert.equal(roomState(held, held.rooms[0], sundayNoon), 'unknown');
  assert.equal(officeNote(null, 'broken file'), 'broken file');
  assert.equal(officeNote(held), 'unreadable');
});

test('Open PRs says it also applies to bug runs the user starts', () => {
  const draft = draftSchedule(stored(), names);
  assert.deepEqual(officeSwitches(draft), {
    office: { text: 'Office hours on', pressed: 'true' },
    openPRs: { text: 'Open PRs on · also for bug runs you start', pressed: 'true' },
  });
  assert.deepEqual(officeSwitches({ ...draft, openPRs: false }).openPRs, { text: 'Open PRs off · also for bug runs you start', pressed: 'false' });
});

test('the office note only says rooms may run when something can run them', () => {
  const draft = draftSchedule(stored(), names);
  assert.equal(officeNote(draft), 'Rooms may run 00:00 to 24:00 UTC time. The cloud check is roughly hourly and can be hours late. PRs opened.');
  assert.match(officeNote({ ...draft, runner: 'local' }), /^Runner is local: no room runs on a schedule\./);
  assert.match(officeNote({ ...draft, office: { ...draft.office, days: [] } }), /^No days selected: no room runs on a schedule\./);
  assert.match(officeNote({ ...draft, office: { ...draft.office, enabled: false } }), /^No room runs on a schedule\./);
  assert.match(officeNote({ ...draft, openPRs: false, published: false }), /PRs not opened; fixes stay on their bug branch\. Not published yet\.$/);
});
