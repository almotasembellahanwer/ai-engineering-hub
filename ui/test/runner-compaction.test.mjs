import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner } from '../lib/runner/runner.mjs';
import { fakePty, fakeTimers } from './fakes.mjs';

function setup(percents) {
  const timers = fakeTimers();
  const spawned = [];
  const runner = createRunner({
    spawnPty: () => {
      const pty = fakePty();
      pty.pid = 1;
      spawned.push(pty);
      return pty;
    },
    buildCommand: async () => ({ file: 'engine', args: [], cwd: 'C:/repos/Shop' }),
    readStatus: async () => '',
    readContext: async () => percents.shift() ?? 0,
    store: { load: async () => [], save: async () => {} },
    killPid: () => {},
    timers,
    now: () => new Date('2026-12-06T10:00:00Z'),
    idleMs: 1000,
    limits: { office: 4, system: 2 },
  });
  return { runner, spawned, timers };
}

const run = { system: 'Shop', cycle: 'Bug', subject: { bug: 7 }, repoPath: 'C:/repos/Shop', stateDir: 'C:/runs/Shop', openPRs: true, steps: [{ role: 'bug fixer', agent: 'bug-fixer' }] };

async function turn(runner, timers, pty) {
  pty.emit('output');
  timers.advance(1000);
  await runner.settled();
}

test('below 40 percent after a turn nothing is typed', async () => {
  const { runner, spawned, timers } = setup([39.9]);
  await runner.enqueue(run);
  await turn(runner, timers, spawned[0]);
  assert.deepEqual(spawned[0].written, []);
});

test('at 40 percent the handoff is typed, then the compact pointing at HANDOFF.md, then the agent continues', async () => {
  const { runner, spawned, timers } = setup([40, 12, 12]);
  await runner.enqueue(run);
  await turn(runner, timers, spawned[0]);
  assert.deepEqual(spawned[0].written, ['/run-handoff C:/runs/Shop/bug-7\r']);
  await turn(runner, timers, spawned[0]);
  assert.deepEqual(spawned[0].written.at(-1), '/compact continue from C:/runs/Shop/bug-7/HANDOFF.md\r');
  await turn(runner, timers, spawned[0]);
  assert.match(spawned[0].written.at(-1), /HANDOFF\.md/);
  assert.equal(spawned[0].written.length, 3);
});

test('a stale high reading after compaction does not start a second handoff until the use dropped once', async () => {
  const { runner, spawned, timers } = setup([45, 45, 20, 41]);
  await runner.enqueue(run);
  for (let i = 0; i < 4; i += 1) await turn(runner, timers, spawned[0]);
  assert.equal(spawned[0].written.length, 3);
  await turn(runner, timers, spawned[0]);
  await turn(runner, timers, spawned[0]);
  assert.equal(spawned[0].written.at(-1), '/run-handoff C:/runs/Shop/bug-7\r');
});

test('an unreadable context reading types nothing', async () => {
  const { runner, spawned, timers } = setup([null]);
  await runner.enqueue(run);
  await turn(runner, timers, spawned[0]);
  assert.deepEqual(spawned[0].written, []);
});

test('without a context reader the runner never types on its own', async () => {
  const timers = fakeTimers();
  const ptys = [];
  const runner = createRunner({
    spawnPty: () => { const pty = fakePty(); ptys.push(pty); return pty; },
    buildCommand: async () => ({ file: 'engine', args: [], cwd: '.' }),
    readStatus: async () => '', store: { load: async () => [], save: async () => {} }, killPid: () => {}, timers,
    now: () => new Date(), idleMs: 1000, limits: { office: 4, system: 2 },
  });
  await runner.enqueue(run);
  await turn(runner, timers, ptys[0]);
  assert.deepEqual(ptys[0].written, []);
});

test('warnings are listed in the runner state once per id', () => {
  const { runner } = setup([]);
  assert.deepEqual(runner.snapshot().warnings, []);
  runner.addWarning({ id: 'a', text: 'one' });
  runner.addWarning({ id: 'a', text: 'again' });
  runner.addWarning({ id: 'b', text: 'two' });
  assert.deepEqual(runner.snapshot().warnings, [{ id: 'a', text: 'again' }, { id: 'b', text: 'two' }]);
});
