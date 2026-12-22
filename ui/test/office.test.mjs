import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { desksFor, lookFor, resultKind, safeLink, spriteRects, spriteSize } from '../public/office.js';
import { parseCycles } from '../lib/cycles.mjs';

const cycles = [
  { name: 'Feature', roles: ['implementer', 'reviewer'], plans: [
    { name: 'default', agents: { implementer: 'implementer', reviewer: 'main session' } },
    { name: 'solo', agents: { implementer: 'main session', reviewer: 'main session' } },
  ] },
  { name: 'Bug', roles: ['reviewer'], plans: [{ name: 'default', agents: { reviewer: 'bug-fixer' } }] },
];

test('there is one desk per role of each cycle, with the agent of the chosen plan', () => {
  const desks = desksFor(cycles, { Feature: 'solo', Bug: 'default' });
  assert.deepEqual(desks.map(({ cycle, role, agent, engine }) => [cycle, role, agent, engine]), [
    ['Feature', 'implementer', 'main session', 'Claude'],
    ['Feature', 'reviewer', 'main session', 'Claude'],
    ['Bug', 'reviewer', 'bug-fixer', 'Claude'],
  ]);
});

test('every role of the hub cycles has its own look', async () => {
  const hubCycles = parseCycles(await readFile(new URL('../../agents/cycles.md', import.meta.url), 'utf8'));
  const looks = hubCycles.flatMap((cycle) => cycle.roles.map((role) => JSON.stringify(lookFor(cycle.name, role))));
  assert.equal(new Set(looks).size, looks.length);
});

test('a role added later still gets a look of its own', () => {
  assert.deepEqual(lookFor('Release', 'announcer'), lookFor('Release', 'announcer'));
  assert.notDeepEqual(lookFor('Release', 'announcer'), lookFor('Release', 'packager'));
});

test('only http and https links are linkable', () => {
  assert.equal(safeLink('https://example.test/pr/1'), 'https://example.test/pr/1');
  assert.equal(safeLink('http://example.test/pr/1'), 'http://example.test/pr/1');
  for (const link of ['javascript:alert(1)', 'data:text/html,x', '//example.test', null]) assert.equal(safeLink(link), null);
});

test('a character is drawn in code inside the desk picture and wears its look', () => {
  const look = lookFor('Feature', 'qa');
  const rects = spriteRects(look);
  assert.ok(rects.every(({ x, y, width, height }) => x >= 0 && y >= 0 && x + width <= spriteSize.width && y + height <= spriteSize.height));
  for (const colour of [look.skin, look.shirt, look.hair]) assert.ok(rects.some((rect) => rect.fill === colour));
});

test('a run result is coloured by its status, whatever the skill', () => {
  const kinds = ['fix-bug done', 'main session done', 'main session failed: build broken', 'main session waiting: Q-2', 'verify-fix waiting: not deployed yet', 'red-green-test skipped: easy', 'done-checker failed: x'];
  assert.deepEqual(kinds.map(resultKind), ['done', 'done', 'failed', 'waiting', 'waiting', 'other', 'failed']);
});

test('a Feature run ref is trimmed and an empty one is refused', async () => {
  const { featureRef } = await import('../public/office.js');
  assert.equal(featureRef('  docs/specs/cart.md '), 'docs/specs/cart.md');
  assert.equal(featureRef('42'), '42');
  assert.equal(featureRef('   '), null);
  assert.equal(featureRef(undefined), null);
});

test('runs and approval items are named by their ref', async () => {
  const { runName, askTitle } = await import('../public/office.js');
  assert.equal(runName({ cycle: 'Feature', subject: { kind: 'feature', ref: '42' } }), 'Feature 42');
  assert.equal(runName({ cycle: 'Bug', subject: { bug: 7 } }), 'Bug #7');
  assert.equal(askTitle({ kind: 'approval', gate: true, system: 'Shop', role: 'approval' }), 'Start approval: Shop');
});
