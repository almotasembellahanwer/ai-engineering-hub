import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deskState, doorQueue } from '../public/office.js';

const now = new Date('2026-12-06T10:00:00Z');
const bugDesk = { cycle: 'Bug', role: 'bug fixer' };
const empty = { limits: { office: 4, system: 2 }, runs: [], queue: [], agents: [] };

test('a local agent at its desk shows its state and its terminal', () => {
  const snapshot = { ...empty, agents: [{ id: 'a1', system: 'Shop', cycle: 'Bug', role: 'bug fixer', bug: 7, state: 'waiting' }] };
  assert.deepEqual(deskState({ runner: 'local', system: { name: 'Shop', runs: [] }, snapshot, desk: bugDesk, now }), { state: 'waiting', bug: 7, agentId: 'a1' });
});

test('an agent of another system or role does not sit at this desk', () => {
  const snapshot = { ...empty, agents: [{ id: 'a1', system: 'Blog', cycle: 'Bug', role: 'bug fixer', bug: 7, state: 'working' }] };
  assert.equal(deskState({ runner: 'local', system: { name: 'Shop', runs: [] }, snapshot, desk: bugDesk, now }).state, 'idle');
});

test('work waiting in the queue marks its desk queued', () => {
  const snapshot = { ...empty, queue: [{ system: 'Shop', cycle: 'Bug', role: 'bug fixer', bug: 8 }] };
  assert.deepEqual(deskState({ runner: 'local', system: { name: 'Shop', runs: [] }, snapshot, desk: bugDesk, now }), { state: 'queued', bug: 8, agentId: null });
});

test('after a run the desk shows how it ended', () => {
  const run = (state, stepState) => ({ system: 'Shop', cycle: 'Bug', subject: { bug: 9 }, state, steps: [{ role: 'bug fixer', state: stepState }] });
  const system = { name: 'Shop', runs: [] };
  assert.equal(deskState({ runner: 'local', system, snapshot: { ...empty, runs: [run('done', 'done')] }, desk: bugDesk, now }).state, 'done');
  assert.equal(deskState({ runner: 'local', system, snapshot: { ...empty, runs: [run('failed', 'failed')] }, desk: bugDesk, now }).state, 'failed');
  assert.equal(deskState({ runner: 'local', system, snapshot: { ...empty, runs: [run('interrupted', 'interrupted')] }, desk: bugDesk, now }).state, 'failed');
  assert.equal(deskState({ runner: 'local', system, snapshot: { ...empty, runs: [run('stopped', 'stopped')] }, desk: bugDesk, now }).state, 'idle');
});

test('cloud desks take their status from the latest run state and never have a terminal', () => {
  const at = (minutes) => new Date(now.getTime() - minutes * 60000).toISOString().slice(0, 16).replace('T', ' ');
  const of = (result, minutes = 5) => ({ name: 'Shop', runs: [{ bug: 3, result, at: at(minutes) }] });
  const state = (system) => deskState({ runner: 'cloud', system, snapshot: empty, desk: bugDesk, now });
  assert.deepEqual(state(of('ship-pr done: https://x')), { state: 'done', bug: 3, agentId: null });
  assert.equal(state(of('bug-fixer failed: no repro')).state, 'failed');
  assert.equal(state(of('bug-fixer waiting: Q-1')).state, 'waiting');
  assert.equal(state(of('diagnose-bug started')).state, 'working');
  assert.equal(state(of('diagnose-bug started', 300)).state, 'idle');
  assert.equal(state({ name: 'Shop', runs: [] }).state, 'idle');
});

test('cloud runs only occupy the bug fixer desk', () => {
  const system = { name: 'Shop', runs: [{ bug: 3, result: 'ship-pr done: https://x', at: '2026-12-06 09:55' }] };
  assert.equal(deskState({ runner: 'cloud', system, snapshot: empty, desk: { cycle: 'Feature', role: 'explorer' }, now }).state, 'idle');
});

test('the door shows the queue of a system in order', () => {
  const snapshot = { ...empty, queue: [{ system: 'Shop', bug: 1, role: 'bug fixer' }, { system: 'Blog', bug: 2, role: 'bug fixer' }, { system: 'Shop', bug: 3, role: 'bug fixer' }] };
  assert.deepEqual(doorQueue(snapshot, 'Shop').map((entry) => entry.bug), [1, 3]);
  assert.deepEqual(doorQueue(null, 'Shop'), []);
});

test('a desk waves while its agent has an open question or approval, not for a failure', async () => {
  const { deskWaving } = await import('../public/office.js');
  const ask = (kind, role = 'bug fixer') => ({ system: 'Shop', cycle: 'Bug', role, kind });
  assert.equal(deskWaving({ asks: [ask('question')] }, 'Shop', bugDesk), true);
  assert.equal(deskWaving({ asks: [ask('approval')] }, 'Shop', bugDesk), true);
  assert.equal(deskWaving({ asks: [ask('failure')] }, 'Shop', bugDesk), false);
  assert.equal(deskWaving({ asks: [ask('question', 'qa')] }, 'Shop', bugDesk), false);
  assert.equal(deskWaving({ asks: [ask('question')] }, 'Blog', bugDesk), false);
  assert.equal(deskWaving(null, 'Shop', bugDesk), false);
});

test('an Ask me title names the kind, room, role and bug', async () => {
  const { askTitle } = await import('../public/office.js');
  assert.equal(askTitle({ kind: 'question', system: 'Shop', role: 'bug fixer', bug: 7 }), 'Question: Shop · bug fixer #7');
});

test('runner warnings join the Ask me items first, as warnings that cannot be answered', async () => {
  const { askPanelItems, askTitle } = await import('../public/office.js');
  const items = askPanelItems({ warnings: [{ id: 'codex-compact-threshold', text: 'Set the threshold' }], asks: [{ id: 'ask-1', kind: 'question', system: 'Shop', role: 'qa', text: 'Q' }] });
  assert.deepEqual(items.map((item) => [item.id, item.kind]), [['warning-codex-compact-threshold', 'warning'], ['ask-1', 'question']]);
  assert.equal(items[0].text, 'Set the threshold');
  assert.equal(askTitle(items[0]), 'Setup warning');
  assert.deepEqual(askPanelItems(null), []);
});
