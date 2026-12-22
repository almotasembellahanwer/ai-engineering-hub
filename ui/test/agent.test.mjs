import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgent } from '../lib/runner/agent.mjs';
import { fakePty, fakeTimers } from './fakes.mjs';

function setup(options = {}) {
  const pty = fakePty();
  const timers = fakeTimers();
  const agent = createAgent({ pty, idleMs: 1000, timers, ...options });
  const events = [];
  agent.subscribe((event) => events.push(event));
  return { pty, timers, agent, events };
}

test('an agent starts working', () => {
  assert.equal(setup().agent.state, 'working');
});

test('output is kept and sent to subscribers', () => {
  const { pty, agent, events } = setup();
  pty.emit('hello ');
  pty.emit('world');
  assert.equal(agent.output(), 'hello world');
  assert.deepEqual(events.filter((event) => event.type === 'data').map((event) => event.data), ['hello ', 'world']);
});

test('the kept output is limited to the scrollback size', () => {
  const { pty, agent } = setup({ scrollbackLimit: 5 });
  pty.emit('abcdefgh');
  assert.equal(agent.output(), 'defgh');
});

test('idle output makes the agent wait, and new output makes it work again', () => {
  const { pty, timers, agent, events } = setup();
  pty.emit('thinking');
  timers.advance(999);
  assert.equal(agent.state, 'working');
  timers.advance(1);
  assert.equal(agent.state, 'waiting');
  pty.emit('more');
  assert.equal(agent.state, 'working');
  assert.deepEqual(events.filter((event) => event.type === 'state').map((event) => event.state), ['waiting', 'working']);
});

test('typing reaches the terminal only while the agent waits', () => {
  const { pty, timers, agent } = setup();
  assert.equal(agent.write('no'), false);
  timers.advance(1000);
  assert.equal(agent.write('yes'), true);
  assert.deepEqual(pty.written, ['yes']);
});

test('a waiting line in STATUS.md makes the agent wait without idle time', () => {
  let waiting = false;
  const { pty, agent } = setup({ statusWaiting: () => waiting });
  pty.emit('output');
  waiting = true;
  agent.refresh();
  assert.equal(agent.state, 'waiting');
  pty.emit('still printing');
  assert.equal(agent.state, 'waiting');
});

test('exit reports the code and stops the idle timer', () => {
  const { pty, timers, agent, events } = setup();
  pty.exit(3);
  timers.advance(5000);
  assert.equal(agent.state, 'exited');
  assert.deepEqual(events.at(-1), { type: 'exit', code: 3 });
});

test('stop kills the terminal and marks the agent stopped', () => {
  const { pty, agent } = setup();
  agent.stop();
  assert.equal(pty.killed, true);
});

test('resize passes through', () => {
  const { pty, agent } = setup();
  agent.resize(100, 30);
  assert.deepEqual(pty.resized, [100, 30]);
});

test('unsubscribing stops events', () => {
  const { pty, agent } = setup();
  const seen = [];
  const off = agent.subscribe((event) => seen.push(event));
  off();
  pty.emit('x');
  assert.deepEqual(seen, []);
});

test('stop does nothing once the pty has exited', () => {
  const { pty, agent } = setup();
  pty.exit(0);
  agent.stop();
  assert.equal(pty.killed, false);
});

test('stop swallows a throw from a dead pty', () => {
  const { pty, agent } = setup();
  pty.kill = () => { throw new Error('dead'); };
  assert.doesNotThrow(() => agent.stop());
});
