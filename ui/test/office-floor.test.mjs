import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftSchedule, lastRun, lookFor, props, roomProps, shownSystem, spriteRects, systemState, tabAfterKey } from '../public/office.js';

const systems = [{ name: 'Store' }, { name: 'Blog' }];

test('the panel keeps the selected system, then falls back to the active one, then the first', () => {
  assert.equal(shownSystem(systems, 'Blog', 'Store'), 'Blog');
  assert.equal(shownSystem(systems, 'deleted', 'Blog'), 'Blog');
  assert.equal(shownSystem(systems, null, null), 'Store');
  assert.equal(shownSystem([], 'Store', 'Store'), null);
});

test('arrow keys, Home and End move between tabs and wrap', () => {
  const ids = ['runs', 'schedule', 'repos'];
  const cases = [['runs', 'ArrowRight', 'schedule'], ['repos', 'ArrowRight', 'runs'], ['runs', 'ArrowLeft', 'repos'], ['repos', 'Home', 'runs'], ['runs', 'End', 'repos'], ['runs', 'Enter', null]];
  for (const [current, key, expected] of cases) assert.equal(tabAfterKey(ids, current, key), expected);
});

test('a room and its card show the schedule state, or unknown when settings cannot be read', () => {
  const sundayNoon = new Date('2026-11-29T12:00:00Z');
  const window = { enabled: true, days: [0], from: 0, to: 24, timezone: 'UTC' };
  const tracker = { org: 'o', project: 'p', repo: 'r' };
  const draft = draftSchedule({ runner: 'cloud', openPRs: true, published: true, office: window, systems: [{ name: 'Store', ...window, pick: [], tracker }] }, ['Store']);
  assert.equal(systemState(draft, 'Store', sundayNoon), 'open');
  assert.equal(systemState(draft, 'added-elsewhere', sundayNoon), 'unknown');
  assert.equal(systemState(null, 'Store', sundayNoon), 'unknown');
  assert.equal(systemState({ ...draft, error: 'unreadable' }, 'Store', sundayNoon), 'unknown');
});

test('a card shows the newest run with its status colour, or that none is recorded', () => {
  const runs = [{ bug: 12, result: 'fix-bug failed: build', at: '2026-12-01 10:00' }, { bug: 9, result: 'ship-pr done', at: '2026-11-30 09:00' }];
  assert.deepEqual(lastRun({ runs }), { text: '#12 fix-bug failed: build', at: '2026-12-01 10:00', kind: 'failed' });
  assert.deepEqual(lastRun({ runs: [] }), { text: 'No runs recorded', at: '', kind: 'other' });
});

test('the chair is drawn behind the character and the desk in front of it', () => {
  const look = lookFor('Feature', 'qa');
  const order = spriteRects(look).map((rect) => rect.part ?? 'character');
  assert.ok(order.indexOf('chair') < order.indexOf('character'));
  const rects = spriteRects(look);
  assert.ok(rects.findIndex((rect) => rect.part === 'desk-top') > rects.findIndex((rect) => rect.fill === look.shirt));
});

test('every piece of furniture is drawn in code inside its own picture', () => {
  assert.deepEqual(Object.keys(props), ['plant', 'shelf', 'cooler', 'printer']);
  for (const { width, height, rects } of Object.values(props)) {
    assert.ok(rects.length > 3);
    assert.ok(rects.every((rect) => rect.fill && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width && rect.y + rect.height <= height));
  }
});

test('neighbouring rooms are furnished differently and always with known pieces', () => {
  assert.notDeepEqual(roomProps(0), roomProps(1));
  for (let index = 0; index < 12; index += 1) assert.ok(roomProps(index).every((name) => name in props));
});
