import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRunnerService } from '../lib/runner/service.mjs';
import { fakePty, fakeTimers } from './fakes.mjs';

const state = {
  systems: [{ name: 'Shop', mainRepo: 'shop-api', relatedRepos: [] }, { name: 'Blog', mainRepo: 'blog', relatedRepos: [] }],
  repos: [{ name: 'shop-api', path: 'C:/repos/shop' }, { name: 'blog', path: 'C:/repos/blog' }],
  cycles: [
    { name: 'Bug', roles: ['bug fixer'], active: 'default', plans: [{ name: 'default', agents: { 'bug fixer': 'bug-fixer' } }] },
  ],
};

async function setup(notifier) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'service-'));
  const spawned = [];
  const service = await createRunnerService({
    dir,
    readHubState: async () => state,
    spawnPty: (file, args, options) => {
      const pty = fakePty();
      spawned.push({ file, args, options, pty });
      return pty;
    },
    findExecutable: (name) => `C:\\bin\\${name}.exe`,
    readSettings: async () => ({ runner: 'local', openPRs: true, office: {}, systems: [] }),
    collect: async () => [],
    runGate: async () => ({ fire: false, reason: 'idle', log: [], failures: [] }),
    killPid: () => {},
    timers: fakeTimers(),
    now: () => new Date('2026-12-06T10:00:00Z'),
    notifier,
  });
  return { dir, service, spawned };
}

test('queued bugs start in the main repo of their system with the cycle roles from the active plan', async () => {
  const { service, spawned, dir } = await setup();
  await service.enqueueBugs({ openPRs: false, bugs: [{ repo: 'Shop', id: 5, action: 'start', reason: 'new' }] });
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].options.cwd, 'C:/repos/shop');
  assert.equal(spawned[0].file, 'C:\\bin\\claude.exe');
  const promptPath = spawned[0].args[0].replace('Follow the instructions in ', '');
  const prompt = await readFile(promptPath, 'utf8');
  assert.match(prompt, /bug-fixer\.md/);
  assert.match(prompt, /bug 5/);
  assert.match(prompt, /pr=off/);
  assert.match(prompt, new RegExp(path.join(dir, 'runs', 'Shop').replaceAll('\\', '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(service.runner.snapshot().agents[0].system, 'Shop');
});

test('a system that is not in the registry is skipped', async () => {
  const { service, spawned } = await setup();
  await service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Gone', id: 1, action: 'start' }] });
  assert.equal(spawned.length, 0);
});

test('limits are saved to the local file and applied at once', async () => {
  const { service, spawned, dir } = await setup();
  await service.setLimits({ office: 1, system: 1 });
  await service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 1 }, { repo: 'Blog', id: 2 }] });
  assert.equal(spawned.length, 1);
  assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'limits.local.json'), 'utf8')), { office: 1, system: 1 });
  await service.setLimits({ office: 2, system: 1 });
  assert.equal(spawned.length, 2);
});

test('the status of a bug run is read from its task state folder', async () => {
  const { service, dir } = await setup();
  const folder = path.join(dir, 'runs', 'Shop', 'bug-5');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'STATUS.md'), '2026-12-06 10:00 bug-fixer failed: x\n');
  assert.match(await service.readStatus({ cycle: 'Bug', stateDir: path.join(dir, 'runs', 'Shop'), subject: { bug: 5 } }), /failed/);
  assert.equal(await service.readStatus({ cycle: 'Bug', stateDir: path.join(dir, 'runs', 'Shop'), subject: { bug: 6 } }), '');
});

test('the snapshot carries the gate result for the room', async () => {
  const { service } = await setup();
  await service.gate.tick();
  assert.equal(service.snapshot().gate.reason, 'idle');
});

test('a restart marks runs of the previous server interrupted', async () => {
  const { service, dir } = await setup();
  await service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 1 }] });
  await service.runner.settled();
  const killed = [];
  const again = await createRunnerService({
    dir, readHubState: async () => state, spawnPty: () => fakePty(), findExecutable: () => 'x', readSettings: async () => ({}), collect: async () => [],
    runGate: async () => ({}), killPid: (pid) => killed.push(pid), timers: fakeTimers(), now: () => new Date(),
  });
  assert.equal(again.snapshot().runs[0].state, 'interrupted');
});

const questionFile = [
  '## Q-1 bug 5: Is the null id expected?',
  'Evidence:',
  '1. row 4',
  'Recommended: yes',
  'Answer:',
  '',
].join('\n');

async function orchestrate(context, verdict, code = 0) {
  const orchestrator = context.spawned.at(-1);
  const prompt = await readFile(orchestrator.args[0].replace('Follow the instructions in ', ''), 'utf8');
  const verdictFile = prompt.match(/^Verdict file: (.+)$/m)[1];
  if (verdict !== null) await writeFile(verdictFile, verdict, 'utf8');
  orchestrator.pty.exit(code);
  await context.service.settled();
  return prompt;
}

async function waitingRun(notifier, verdict = 'ask-me: needs a person') {
  const context = await setup(notifier);
  await context.service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 5 }] });
  const folder = path.join(context.dir, 'runs', 'Shop', 'bug-5');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'STATUS.md'), '2026-12-06 10:00 diagnose-bug waiting: Q-1\n');
  await writeFile(path.join(folder, 'QUESTIONS.md'), questionFile);
  await context.service.runner.poll();
  await context.service.settled();
  await orchestrate(context, verdict);
  return { ...context, folder };
}

test('a question from a running agent reaches Ask me with its text and notifies once', async () => {
  const sent = [];
  const { service } = await waitingRun({ notify: (message) => sent.push(message) });
  const [ask] = service.snapshot().asks;
  assert.deepEqual({ kind: ask.kind, text: ask.text, evidence: ask.evidence, recommended: ask.recommended, system: ask.system, role: ask.role }, { kind: 'question', text: 'Is the null id expected?', evidence: '1. row 4', recommended: 'yes', system: 'Shop', role: 'bug fixer' });
  await service.runner.poll();
  await service.settled();
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /null id/);
});

test('answering writes under Answer: and re-dispatches the step with a fresh agent', async () => {
  const { service, spawned, folder } = await waitingRun();
  const [ask] = service.snapshot().asks;
  await service.answer(ask.id, 'yes, ignore it');
  assert.match(await readFile(path.join(folder, 'QUESTIONS.md'), 'utf8'), /Answer: yes, ignore it/);
  assert.deepEqual(service.snapshot().asks, []);
  spawned[0].pty.exit(1);
  await service.settled();
  assert.equal(spawned.length, 3);
  assert.notEqual(spawned[2].pty, spawned[0].pty);
});

test('a second failure lands in Ask me and a retry answer starts a fresh agent', async () => {
  const { service, spawned } = await setup();
  await service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 5 }] });
  spawned[0].pty.exit(1);
  await service.settled();
  spawned[1].pty.exit(1);
  await service.settled();
  await orchestrate({ service, spawned }, 'ask-me: same assertion twice');
  const [ask] = service.snapshot().asks;
  assert.equal(ask.kind, 'failure');
  assert.equal(service.snapshot().runs.find((run) => run.cycle === 'Bug').failure.role, 'bug fixer');
  await service.answer(ask.id, 'retry');
  assert.equal(spawned.length, 4);
});

test('answering an item that is not open is refused', async () => {
  const { service } = await waitingRun();
  const [ask] = service.snapshot().asks;
  service.dismiss(ask.id);
  await assert.rejects(service.answer(ask.id, 'x'), /not open/);
});

test('Claude agents start with the autocompact override and a status line that records context use', async () => {
  const { service, spawned, dir } = await setup();
  await service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 5, action: 'start' }] });
  assert.equal(spawned[0].options.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE, '45');
  assert.equal(spawned[0].args[1], '--settings');
  const settings = JSON.parse(await readFile(spawned[0].args[2], 'utf8'));
  assert.equal(settings.statusLine.type, 'command');
  assert.match(settings.statusLine.command, /context-statusline\.mjs/);
  assert.match(settings.statusLine.command, /contexts/);
  assert.ok(spawned[0].args[2].startsWith(dir));
});

test('the context reader returns what the status line recorded for the run', async () => {
  const { service, spawned, dir } = await setup();
  await service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 5, action: 'start' }] });
  const run = service.runner.snapshot().runs[0];
  assert.equal(await service.readContext(run, run.steps[0]), null);
  const settings = JSON.parse(await readFile(spawned[0].args[2], 'utf8'));
  const file = /"([^"]+\.json)"\s*$/.exec(settings.statusLine.command)[1];
  await writeFile(file, JSON.stringify({ context_window: { used_percentage: 42 } }));
  assert.equal(await service.readContext(run, run.steps[0]), 42);
  assert.ok(dir);
});

test('a missing codex threshold shows up as a warning in the runner state', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'service-'));
  const codexConfigPath = path.join(dir, 'config.toml');
  const make = () => createRunnerService({
    dir, readHubState: async () => state, spawnPty: () => fakePty(), findExecutable: () => 'x', readSettings: async () => ({}), collect: async () => [],
    runGate: async () => ({ fire: false, log: [], failures: [] }), killPid: () => {}, timers: fakeTimers(), now: () => new Date('2026-12-06T10:00:00Z'), codexConfigPath,
  });
  assert.equal((await make()).snapshot().warnings[0].id, 'codex-compact-threshold');
  await writeFile(codexConfigPath, 'model_post_turn_compact_threshold_percent = 45\n');
  assert.deepEqual((await make()).snapshot().warnings, []);
});

const approvalStatus = '2026-12-06 10:00 ship-pr waiting: Q-1\n';

async function runningBug(options = {}) {
  const context = await setup();
  if (options.limits) await context.service.setLimits(options.limits);
  await context.service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 5 }] });
  const folder = path.join(context.dir, 'runs', 'Shop', 'bug-5');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'QUESTIONS.md'), questionFile);
  return { ...context, folder };
}

async function ask(context, status = '2026-12-06 10:00 diagnose-bug waiting: Q-1\n') {
  await writeFile(path.join(context.folder, 'STATUS.md'), status);
  await context.service.runner.poll();
  await context.service.settled();
}

test('a question the docs already answer is answered by the Orchestrator and never reaches Ask me', async () => {
  const context = await runningBug();
  await ask(context);
  assert.equal(context.spawned.length, 2);
  const prompt = await orchestrate(context, 'answered: yes, the spec section 2 says a null id is expected');
  assert.match(prompt, /orchestrator\.md/);
  assert.match(prompt, /kind=question/);
  assert.match(prompt, /Q-1/);
  assert.match(await readFile(path.join(context.folder, 'QUESTIONS.md'), 'utf8'), /Answer: yes, the spec section 2/);
  assert.deepEqual(context.service.snapshot().asks, []);
  context.spawned[0].pty.exit(1);
  await context.service.settled();
  assert.equal(context.spawned.length, 3);
});

test('a question the Orchestrator cannot settle reaches Ask me with its reason', async () => {
  const { service } = await waitingRun(undefined, 'ask-me: the spec does not say which customers count');
  const [item] = service.snapshot().asks;
  assert.equal(item.kind, 'question');
  assert.equal(item.orchestrator, 'the spec does not say which customers count');
});

test('a missing, empty or malformed verdict goes to Ask me', async () => {
  for (const verdict of [null, '', 'sure, whatever', 'answered:']) {
    const { service } = await waitingRun(undefined, verdict);
    assert.equal(service.snapshot().asks.length, 1, String(verdict));
    assert.equal(service.snapshot().asks[0].orchestrator, '');
  }
});

test('an approval goes straight to Ask me and no Orchestrator starts', async () => {
  const context = await runningBug();
  await ask(context, approvalStatus);
  assert.equal(context.spawned.length, 1);
  assert.equal(context.service.snapshot().asks[0].kind, 'approval');
});

test('an answered verdict cannot settle an approval or a failure', async () => {
  const context = await setup();
  await context.service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 5 }] });
  context.spawned[0].pty.exit(1);
  await context.service.settled();
  context.spawned[1].pty.exit(1);
  await context.service.settled();
  await orchestrate(context, 'answered: just go on');
  assert.equal(context.service.snapshot().asks[0].kind, 'failure');
  assert.equal(context.spawned.length, 3);
});

test('a retry verdict restarts a failed step once and the next one goes to Ask me', async () => {
  const context = await setup();
  await context.service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 5 }] });
  const failTwice = async () => {
    context.spawned.at(-1).pty.exit(1);
    await context.service.settled();
    context.spawned.at(-1).pty.exit(1);
    await context.service.settled();
  };
  await failTwice();
  const prompt = await orchestrate(context, 'retry');
  assert.match(prompt, /kind=failure/);
  assert.deepEqual(context.service.snapshot().asks, []);
  assert.equal(context.spawned.length, 4);
  context.spawned.at(-1).pty.exit(1);
  await context.service.settled();
  context.spawned.at(-1).pty.exit(1);
  await context.service.settled();
  await orchestrate(context, 'retry');
  assert.equal(context.service.snapshot().asks.length, 1);
});

test('an Orchestrator that fails twice sends the original ask to Ask me and starts no further Orchestrator', async () => {
  const context = await runningBug();
  await ask(context);
  context.spawned.at(-1).pty.exit(1);
  await context.service.settled();
  context.spawned.at(-1).pty.exit(1);
  await context.service.settled();
  assert.equal(context.spawned.length, 3);
  assert.equal(context.service.snapshot().asks.length, 1);
  assert.equal(context.service.snapshot().asks[0].kind, 'question');
});

test('the Orchestrator starts even when the asking agent holds the only slot, and no agent starts while the office is quiet', async () => {
  const context = await runningBug({ limits: { office: 1, system: 1 } });
  assert.equal(context.spawned.length, 1);
  await ask(context);
  assert.equal(context.spawned.length, 2);
  assert.equal(context.service.snapshot().agents.filter((agent) => agent.role === 'orchestrator').length, 1);
});

test('an answer that cannot resume the run keeps the question open and reports an error', async () => {
  const { service, spawned } = await waitingRun();
  const [ask] = service.snapshot().asks;
  service.runner.stopRun(ask.runId);
  spawned[0].pty.exit(1);
  await service.settled();
  await assert.rejects(service.answer(ask.id, 'yes'), /could not be resumed/);
  assert.equal(service.snapshot().asks.length, 1);
});

test('open asks survive a restart and the interrupted run can be resumed from the answer', async () => {
  const { service, dir, spawned } = await waitingRun();
  await service.settled();
  assert.equal(service.snapshot().asks.length, 1);
  const again = await createRunnerService({
    dir, readHubState: async () => state, spawnPty: (...args) => { const pty = fakePty(); spawned.push({ args, pty }); return pty; }, findExecutable: () => 'x', readSettings: async () => ({}), collect: async () => [],
    runGate: async () => ({}), killPid: () => {}, timers: fakeTimers(), now: () => new Date(),
  });
  const [ask] = again.snapshot().asks;
  assert.equal(ask.kind, 'question');
  assert.equal(ask.text, 'Is the null id expected?');
  const before = spawned.length;
  await again.answer(ask.id, 'yes');
  assert.equal(spawned.length, before + 1);
  assert.deepEqual(again.snapshot().asks, []);
});

const conflictStatus = '2026-12-06 10:05 bug-fixer conflict: the diagnosis says tier 2 but the spec says tier 3\n';

async function conflicted(verdict) {
  const context = await runningBug();
  await ask(context, conflictStatus);
  const prompt = await orchestrate(context, verdict);
  return { ...context, prompt };
}

test('a conflict line stops the agent and the Orchestrator is asked with the conflict text', async () => {
  const context = await runningBug();
  await ask(context, conflictStatus);
  assert.equal(context.spawned[0].pty.killed, true);
  assert.equal(context.spawned.length, 2);
  const prompt = await orchestrate(context, 'ask-me: two sources disagree');
  assert.match(prompt, /kind=conflict/);
  assert.match(prompt, /the diagnosis says tier 2 but the spec says tier 3/);
  const [item] = context.service.snapshot().asks;
  assert.equal(item.kind, 'conflict');
  assert.equal(item.text, 'the diagnosis says tier 2 but the spec says tier 3');
  assert.equal(item.orchestrator, 'two sources disagree');
});

test('an answered verdict writes the resolution and resumes the step with a fresh agent', async () => {
  const context = await conflicted('answered: the spec is newer, use tier 3');
  assert.deepEqual(context.service.snapshot().asks, []);
  assert.match(await readFile(path.join(context.folder, 'CONFLICT.md'), 'utf8'), /Resolution: the spec is newer, use tier 3/);
  context.spawned[0].pty.exit(0);
  await context.service.settled();
  assert.equal(context.spawned.length, 3);
  assert.equal(context.service.snapshot().runs.find((run) => run.cycle === 'Bug').steps[0].state, 'working');
});

test('a second conflict on the same run after a resolution goes straight to Ask me', async () => {
  const context = await conflicted('answered: use tier 3');
  context.spawned[0].pty.exit(0);
  await context.service.settled();
  const before = context.spawned.length;
  await ask(context, `${conflictStatus}2026-12-06 10:09 bug-fixer conflict: the schema differs from the diagnosis\n`);
  assert.equal(context.spawned.length, before);
  const [item] = context.service.snapshot().asks;
  assert.equal(item.kind, 'conflict');
  assert.equal(item.text, 'the schema differs from the diagnosis');
});

test('a retry verdict resumes a conflicted step once', async () => {
  const context = await conflicted('retry');
  assert.deepEqual(context.service.snapshot().asks, []);
  context.spawned[0].pty.exit(0);
  await context.service.settled();
  assert.equal(context.spawned.length, 3);
});

test('a conflicted step that already exited can be resumed from Ask me with the written resolution', async () => {
  const context = await conflicted('ask-me: needs a person');
  context.spawned[0].pty.exit(0);
  await context.service.settled();
  assert.equal(context.service.snapshot().runs.find((run) => run.cycle === 'Bug').steps[0].state, 'conflict');
  const [item] = context.service.snapshot().asks;
  await context.service.answer(item.id, 'use tier 3');
  assert.match(await readFile(path.join(context.folder, 'CONFLICT.md'), 'utf8'), /Conflict: the diagnosis says tier 2[^\n]*\nResolution: use tier 3/);
  assert.equal(context.spawned.length, 3);
  assert.deepEqual(context.service.snapshot().asks, []);
});
