import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunner, finalStatus } from '../lib/runner/runner.mjs';
import { fakePty, fakeTimers } from './fakes.mjs';

function setup({ limits = { office: 4, system: 2 }, statuses = {}, saved = [], identify = async (pid) => `start-${pid}`, buildCommand = async (run, step) => ({ file: 'engine', args: [run.id, step.role], cwd: run.repoPath }) } = {}) {
  const timers = fakeTimers();
  const spawned = [];
  const killedPids = [];
  const stored = { runs: saved };
  const runner = createRunner({
    spawnPty: (file, args, options) => {
      const pty = fakePty();
      pty.pid = 1000 + spawned.length;
      spawned.push({ file, args, options, pty });
      return pty;
    },
    buildCommand,
    identifyPid: identify,
    readStatus: async (run) => statuses[`${run.system}/${run.subject.bug}`] ?? '',
    store: { load: async () => stored.runs, save: async (runs) => { stored.runs = JSON.parse(JSON.stringify(runs)); } },
    killPid: (pid) => killedPids.push(pid),
    timers,
    now: () => new Date('2026-12-06T10:00:00Z'),
    idleMs: 1000,
    limits,
  });
  return { runner, spawned, timers, stored, killedPids, statuses };
}

const bugRun = (system, bug, steps = [{ role: 'bug fixer', agent: 'bug-fixer' }]) => ({ system, cycle: 'Bug', subject: { bug }, repoPath: `C:/repos/${system}`, stateDir: `C:/runs/${system}`, openPRs: true, steps });

test('finalStatus recognises the end of a bug run', () => {
  assert.equal(finalStatus('2026-12-06 10:00 diagnose-bug done: root cause'), false);
  assert.equal(finalStatus('2026-12-06 10:00 ship-pr done: https://x/pr/1'), true);
  assert.equal(finalStatus('2026-12-06 10:00 bug-fixer done: no PR'), true);
  assert.equal(finalStatus('2026-12-06 10:00 bug-fixer failed: no repro'), true);
  assert.equal(finalStatus('2026-12-06 10:00 bug-fixer waiting: Q-1'), false);
  assert.equal(finalStatus(''), false);
});

test('a queued run starts its first agent at once when under the limits', async () => {
  const { runner, spawned } = setup();
  await runner.enqueue(bugRun('Shop', 7));
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].options.cwd, 'C:/repos/Shop');
  const snapshot = runner.snapshot();
  assert.equal(snapshot.agents.length, 1);
  assert.deepEqual({ system: snapshot.agents[0].system, role: snapshot.agents[0].role, bug: snapshot.agents[0].bug, state: snapshot.agents[0].state }, { system: 'Shop', role: 'bug fixer', bug: 7, state: 'working' });
});

test('work over the system limit waits in the queue in first in, first out order', async () => {
  const { runner, spawned } = setup({ limits: { office: 4, system: 1 } });
  await runner.enqueue(bugRun('Shop', 1));
  await runner.enqueue(bugRun('Shop', 2));
  await runner.enqueue(bugRun('Shop', 3));
  assert.equal(spawned.length, 1);
  assert.deepEqual(runner.snapshot().queue.map((entry) => entry.bug), [2, 3]);
  spawned[0].pty.exit(0);
  await runner.settled();
  assert.equal(spawned.length, 2);
  assert.deepEqual(runner.snapshot().queue.map((entry) => entry.bug), [3]);
});

test('the office limit holds across systems and raising it releases the queue', async () => {
  const { runner, spawned } = setup({ limits: { office: 1, system: 1 } });
  await runner.enqueue(bugRun('Shop', 1));
  await runner.enqueue(bugRun('Blog', 2));
  assert.equal(spawned.length, 1);
  await runner.setLimits({ office: 2, system: 1 });
  assert.equal(spawned.length, 2);
});

test('a bug already queued or running is not added twice', async () => {
  const { runner, spawned } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  const again = await runner.enqueue(bugRun('Shop', 1));
  assert.equal(again, null);
  assert.equal(spawned.length, 1);
});

test('roles run in order, one agent each', async () => {
  const { runner, spawned } = setup();
  await runner.enqueue({ ...bugRun('Shop', 1), cycle: 'Feature', steps: [{ role: 'explorer', agent: 'Explore' }, { role: 'implementer', agent: 'implementer' }] });
  assert.deepEqual(spawned.map((entry) => entry.args[1]), ['explorer']);
  spawned[0].pty.exit(0);
  await runner.settled();
  assert.deepEqual(spawned.map((entry) => entry.args[1]), ['explorer', 'implementer']);
  spawned[1].pty.exit(0);
  await runner.settled();
  assert.equal(runner.snapshot().runs[0].state, 'done');
});

test('a failed step is retried once by a fresh agent, then surfaced', async () => {
  const { runner, spawned } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  spawned[0].pty.emit('boom output');
  spawned[0].pty.exit(2);
  await runner.settled();
  assert.equal(spawned.length, 2);
  assert.notEqual(spawned[1].pty, spawned[0].pty);
  spawned[1].pty.emit('boom again');
  spawned[1].pty.exit(1);
  await runner.settled();
  assert.equal(spawned.length, 2);
  const [run] = runner.snapshot().runs;
  assert.equal(run.state, 'failed');
  assert.equal(run.failure.role, 'bug fixer');
  assert.match(run.failure.output, /boom again/);
  assert.equal(runner.snapshot().agents.length, 0);
});

test('a retry that succeeds finishes the run', async () => {
  const { runner, spawned } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  spawned[0].pty.exit(1);
  await runner.settled();
  spawned[1].pty.exit(0);
  await runner.settled();
  assert.equal(runner.snapshot().runs[0].state, 'done');
});

test('a failed line in STATUS.md fails the step even when the process exits cleanly', async () => {
  const { runner, spawned, statuses } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  statuses['Shop/1'] = '2026-12-06 10:00 bug-fixer failed: no repro';
  spawned[0].pty.exit(0);
  await runner.settled();
  assert.equal(spawned.length, 2);
});

test('a final status closes an agent that stays open and ends the run', async () => {
  const { runner, spawned, statuses } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  statuses['Shop/1'] = '2026-12-06 10:05 ship-pr done: https://x/pr/1';
  await runner.poll();
  assert.equal(spawned[0].pty.killed, true);
  spawned[0].pty.exit(0);
  await runner.settled();
  assert.equal(runner.snapshot().runs[0].state, 'done');
});

test('a final status that was already there before the step is ignored', async () => {
  const { runner, spawned, statuses } = setup();
  statuses['Shop/1'] = '2026-12-06 09:00 bug-fixer done: no PR';
  await runner.enqueue(bugRun('Shop', 1));
  await runner.poll();
  assert.equal(spawned[0].pty.killed, false);
});

test('a waiting status shows the agent as waiting', async () => {
  const { runner, spawned, statuses } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  statuses['Shop/1'] = '2026-12-06 10:01 bug-fixer waiting: Q-1';
  await runner.poll();
  assert.equal(runner.snapshot().agents[0].state, 'waiting');
  assert.equal(spawned[0].pty.killed, false);
});

test('typing is passed on only while the agent waits', async () => {
  const { runner, spawned, timers } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  const id = runner.snapshot().agents[0].id;
  assert.equal(runner.write(id, 'x'), false);
  timers.advance(1000);
  assert.equal(runner.write(id, 'y'), true);
  assert.deepEqual(spawned[0].pty.written, ['y']);
  assert.equal(runner.write('missing', 'z'), false);
});

test('stop works at any time, ends the run and does not retry', async () => {
  const { runner, spawned } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  const id = runner.snapshot().agents[0].id;
  assert.equal(runner.stop(id), true);
  assert.equal(spawned[0].pty.killed, true);
  spawned[0].pty.exit(1);
  await runner.settled();
  assert.equal(spawned.length, 1);
  assert.equal(runner.snapshot().runs[0].state, 'stopped');
  assert.equal(runner.stop(id), false);
});

test('a queued run can be stopped before it starts', async () => {
  const { runner } = setup({ limits: { office: 1, system: 1 } });
  await runner.enqueue(bugRun('Shop', 1));
  const queued = await runner.enqueue(bugRun('Shop', 2));
  assert.equal(runner.stopRun(queued), true);
  assert.deepEqual(runner.snapshot().queue, []);
  assert.equal(runner.snapshot().runs.find((run) => run.id === queued).state, 'stopped');
});

test('a spawn that throws fails the step', async () => {
  const timers = fakeTimers();
  let tries = 0;
  const runner = createRunner({
    spawnPty: () => { tries += 1; throw new Error('no engine'); },
    buildCommand: async () => ({ file: 'x', args: [], cwd: '.' }),
    readStatus: async () => '',
    store: { load: async () => [], save: async () => {} },
    killPid: () => {},
    timers,
    now: () => new Date(),
    idleMs: 1000,
    limits: { office: 4, system: 2 },
  });
  await runner.enqueue(bugRun('Shop', 1));
  await runner.settled();
  assert.equal(tries, 2);
  const [run] = runner.snapshot().runs;
  assert.equal(run.state, 'failed');
  assert.match(run.failure.output, /no engine/);
});

test('run state is saved and orphans of a previous server are killed and marked interrupted', async () => {
  const first = setup();
  await first.runner.enqueue(bugRun('Shop', 1));
  assert.equal(first.stored.runs[0].steps[0].pid, 1000);
  const second = setup({ saved: first.stored.runs });
  await second.runner.recover();
  assert.deepEqual(second.killedPids, [1000]);
  const [run] = second.runner.snapshot().runs;
  assert.equal(run.state, 'interrupted');
  assert.equal(run.steps[0].state, 'interrupted');
  assert.equal(second.stored.runs[0].state, 'interrupted');
  assert.equal(second.spawned.length, 0);
});

test('subscribers get the kept output first, then live output, and the stored agent list updates', async () => {
  const { runner, spawned } = setup();
  await runner.enqueue(bugRun('Shop', 1));
  const id = runner.snapshot().agents[0].id;
  spawned[0].pty.emit('first');
  const seen = [];
  const detach = runner.attach(id, (event) => seen.push(event));
  spawned[0].pty.emit('second');
  detach();
  spawned[0].pty.emit('third');
  assert.deepEqual(seen.map((event) => event.data ?? event.type), ['first', 'second']);
  assert.equal(runner.attach('missing', () => {}), null);
});


function setupWithAsks({ statuses = {} } = {}) {
  const asks = [];
  const timers = fakeTimers();
  const spawned = [];
  const runner = createRunner({
    spawnPty: (file, args, options) => {
      const pty = fakePty();
      pty.pid = 2000 + spawned.length;
      spawned.push({ pty });
      return pty;
    },
    buildCommand: async (run, step) => ({ file: 'engine', args: [run.id, step.role], cwd: run.repoPath }),
    readStatus: async (run) => statuses[`${run.system}/${run.subject.bug}`] ?? '',
    store: { load: async () => [], save: async () => {} },
    killPid: () => {},
    timers,
    now: () => new Date('2026-12-06T10:00:00Z'),
    idleMs: 1000,
    limits: { office: 4, system: 2 },
    onAsk: (ask) => asks.push(ask),
  });
  return { runner, spawned, asks, statuses };
}

test('a waiting: Q-n status reaches Ask me once', async () => {
  const { runner, asks, statuses } = setupWithAsks();
  await runner.enqueue(bugRun('Shop', 7));
  statuses['Shop/7'] = '2026-12-06 10:00 diagnose-bug waiting: Q-1';
  await runner.poll();
  await runner.poll();
  assert.equal(asks.length, 1);
  assert.deepEqual({ kind: asks[0].kind, question: asks[0].question, system: asks[0].system, role: asks[0].role, bug: asks[0].bug }, { kind: 'question', question: 1, system: 'Shop', role: 'bug fixer', bug: 7 });
});

test('a gated approval from ship-pr is an approval item', async () => {
  const { runner, asks, statuses } = setupWithAsks();
  await runner.enqueue(bugRun('Shop', 7));
  statuses['Shop/7'] = '2026-12-06 10:00 ship-pr waiting: Q-2';
  await runner.poll();
  assert.equal(asks[0].kind, 'approval');
});

test('an agent that exits on waiting without a poll still asks', async () => {
  const { runner, spawned, asks, statuses } = setupWithAsks();
  await runner.enqueue(bugRun('Shop', 7));
  statuses['Shop/7'] = '2026-12-06 10:00 diagnose-bug waiting: Q-1';
  spawned[0].pty.exit(0);
  await runner.settled();
  assert.equal(asks.length, 1);
});

test('the second failure asks, the first does not', async () => {
  const { runner, spawned, asks } = setupWithAsks();
  await runner.enqueue(bugRun('Shop', 7));
  spawned[0].pty.exit(1);
  await runner.settled();
  assert.equal(asks.length, 0);
  spawned[1].pty.exit(1);
  await runner.settled();
  assert.equal(asks.length, 1);
  assert.equal(asks[0].kind, 'failure');
  assert.equal(runner.snapshot().runs[0].failure.role, 'bug fixer');
});

test('resuming a live waiting step stops the agent and starts a fresh one without spending a retry', async () => {
  const { runner, spawned, asks, statuses } = setupWithAsks();
  const runId = await runner.enqueue(bugRun('Shop', 7));
  statuses['Shop/7'] = '2026-12-06 10:00 diagnose-bug waiting: Q-1';
  await runner.poll();
  assert.equal(await runner.resume(runId), true);
  assert.equal(spawned[0].pty.killed, true);
  spawned[0].pty.exit(1);
  await runner.settled();
  assert.equal(spawned.length, 2);
  assert.equal(runner.snapshot().runs[0].steps[0].attempts, 1);
  await runner.poll();
  assert.equal(asks.length, 1);
  assert.equal(runner.snapshot().agents[0].state, 'working');
});

test('resuming a waiting step whose agent already exited starts a fresh agent', async () => {
  const { runner, spawned, statuses } = setupWithAsks();
  const runId = await runner.enqueue(bugRun('Shop', 7));
  statuses['Shop/7'] = '2026-12-06 10:00 diagnose-bug waiting: Q-1';
  spawned[0].pty.exit(0);
  await runner.settled();
  assert.equal(runner.snapshot().runs[0].state, 'waiting');
  assert.equal(await runner.resume(runId), true);
  assert.equal(spawned.length, 2);
  assert.equal(runner.snapshot().runs[0].state, 'running');
});

test('retrying a failed run resets its attempts and clears the failure', async () => {
  const { runner, spawned } = setupWithAsks();
  const runId = await runner.enqueue(bugRun('Shop', 7));
  spawned[0].pty.exit(1);
  await runner.settled();
  spawned[1].pty.exit(1);
  await runner.settled();
  assert.equal(await runner.resume(runId, { reset: true }), true);
  assert.equal(spawned.length, 3);
  const [run] = runner.snapshot().runs;
  assert.equal(run.failure, undefined);
  assert.equal(run.steps[0].attempts, 1);
});

test('a run with nothing to resume is refused', async () => {
  const { runner, spawned } = setupWithAsks();
  assert.equal(await runner.resume('nope'), false);
  const runId = await runner.enqueue(bugRun('Shop', 7));
  spawned[0].pty.exit(0);
  await runner.settled();
  assert.equal(await runner.resume(runId), false);
});

test('an orphan is killed only when its start time and command line still match the saved ones', async () => {
  const first = setup();
  await first.runner.enqueue(bugRun('Shop', 1));
  assert.equal(first.stored.runs[0].steps[0].pidIdentity, 'start-1000');
  const reused = setup({ saved: first.stored.runs, identify: async () => 'start-other' });
  await reused.runner.recover();
  assert.deepEqual(reused.killedPids, []);
  const gone = setup({ saved: first.stored.runs, identify: async () => null });
  await gone.runner.recover();
  assert.deepEqual(gone.killedPids, []);
  assert.equal(gone.runner.snapshot().runs[0].state, 'interrupted');
});

test('an interrupted run can be resumed', async () => {
  const first = setup();
  await first.runner.enqueue(bugRun('Shop', 1));
  const second = setup({ saved: first.stored.runs });
  await second.runner.recover();
  const [run] = second.runner.snapshot().runs;
  assert.equal(await second.runner.resume(run.id), true);
  assert.equal(second.spawned.length, 1);
  assert.equal(second.runner.snapshot().runs[0].state, 'running');
});

test('a stop that arrives before the pty exists skips the spawn', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { runner, spawned } = setup({ buildCommand: async (run) => { await gate; return { file: 'engine', args: [], cwd: run.repoPath }; } });
  const enqueued = runner.enqueue(bugRun('Shop', 1));
  await new Promise((resolve) => setImmediate(resolve));
  const [run] = runner.snapshot().runs;
  assert.equal(runner.stopRun(run.id), true);
  release();
  await enqueued;
  await runner.settled();
  assert.equal(spawned.length, 0);
  assert.equal(runner.snapshot().runs[0].state, 'stopped');
});

test('stopping a queued run removes it from the queue', async () => {
  const { runner, spawned } = setup({ limits: { office: 1, system: 1 } });
  await runner.enqueue(bugRun('Shop', 1));
  await runner.enqueue(bugRun('Shop', 2));
  const queued = runner.snapshot().runs.find((run) => run.subject.bug === 2);
  assert.equal(runner.snapshot().queue.length, 1);
  assert.equal(runner.stopRun(queued.id), true);
  assert.equal(runner.snapshot().queue.length, 0);
  assert.equal(spawned.length, 1);
});

test('runs with no bug are not duplicates of each other, a repeated bug still is', async () => {
  const { runner } = setup();
  const feature = { system: 'Shop', cycle: 'Feature', subject: { ticket: 1 }, repoPath: 'C:/r', stateDir: 'C:/s', openPRs: true, steps: [{ role: 'implementer', agent: 'implementer' }] };
  assert.ok(await runner.enqueue(feature));
  assert.ok(await runner.enqueue({ ...feature, subject: { ticket: 2 } }));
  assert.ok(await runner.enqueue(bugRun('Shop', 9)));
  assert.equal(await runner.enqueue(bugRun('Shop', 9)), null);
});

test('an Orchestrator verdict is acted on only once it ends with a newline', async () => {
  const statuses = {};
  const { runner, spawned } = setup({ statuses });
  await runner.enqueue({ ...bugRun('Shop', 3), cycle: 'Orchestrator', subject: { bug: 3, about: 'r1', verdictFile: 'v' } });
  statuses['Shop/3'] = 'answered: half writ';
  await runner.poll();
  assert.equal(spawned[0].pty.killed, false);
  statuses['Shop/3'] = 'answered: half written\n';
  await runner.poll();
  assert.equal(spawned[0].pty.killed, true);
});

test('an agent that exits while its process identity is still being read is still finished', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { runner, spawned, stored } = setup({ identify: async (pid) => { await gate; return `start-${pid}`; } });
  const enqueued = runner.enqueue(bugRun('Shop', 9));
  await new Promise((resolve) => setImmediate(resolve));
  spawned[0].pty.exit(0);
  release();
  await enqueued;
  await runner.settled();
  assert.equal(runner.snapshot().agents.length, 0);
  assert.equal(stored.runs[0].state, 'done');
  assert.equal(stored.runs[0].steps[0].pidIdentity, null);
});
