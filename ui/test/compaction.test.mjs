import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { agentEnv, codexCompactWarning, readCodexWarning, workspaceFor, contextFromFile, handoffInput, compactInput, continueInput } from '../lib/runner/compaction.mjs';

test('Claude agents get the autocompact safety net at 45 and other env stays', () => {
  assert.deepEqual(agentEnv('Claude', { PATH: 'x' }), { PATH: 'x', CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '45' });
  assert.deepEqual(agentEnv('Codex', { PATH: 'x' }), { PATH: 'x' });
});

test('codex config without the 45 threshold gives a warning item', () => {
  assert.match(codexCompactWarning('model = "x"\n').text, /model_post_turn_compact_threshold_percent = 45/);
  assert.equal(codexCompactWarning('model = "x"\n').id, 'codex-compact-threshold');
  assert.match(codexCompactWarning('model_post_turn_compact_threshold_percent = 60\n').text, /60/);
  assert.equal(codexCompactWarning('model_post_turn_compact_threshold_percent = 45\n'), null);
  assert.equal(codexCompactWarning('  model_post_turn_compact_threshold_percent=45  # ok\n'), null);
});

test('a missing codex config file warns and a present good one does not', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'codex-'));
  assert.equal((await readCodexWarning(path.join(dir, 'config.toml'))).id, 'codex-compact-threshold');
  await writeFile(path.join(dir, 'config.toml'), 'model_post_turn_compact_threshold_percent = 45\n');
  assert.equal(await readCodexWarning(path.join(dir, 'config.toml')), null);
});

test('the run workspace is the bug folder for bug runs and the state folder otherwise', () => {
  assert.equal(workspaceFor({ cycle: 'Bug', subject: { bug: 7 }, stateDir: 'C:\\runs\\Shop' }), 'C:/runs/Shop/bug-7');
  assert.equal(workspaceFor({ cycle: 'Feature', subject: { label: 'x' }, stateDir: 'C:/runs/Shop/' }), 'C:/runs/Shop');
});

test('typed input points the agent at HANDOFF.md in the workspace', () => {
  assert.equal(handoffInput('C:/w'), '/run-handoff C:/w\r');
  assert.equal(compactInput('C:/w'), '/compact continue from C:/w/HANDOFF.md\r');
  assert.match(continueInput('C:/w'), /C:\/w\/HANDOFF\.md/);
});

test('context use is read from the status line file the agent writes', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ctx-'));
  const file = path.join(dir, 'context.json');
  assert.equal(await contextFromFile(file), null);
  await writeFile(file, JSON.stringify({ context_window: { used_percentage: 41.5 } }));
  assert.equal(await contextFromFile(file), 41.5);
  await writeFile(file, 'not json');
  assert.equal(await contextFromFile(file), null);
  await mkdir(path.join(dir, 'sub'));
  await writeFile(path.join(dir, 'sub', 'c.json'), JSON.stringify({ context_window: { used_percentage: null } }));
  assert.equal(await contextFromFile(path.join(dir, 'sub', 'c.json')), null);
});
