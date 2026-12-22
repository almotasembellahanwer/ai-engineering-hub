import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../lib/runner/context-statusline.mjs', import.meta.url));

test('the status line script records the context percentage from the agent input', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'statusline-'));
  const file = path.join(dir, 'c.json');
  spawnSync(process.execPath, [script, file], { input: JSON.stringify({ context_window: { used_percentage: 37 } }) });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { context_window: { used_percentage: 37 } });
});

test('input without a percentage or with bad json leaves the file alone', () => {
  const file = path.join(os.tmpdir(), `statusline-none-${process.pid}.json`);
  assert.equal(spawnSync(process.execPath, [script, file], { input: '{}' }).status, 0);
  assert.equal(spawnSync(process.execPath, [script, file], { input: 'nope' }).status, 0);
  assert.equal(existsSync(file), false);
});

test('the run-handoff skill keeps the handoff rules, writes into the workspace and can be model invoked', () => {
  const text = readFileSync(fileURLToPath(new URL('../../agents/skills/tools/run-handoff/SKILL.md', import.meta.url)), 'utf8');
  assert.match(text, /^name: run-handoff$/m);
  assert.doesNotMatch(text, /disable-model-invocation/);
  assert.match(text, /suggested skills/);
  assert.match(text, /Do not duplicate/);
  assert.match(text, /Redact/);
  assert.match(text, /HANDOFF\.md/);
  assert.doesNotMatch(text, /%TEMP%|\$TMPDIR/);
});
