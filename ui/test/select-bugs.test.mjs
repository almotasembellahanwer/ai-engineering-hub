import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, selectBugs, isAnswered } from '../../agents/chains/select-bugs.mjs';

const now = new Date('2026-11-27T12:00:00Z');
const status = (...lines) => lines.join('\n');

test('a new bug starts', () => {
  assert.equal(decide({ id: 1 }, now).action, 'start');
});

test('a bug with a linked PR is skipped', () => {
  assert.deepEqual(decide({ id: 1, prLinked: true, branchExists: true }, now), { action: 'skip', reason: 'PR linked' });
});

test('a bug branch with no run state belongs to another workflow and is skipped', () => {
  assert.equal(decide({ id: 1, branchExists: true }, now).action, 'skip');
});

test('an unanswered question skips and an answered one resumes', () => {
  const statusText = status('2026-11-27 09:00 diagnose-bug waiting: Q-2');
  const open = '## Q-2 bug 1: which one?\nEvidence:\n1. x\nRecommended: a\nAnswer:\n';
  assert.deepEqual(decide({ id: 1, statusText, questionsText: open }, now), { action: 'skip', reason: 'waiting on Q-2' });
  assert.equal(decide({ id: 1, statusText, questionsText: `${open}use a\n` }, now).action, 'resume');
});

test('failed, diagnose skipped and shipped bugs are skipped', () => {
  assert.equal(decide({ id: 1, statusText: '2026-11-27 09:00 fix-bug failed: build broken' }, now).action, 'skip');
  assert.equal(decide({ id: 1, statusText: '2026-11-27 09:00 diagnose-bug skipped: not a bug' }, now).action, 'skip');
  assert.equal(decide({ id: 1, statusText: '2026-11-27 09:00 ship-pr done: https://x/pr/1' }, now).reason, 'shipped');
});

test('a recent done line is a claim; an old one resumes', () => {
  assert.equal(decide({ id: 1, statusText: '2026-11-27 11:00 red-green-test done' }, now).reason, 'claimed by a recent run');
  assert.equal(decide({ id: 1, statusText: '2026-11-27 09:00 red-green-test done' }, now).action, 'resume');
});

test('a self-clearing wait resumes', () => {
  assert.equal(decide({ id: 1, statusText: '2026-11-27 11:50 ship-pr waiting: not merged yet' }, now).action, 'resume');
});

test('at most three bugs run per tick', () => {
  const result = selectBugs([1, 2, 3, 4, { id: 5, prLinked: true }].map((bug) => (typeof bug === 'number' ? { id: bug } : bug)), now);
  assert.deepEqual(result.map((entry) => entry.action), ['start', 'start', 'start', 'skip', 'skip']);
  assert.equal(result[3].reason, 'cap reached this tick');
});

test('an answer only counts under its own question', () => {
  const text = '## Q-1 bug 1: a?\nAnswer: yes\n## Q-2 bug 1: b?\nAnswer:\n';
  assert.equal(isAnswered(text, 1), true);
  assert.equal(isAnswered(text, 2), false);
});

test('a bug fixed with PRs off waits for PRs to be switched on', () => {
  const bug = { id: 1, statusText: '2026-11-27 09:00 bug-fixer done: no PR' };
  assert.deepEqual(decide(bug, now, { openPRs: false }), { action: 'skip', reason: 'fixed, PRs off' });
  assert.equal(decide(bug, now, { openPRs: true }).action, 'resume');
});
