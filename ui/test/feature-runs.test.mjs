import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRunnerService } from '../lib/runner/service.mjs';
import { promptFor } from '../lib/runner/commands.mjs';
import { taskFolder } from '../lib/runner/compaction.mjs';
import { fakePty, fakeTimers } from './fakes.mjs';

const hub = {
  systems: [{ name: 'Shop', mainRepo: 'shop-api', relatedRepos: [] }, { name: 'Blog', mainRepo: 'blog', relatedRepos: [] }, { name: 'Lost', mainRepo: 'nowhere', relatedRepos: [] }],
  repos: [{ name: 'shop-api', path: 'C:/repos/shop' }, { name: 'blog', path: 'C:/repos/blog' }],
  cycles: [
    { name: 'Bug', roles: ['bug fixer'], active: 'default', plans: [{ name: 'default', agents: { 'bug fixer': 'bug-fixer' } }] },
    { name: 'Feature', roles: ['explorer', 'implementer', 'reviewer', 'qa'], active: 'default', plans: [{ name: 'default', agents: { explorer: 'Explore', implementer: 'implementer', reviewer: 'main session', qa: 'qa-expert' } }] },
  ],
};

async function setup({ state = hub, dir = null } = {}) {
  const folder = dir ?? await mkdtemp(path.join(os.tmpdir(), 'feature-runs-'));
  const spawned = [];
  const sent = [];
  const service = await createRunnerService({
    dir: folder,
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
    notifier: { notify: (message) => sent.push(message) },
  });
  return { dir: folder, service, spawned, sent };
}

const promptOf = (spawn) => readFile(spawn.args[0].replace('Follow the instructions in ', ''), 'utf8');

test('a started Feature run waits in Ask me and starts no agent before approval', async () => {
  const { service, spawned, sent } = await setup();
  const runId = await service.startFeature({ system: 'Shop', ref: 'docs/specs/cart.md' });
  assert.ok(runId);
  assert.equal(spawned.length, 0);
  const [ask] = service.snapshot().asks;
  assert.deepEqual({ kind: ask.kind, gate: ask.gate, system: ask.system, runId: ask.runId }, { kind: 'approval', gate: true, system: 'Shop', runId });
  assert.match(ask.text, /docs\/specs\/cart\.md/);
  assert.equal(service.snapshot().runs[0].state, 'approval');
  assert.equal(sent.length, 1);
});

test('approving starts the explorer first and the roles run one at a time in plan order, skipping main session', async () => {
  const { service, spawned, dir } = await setup();
  await service.startFeature({ system: 'Shop', ref: '42' });
  await service.decide(service.snapshot().asks[0].id, true);
  assert.deepEqual(service.snapshot().asks, []);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].options.cwd, 'C:/repos/shop');
  assert.match(await promptOf(spawned[0]), /Explore agent in the explorer role/);
  const roles = [];
  for (let step = 0; step < 3; step += 1) {
    spawned[step].pty.exit(0);
    await service.settled();
    assert.equal(spawned.length, step + 2 <= 3 ? step + 2 : 3);
    roles.push(service.snapshot().runs[0].steps[step].role);
  }
  assert.deepEqual(roles, ['explorer', 'implementer', 'qa']);
  assert.equal(service.snapshot().runs[0].state, 'done');
  const prompts = await Promise.all(spawned.map(promptOf));
  assert.match(prompts[1], /subagents\/implementer\/implementer\.md/);
  assert.match(prompts[1], /Spec: 42/);
  assert.match(prompts[1], new RegExp(`${path.join(dir, 'runs', 'Shop').replaceAll('\\', '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/feature-42/`));
});

test('rejecting stops the run and no agent ever starts', async () => {
  const { service, spawned } = await setup();
  await service.startFeature({ system: 'Shop', ref: '42' });
  await service.decide(service.snapshot().asks[0].id, false);
  assert.equal(spawned.length, 0);
  assert.equal(service.snapshot().runs[0].state, 'stopped');
  assert.deepEqual(service.snapshot().asks, []);
});

test('the same ref is a duplicate while it waits, runs or has been seen, but another system or ref is not', async () => {
  const { service } = await setup();
  assert.ok(await service.startFeature({ system: 'Shop', ref: '42' }));
  assert.equal(await service.startFeature({ system: 'Shop', ref: ' 42 ' }), null);
  assert.equal(service.snapshot().asks.length, 1);
  assert.ok(await service.startFeature({ system: 'Shop', ref: '43' }));
  assert.ok(await service.startFeature({ system: 'Blog', ref: '42' }));
});

test('an empty ref, an unknown system and a system without a repo are refused with a reason', async () => {
  const { service } = await setup();
  await assert.rejects(service.startFeature({ system: 'Shop', ref: '  ' }), /spec path/);
  await assert.rejects(service.startFeature({ system: 'Gone', ref: '1' }), /no main repo/);
  await assert.rejects(service.startFeature({ system: 'Lost', ref: '1' }), /no main repo/);
  assert.equal(service.snapshot().runs.length, 0);
});

test('a Feature cycle with only main session roles is refused', async () => {
  const { service } = await setup({ state: { ...hub, cycles: [{ name: 'Feature', roles: ['reviewer'], active: 'default', plans: [{ name: 'default', agents: { reviewer: 'main session' } }] }] } });
  await assert.rejects(service.startFeature({ system: 'Shop', ref: '1' }), /no agent roles/);
});

test('scheduled items are queued once: seen items are skipped even after the run finished or was rejected', async () => {
  const { service, dir } = await setup();
  const items = [{ system: 'Shop', ref: '7', title: 'Cart' }, { system: 'Shop', ref: '8', title: 'Wishlist' }];
  assert.equal(await service.enqueueFeatures(items), 2);
  assert.match(service.snapshot().asks[0].text, /Cart/);
  await service.decide(service.snapshot().asks[1].id, false);
  assert.equal(await service.enqueueFeatures(items), 0);
  await service.settled();
  assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'features-seen.local.json'), 'utf8')).sort(), ['Shop:7', 'Shop:8']);
});

test('items seen before a restart are not queued again', async () => {
  const first = await setup();
  await first.service.enqueueFeatures([{ system: 'Shop', ref: '7' }]);
  await first.service.settled();
  const second = await setup({ dir: first.dir });
  assert.equal(await second.service.enqueueFeatures([{ system: 'Shop', ref: '7' }]), 0);
});

test('an item of an unknown system is skipped without stopping the others', async () => {
  const { service } = await setup();
  assert.equal(await service.enqueueFeatures([{ system: 'Gone', ref: '1' }, { system: 'Shop', ref: '2' }]), 1);
});

test('a pending approval and its Ask me item survive a restart and can still be approved', async () => {
  const first = await setup();
  await first.service.startFeature({ system: 'Shop', ref: '42' });
  await first.service.settled();
  const second = await setup({ dir: first.dir });
  assert.equal(second.service.snapshot().runs[0].state, 'approval');
  await second.service.decide(second.service.snapshot().asks[0].id, true);
  assert.equal(second.spawned.length, 1);
});

test('a gate item cannot be answered as a question and a settled one cannot be decided again', async () => {
  const { service } = await setup();
  await service.startFeature({ system: 'Shop', ref: '42' });
  const [ask] = service.snapshot().asks;
  await assert.rejects(service.answer(ask.id, 'yes'), /Approve or reject/);
  await service.decide(ask.id, true);
  await assert.rejects(service.decide(ask.id, true), /not open/);
});

test('stopping a run that waits for approval rejects it and a late decision closes the item with a reason', async () => {
  const { service, spawned } = await setup();
  const runId = await service.startFeature({ system: 'Shop', ref: '42' });
  const [ask] = service.snapshot().asks;
  assert.equal(service.runner.stopRun(runId), true);
  await assert.rejects(service.decide(ask.id, true), /no longer waiting/);
  assert.deepEqual(service.snapshot().asks, []);
  assert.equal(spawned.length, 0);
});

test('a Feature step reads its status from the feature task folder and closes on a new done line', async () => {
  const { service, spawned, dir } = await setup();
  await service.startFeature({ system: 'Shop', ref: 'docs/specs/cart.md' });
  await service.decide(service.snapshot().asks[0].id, true);
  const run = service.snapshot().runs[0];
  const folder = path.join(dir, 'runs', 'Shop', taskFolder(run));
  assert.equal(await service.readStatus(run), '');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'STATUS.md'), '2026-12-06 10:00 Explore done: notes written\n');
  await service.runner.poll();
  await service.settled();
  assert.equal(spawned[0].pty.killed, true);
  spawned[0].pty.exit(0);
  await service.settled();
  assert.equal(spawned.length, 2);
});

test('a Feature step that fails twice goes to the Orchestrator and later roles never start', async () => {
  const { service, spawned } = await setup();
  await service.startFeature({ system: 'Shop', ref: '42' });
  await service.decide(service.snapshot().asks[0].id, true);
  spawned[0].pty.exit(1);
  await service.settled();
  spawned[1].pty.exit(1);
  await service.settled();
  const feature = service.snapshot().runs.find((run) => run.cycle === 'Feature');
  assert.equal(feature.state, 'failed');
  assert.deepEqual(feature.steps.map((step) => step.state), ['failed', 'pending', 'pending']);
  assert.match(await promptOf(spawned[2]), /feature-42\//);
  assert.equal(spawned.length, 3);
});

test('the Bug flow is unchanged: bugs still start at once without an approval', async () => {
  const { service, spawned } = await setup();
  await service.enqueueBugs({ openPRs: true, bugs: [{ repo: 'Shop', id: 5 }] });
  assert.equal(spawned.length, 1);
  assert.deepEqual(service.snapshot().asks, []);
});

test('task folders are safe names for paths and issue numbers', () => {
  assert.equal(taskFolder({ cycle: 'Feature', subject: { ref: '42' } }), 'feature-42');
  assert.equal(taskFolder({ cycle: 'Feature', subject: { ref: 'D:\\specs\\Cart Page.md' } }), 'feature-D-specs-Cart-Page.md');
  assert.equal(taskFolder({ cycle: 'Bug', subject: { bug: 5 } }), 'bug-5');
  assert.equal(taskFolder({ cycle: 'Orchestrator', subject: {} }), null);
});

test('the feature prompt hands the spec over by pointer and keeps the conflict rule', () => {
  const run = { system: 'Shop', cycle: 'Feature', subject: { kind: 'feature', ref: 'docs/specs/cart.md', label: 'spec docs/specs/cart.md' }, repoPath: 'C:/repos/shop', stateDir: 'C:/runs/Shop' };
  const text = promptFor(run, { role: 'qa', agent: 'qa-expert' });
  assert.match(text, /qa-expert agent in the qa role of the Feature cycle/);
  assert.match(text, /Spec: docs\/specs\/cart\.md/);
  assert.match(text, /rules\/feature\.md/);
  assert.match(text, /conflict:/);
  assert.match(text, /C:\/runs\/Shop\/feature-docs-specs-cart\.md\//);
  assert.doesNotMatch(promptFor(run, { role: 'explorer', agent: 'Explore' }), /subagents/);
});
