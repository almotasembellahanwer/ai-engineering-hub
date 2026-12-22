import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusProblems } from '../../agents/chains/check-status.mjs';

const status = (...lines) => lines.join('\n');
const complete = [
  '2026-11-24 14:04 diagnose-bug done',
  '2026-11-24 14:10 red-green-test done',
  '2026-11-24 14:18 fix-bug done',
  '2026-11-24 14:24 review-change done',
];

test('a complete run is ready to ship', () => {
  assert.deepEqual(statusProblems(status(...complete)), []);
});

test('an Easy bug may skip the red-green test', () => {
  assert.deepEqual(statusProblems(status(complete[0], '2026-11-24 14:05 red-green-test skipped: Easy tier', complete[2], complete[3])), []);
});

test('a missing step is reported', () => {
  assert.deepEqual(statusProblems(status(complete[0], complete[1], complete[2])), ['no review-change line']);
});

test('a step whose latest line is not done is reported', () => {
  const problems = statusProblems(status(...complete, '2026-11-24 14:30 review-change waiting: Q-1'));
  assert.deepEqual(problems, ['review-change last status is "waiting: Q-1", needs done']);
});

test('a later done line clears an earlier wait', () => {
  assert.deepEqual(statusProblems(status(complete[0], '2026-11-24 14:06 red-green-test waiting: Q-1', ...complete.slice(1))), []);
});

test('a malformed line is reported', () => {
  assert.match(statusProblems(status('24/11 diagnose-bug done', ...complete.slice(1)))[0], /^line 1 is not/);
});

test('a timestamp out of order is reported', () => {
  const problems = statusProblems(status(complete[0], '2026-11-24 13:00 red-green-test done', complete[2], complete[3]));
  assert.deepEqual(problems, ['line 2 is earlier than the line before it: 2026-11-24 13:00 < 2026-11-24 14:04']);
});

test('ship-pr and bug-fixer lines do not block shipping', () => {
  assert.deepEqual(statusProblems(status(...complete, '2026-11-24 14:25 bug-fixer done: no PR', '2026-11-24 14:26 ship-pr waiting: Q-2')), []);
});
