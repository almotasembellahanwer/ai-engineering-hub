import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orchestratorPrompt, parseVerdict } from '../lib/runner/orchestrator.mjs';

test('the verdict is read from the first line', () => {
  assert.deepEqual(parseVerdict('answered: yes, see the spec\nsecond line\n'), { kind: 'answered', note: 'yes, see the spec\nsecond line' });
  assert.deepEqual(parseVerdict('\n retry \n'), { kind: 'retry', note: '' });
  assert.deepEqual(parseVerdict('ask-me: a data change'), { kind: 'ask-me', note: 'a data change' });
  assert.deepEqual(parseVerdict('ANSWERED: ok'), { kind: 'answered', note: 'ok' });
});

test('anything that is not a clear verdict means Ask me', () => {
  for (const text of ['', null, undefined, 'probably fine', 'answered:', 'retrying later']) assert.equal(parseVerdict(text).kind, 'ask-me');
});

test('the prompt points at the Orchestrator definition, the ask and the verdict file', () => {
  const prompt = orchestratorPrompt({ ask: { kind: 'failure', role: 'bug fixer', output: 'boom' }, stateFolder: 'C:/runs/Shop/bug-5/', repoPath: 'C:/repos/shop', verdictFile: 'C:/runs/v.verdict', label: 'failure on bug 5' });
  assert.match(prompt, /subagents\/orchestrator\/orchestrator\.md/);
  assert.match(prompt, /kind=failure/);
  assert.match(prompt, /boom/);
  assert.match(prompt, /Verdict file: C:\/runs\/v\.verdict/);
});
