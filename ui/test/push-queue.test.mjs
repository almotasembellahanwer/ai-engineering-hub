import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pushQueue } from '../../agents/chains/push-queue.mjs';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
}

async function commitFile(clone, name, text) {
  await writeFile(path.join(clone, name), text);
  git(clone, 'add', name);
  git(clone, 'commit', '--quiet', '-m', name);
}

async function makeRuns() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'push-queue-'));
  const [remote, runs, other] = ['remote.git', 'runs', 'other'].map((name) => path.join(root, name));
  git(root, 'init', '--quiet', '--bare', '--initial-branch=bug-runs', remote);
  for (const clone of [other, runs]) {
    git(root, 'clone', '--quiet', remote, clone);
    git(clone, 'config', 'user.name', 'test');
    git(clone, 'config', 'user.email', 'test@example.invalid');
    if (clone === other) {
      git(other, 'checkout', '--quiet', '-B', 'bug-runs');
      await commitFile(other, 'settings.json', '{}');
      git(other, 'push', '--quiet', 'origin', 'bug-runs');
    }
  }
  const moveRemote = async (name) => {
    await commitFile(other, name, name);
    git(other, 'push', '--quiet', 'origin', 'bug-runs');
  };
  const writeQueue = (id) => writeFile(path.join(runs, 'queue.json'), JSON.stringify({ at: '2026-11-29T09:00:00.000Z', bugs: [{ id }] }));
  await writeQueue(1);
  return { remote, runs, moveRemote, writeQueue };
}

const remoteQueue = (remote) => JSON.parse(git(remote, 'show', 'bug-runs:queue.json'));

test('the queue is committed and pushed to bug-runs', async () => {
  const { remote, runs } = await makeRuns();
  const result = await pushQueue(runs, { decide: () => assert.fail('no retry expected') });
  assert.equal(result.pushed, true);
  assert.equal(git(remote, 'log', '-1', '--format=%s', 'bug-runs').trim(), 'queue: 2026-11-29 09:00');
});

test('G18: a push rejected because bug-runs moved is decided again and retried once', async () => {
  const { remote, runs, moveRemote, writeQueue } = await makeRuns();
  await moveRemote('other.txt');
  const result = await pushQueue(runs, { decide: async () => { await writeQueue(2); return { fire: true }; } });
  assert.equal(result.pushed, true);
  assert.deepEqual(remoteQueue(remote).bugs, [{ id: 2 }]);
  assert.equal(git(remote, 'show', 'bug-runs:other.txt'), 'other.txt');
});

test('G18: when the second decision has nothing to queue nothing is pushed', async () => {
  const { remote, runs, moveRemote } = await makeRuns();
  await moveRemote('other.txt');
  const result = await pushQueue(runs, { decide: async () => ({ fire: false }) });
  assert.equal(result.pushed, false);
  assert.throws(() => remoteQueue(remote));
});

test('G18: a second rejection fails', async () => {
  const { runs, moveRemote, writeQueue } = await makeRuns();
  await moveRemote('first.txt');
  let decisions = 0;
  const decide = async () => {
    decisions += 1;
    await moveRemote('second.txt');
    await writeQueue(2);
    return { fire: true };
  };
  await assert.rejects(pushQueue(runs, { decide }), /push/);
  assert.equal(decisions, 1);
});
