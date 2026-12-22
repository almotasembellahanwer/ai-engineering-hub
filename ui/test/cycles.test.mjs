import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCycles, renderCycles, parseActiveCycles, renderActiveCycles, resolveActive, savePlan, deletePlan } from '../lib/cycles.mjs';

const text = `# Cycles

Intro.

## Feature

| Plan | explorer | implementer |
|---|---|---|
| default | Explore | implementer |
| solo | main session | main session |
`;

test('cycles round-trip through render and parse', () => {
  const cycles = parseCycles(text);
  assert.deepEqual(cycles, [{ name: 'Feature', roles: ['explorer', 'implementer'], plans: [
    { name: 'default', agents: { explorer: 'Explore', implementer: 'implementer' } },
    { name: 'solo', agents: { explorer: 'main session', implementer: 'main session' } },
  ] }]);
  assert.deepEqual(parseCycles(renderCycles(cycles)), cycles);
});

test('the active table lists each role of the chosen plan and parses back to the plan', () => {
  const cycles = parseCycles(text);
  const rendered = renderActiveCycles(cycles, { Feature: 'solo' });
  assert.ok(rendered.includes('| Feature | solo | implementer | main session |'));
  assert.deepEqual(parseActiveCycles(rendered), { Feature: 'solo' });
});

test('an unknown or missing choice falls back to the first plan', () => {
  const cycles = parseCycles(text);
  assert.deepEqual(resolveActive(cycles, {}), { Feature: 'default' });
  assert.deepEqual(resolveActive(cycles, { Feature: 'gone' }), { Feature: 'default' });
});

test('saving renames in place, rejects duplicates and pipes', () => {
  const cycles = parseCycles(text);
  const agents = ['main session', 'Explore', 'implementer'];
  const renamed = savePlan(cycles, 'Feature', { name: 'fast', agents: { explorer: 'Explore', implementer: 'main session' } }, agents, 'solo');
  assert.deepEqual(renamed[0].plans.map((plan) => plan.name), ['default', 'fast']);
  assert.throws(() => savePlan(cycles, 'Feature', { name: 'default', agents: { explorer: 'Explore', implementer: 'implementer' } }, agents), /already has/);
  assert.throws(() => savePlan(cycles, 'Feature', { name: 'a|b', agents: { explorer: 'Explore', implementer: 'implementer' } }, agents), /cannot contain/);
  assert.deepEqual(deletePlan(cycles, 'Feature', 'solo')[0].plans.map((plan) => plan.name), ['default']);
});
