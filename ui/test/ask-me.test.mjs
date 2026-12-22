import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAskMe, parseQuestion, writeAnswer } from '../lib/runner/ask-me.mjs';
import { createNotifier } from '../lib/runner/notifier.mjs';

const questions = [
  '## Q-1 bug 7: Is the null customer id expected?',
  'Evidence:',
  '1. row 4 of Orders',
  'Recommended: yes, ignore it',
  'Answer:',
  '',
  '## Q-2 bug 7: Approve the fix?',
  'Evidence:',
  '1. tests green',
  'Recommended: approve',
  'Answer:',
  '',
].join('\n');

test('a question is read from QUESTIONS.md by its number', () => {
  assert.deepEqual(parseQuestion(questions, 2), { question: 'Approve the fix?', evidence: '1. tests green', recommended: 'approve' });
  assert.equal(parseQuestion(questions, 9), null);
});

test('an answer is written under Answer: of its own question only', () => {
  const next = writeAnswer(questions, 1, 'yes');
  assert.match(next, /Answer: yes\n\n## Q-2/);
  assert.match(next, /Q-2[\s\S]*Answer:\n$/);
  assert.throws(() => writeAnswer(questions, 9, 'x'), /Q-9/);
  assert.throws(() => writeAnswer(questions, 1, '  '), /empty/);
});

test('a new item notifies once and a repeat of an open item is ignored', () => {
  const sent = [];
  const askMe = createAskMe({ notifier: { notify: (message) => sent.push(message) }, now: () => new Date('2026-12-06T10:00:00Z') });
  const entry = { kind: 'question', runId: 'r1', question: 1, system: 'Shop', role: 'bug fixer', text: 'Is it expected?' };
  const item = askMe.add(entry);
  assert.equal(askMe.add(entry), null);
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /Shop/);
  assert.equal(sent[0].body, 'Is it expected?');
  askMe.close(item.id);
  assert.deepEqual(askMe.open(), []);
});

test('a notifier that throws or rejects does not lose the item', () => {
  const askMe = createAskMe({ notifier: { notify: () => { throw new Error('no'); } }, now: () => new Date() });
  assert.ok(askMe.add({ kind: 'failure', runId: 'r', system: 'S', role: 'x', text: 't' }));
  const rejecting = createAskMe({ notifier: { notify: async () => { throw new Error('no'); } }, now: () => new Date() });
  assert.ok(rejecting.add({ kind: 'failure', runId: 'r', system: 'S', role: 'x', text: 't' }));
});

test('the Windows notifier passes text through the environment, never into the script', () => {
  const calls = [];
  const notifier = createNotifier({ execFile: (...args) => { calls.push(args); return { unref() {} }; }, platform: 'win32', env: {} });
  assert.equal(notifier.notify({ title: 'T', body: '"; calc; "' }), true);
  const [file, args, options] = calls[0];
  assert.equal(file, 'powershell.exe');
  assert.ok(!args.join(' ').includes('calc'));
  assert.equal(options.env.ASK_ME_BODY, '"; calc; "');
});

test('other platforms do not notify', () => {
  const calls = [];
  const notifier = createNotifier({ execFile: (...args) => calls.push(args), platform: 'linux' });
  assert.equal(notifier.notify({ title: 'T', body: 'B' }), false);
  assert.equal(calls.length, 0);
});

test('the Windows notifier passes only the variables PowerShell needs', () => {
  const calls = [];
  const notifier = createNotifier({ execFile: (...args) => { calls.push(args); return { unref() {} }; }, platform: 'win32', env: { PATH: 'p', SystemRoot: 'C:\Windows', API_TOKEN: 'secret', Other: 'x' } });
  notifier.notify({ title: 'T', body: 'B' });
  assert.deepEqual(calls[0][2].env, { PATH: 'p', SystemRoot: 'C:\Windows', ASK_ME_TITLE: 'T', ASK_ME_BODY: 'B' });
});

test('open asks are handed to the saver and restored with their ids', () => {
  const saved = [];
  const first = createAskMe({ notifier: { notify: () => {} }, now: () => new Date('2026-12-06T10:00:00Z'), onChange: (items) => saved.push(items) });
  first.add({ kind: 'question', runId: 'r1', system: 'Shop', role: 'qa', question: 1, text: 'Q' });
  first.add({ kind: 'failure', runId: 'r2', system: 'Shop', role: 'qa', text: 'F' });
  first.close('ask-2');
  assert.deepEqual(saved.at(-1).map((item) => item.id), ['ask-1']);
  const notified = [];
  const second = createAskMe({ notifier: { notify: (message) => notified.push(message) }, now: () => new Date(), initial: saved.at(-1) });
  assert.deepEqual(second.open().map((item) => item.id), ['ask-1']);
  assert.equal(notified.length, 0);
  assert.equal(second.add({ kind: 'question', runId: 'r1', system: 'Shop', role: 'qa', question: 1, text: 'Q' }), null);
  assert.equal(second.add({ kind: 'approval', runId: 'r3', system: 'Shop', role: 'qa', text: 'A' }).id, 'ask-2');
});
