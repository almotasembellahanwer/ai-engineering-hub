import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandFor, promptFor, stepsFor } from '../lib/runner/commands.mjs';

const cycles = [
  { name: 'Bug', roles: ['bug fixer'], plans: [{ name: 'default', agents: { 'bug fixer': 'bug-fixer' } }] },
  { name: 'Feature', roles: ['explorer', 'reviewer', 'qa'], plans: [{ name: 'default', agents: { explorer: 'Explore', reviewer: 'main session', qa: 'qa-expert' } }, { name: 'other', agents: { explorer: 'Plan', reviewer: 'Plan', qa: 'Plan' } }] },
];

test('steps follow the role order of the active plan and skip main session roles', () => {
  assert.deepEqual(stepsFor(cycles, 'Feature', { Feature: 'default' }), [{ role: 'explorer', agent: 'Explore' }, { role: 'qa', agent: 'qa-expert' }]);
  assert.deepEqual(stepsFor(cycles, 'Feature', { Feature: 'other' }).map((step) => step.role), ['explorer', 'reviewer', 'qa']);
});

test('the first plan is used when none is active, and an unknown cycle has no steps', () => {
  assert.deepEqual(stepsFor(cycles, 'Bug', {}), [{ role: 'bug fixer', agent: 'bug-fixer' }]);
  assert.deepEqual(stepsFor(cycles, 'Missing', {}), []);
});

const run = { system: 'Shop', cycle: 'Bug', subject: { bug: 42 }, repoPath: 'C:/repos/Shop', stateDir: 'C:/runs/Shop', openPRs: true };

test('the bug prompt points the agent at its instructions and the task state of the bug', () => {
  const text = promptFor(run, { role: 'bug fixer', agent: 'bug-fixer' });
  assert.match(text, /~\/\.ai-hub\/agents\/subagents\/bug-fixer\/bug-fixer\.md/);
  assert.match(text, /bug 42/);
  assert.match(text, /mode=scheduled/);
  assert.match(text, /task state `C:\/runs\/Shop\/bug-42\/`/);
  assert.doesNotMatch(text, /pr=off/);
});

test('the bug prompt turns pull requests off when the run says so', () => {
  assert.match(promptFor({ ...run, openPRs: false }, { role: 'bug fixer', agent: 'bug-fixer' }), /pr=off/);
});

test('built-in agents get a role prompt instead of an instructions file', () => {
  const text = promptFor({ ...run, cycle: 'Feature' }, { role: 'explorer', agent: 'Explore' });
  assert.match(text, /explorer role of the Feature cycle/);
  assert.doesNotMatch(text, /subagents/);
});

test('the engine command is the executable itself when it is a real program', () => {
  const found = (name) => (name === 'claude' ? 'C:\bin\claude.exe' : null);
  assert.deepEqual(commandFor('Claude', 'C:\tmp\p.md', { find: found }), { file: 'C:\bin\claude.exe', args: ['Follow the instructions in C:\tmp\p.md'] });
});

test('a command script is started through cmd', () => {
  const found = (name) => (name === 'codex' ? 'C:\npm\codex.cmd' : null);
  assert.deepEqual(commandFor('Codex', 'C:\tmp\p.md', { find: found }), { file: 'cmd.exe', args: ['/d', '/c', 'C:\npm\codex.cmd', 'Follow the instructions in C:\tmp\p.md'] });
});

test('an engine that is not installed or not known is an error', () => {
  assert.throws(() => commandFor('Claude', 'p.md', { find: () => null }), /claude was not found/);
  assert.throws(() => commandFor('Nope', 'p.md', { find: () => null }), /Unknown engine/);
});

test('extra arguments follow the prompt for both launch shapes', () => {
  const exe = () => 'C:\bin\claude.exe';
  const script = () => 'C:\npm\claude.cmd';
  assert.deepEqual(commandFor('Claude', 'p.md', { find: exe, extraArgs: ['--settings', 's.json'] }).args, ['Follow the instructions in p.md', '--settings', 's.json']);
  assert.deepEqual(commandFor('Claude', 'p.md', { find: script, extraArgs: ['--settings', 's.json'] }).args.slice(-3), ['Follow the instructions in p.md', '--settings', 's.json']);
});

test('every step prompt tells the agent how to report a conflict and where its resolution lands', () => {
  for (const [target, step] of [[run, { role: 'bug fixer', agent: 'bug-fixer' }], [{ ...run, cycle: 'Feature' }, { role: 'explorer', agent: 'Explore' }]]) {
    const text = promptFor(target, step);
    assert.match(text, /conflict: <what clashes>/);
    assert.match(text, /CONFLICT\.md/);
  }
});
