import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defaultLimits, limitsProblem, normalizeLimits, pickNext, readLimits, saveLimits } from '../lib/runner/limits.mjs';

const job = (system, id) => ({ system, id });

test('defaults are 4 for the office and 2 for a system', () => {
  assert.deepEqual(defaultLimits, { office: 4, system: 2 });
});

test('the system limit is capped to the office limit', () => {
  assert.deepEqual(normalizeLimits({ office: 1, system: 3 }), { office: 1, system: 1 });
  assert.deepEqual(normalizeLimits({ office: 6, system: 3 }), { office: 6, system: 3 });
});

test('missing or broken limits fall back to the defaults', () => {
  assert.deepEqual(normalizeLimits(undefined), defaultLimits);
  assert.deepEqual(normalizeLimits({ office: 'x', system: 0 }), defaultLimits);
});

test('limits must be positive whole numbers', () => {
  assert.equal(limitsProblem({ office: 4, system: 2 }), null);
  assert.match(limitsProblem({ office: 0, system: 1 }), /whole number/);
  assert.match(limitsProblem({ office: 4, system: 1.5 }), /whole number/);
  assert.match(limitsProblem({ office: 2, system: 3 }), /system limit/);
});

test('the oldest waiting job starts first', () => {
  const queue = [job('A', 1), job('A', 2), job('B', 3)];
  assert.deepEqual(pickNext(queue, [], { office: 4, system: 2 }), job('A', 1));
});

test('a job waits when its system is at the system limit, and a later system job goes ahead', () => {
  const queue = [job('A', 3), job('B', 4)];
  const running = [job('A', 1), job('A', 2)];
  assert.deepEqual(pickNext(queue, running, { office: 4, system: 2 }), job('B', 4));
});

test('nothing starts at the office limit', () => {
  const running = [job('A', 1), job('B', 2)];
  assert.equal(pickNext([job('C', 3)], running, { office: 2, system: 2 }), null);
});

test('within a system the order stays first in, first out', () => {
  const queue = [job('A', 5), job('A', 6)];
  assert.deepEqual(pickNext(queue, [job('A', 1)], { office: 4, system: 2 }), job('A', 5));
  assert.equal(pickNext(queue, [job('A', 1), job('A', 2)], { office: 4, system: 2 }), null);
});

test('limits are read from and saved to a local file', async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'limits-')), 'limits.local.json');
  assert.deepEqual(await readLimits(file), defaultLimits);
  assert.deepEqual(await saveLimits(file, { office: 3, system: 5 }), { office: 3, system: 3 });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { office: 3, system: 3 });
  assert.deepEqual(await readLimits(file), { office: 3, system: 3 });
  await writeFile(file, '{broken');
  assert.deepEqual(await readLimits(file), defaultLimits);
});

test('saving invalid limits is refused', async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'limits-')), 'limits.local.json');
  await assert.rejects(saveLimits(file, { office: 0, system: 1 }), /whole number/);
});
