import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { attachTerminals } from '../lib/runner/terminals.mjs';

async function setup() {
  const listeners = new Set();
  const calls = { write: [], resize: [] };
  const runner = {
    has: (id) => id === 'a1',
    attach(id, listener) {
      if (id !== 'a1') return null;
      listener({ type: 'data', data: 'kept' });
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write(id, data) { calls.write.push([id, data]); return data !== 'blocked'; },
    resize(id, cols, rows) { calls.resize.push([id, cols, rows]); },
  };
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  attachTerminals({ server, runner, allowedHosts: hosts });
  return { port, calls, listeners, close: () => { server.closeAllConnections(); server.close(); } };
}

function connect(port, { id = 'a1', origin = `http://127.0.0.1:${port}`, host } = {}) {
  const headers = host ? { Host: host } : {};
  return new WebSocket(`ws://127.0.0.1:${port}/ws/agents/${id}`, { origin, headers });
}

async function outcome(socket) {
  return Promise.race([
    once(socket, 'open').then(() => 'open'),
    once(socket, 'unexpected-response').then(([, response]) => response.statusCode),
    once(socket, 'error').then(() => 'error'),
  ]);
}

test('a terminal socket replays kept output and passes live output', async (context) => {
  const { port, listeners, close } = await setup();
  context.after(close);
  const socket = connect(port);
  const messages = [];
  socket.on('message', (raw) => messages.push(JSON.parse(raw)));
  assert.equal(await outcome(socket), 'open');
  await new Promise((resolve) => setTimeout(resolve, 50));
  for (const listener of listeners) listener({ type: 'data', data: 'live' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(messages, [{ type: 'data', data: 'kept' }, { type: 'data', data: 'live' }]);
  socket.close();
});

test('input and resize reach the runner, and refused input is reported', async (context) => {
  const { port, calls, close } = await setup();
  context.after(close);
  const socket = connect(port);
  const messages = [];
  socket.on('message', (raw) => messages.push(JSON.parse(raw)));
  await outcome(socket);
  socket.send(JSON.stringify({ type: 'input', data: 'hi' }));
  socket.send(JSON.stringify({ type: 'input', data: 'blocked' }));
  socket.send(JSON.stringify({ type: 'resize', cols: 90, rows: 20 }));
  socket.send('not json');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(calls.write, [['a1', 'hi'], ['a1', 'blocked']]);
  assert.deepEqual(calls.resize, [['a1', 90, 20]]);
  assert.ok(messages.some((message) => message.type === 'refused'));
  socket.close();
});

test('a socket from another origin or host is refused', async (context) => {
  const { port, close } = await setup();
  context.after(close);
  assert.equal(await outcome(connect(port, { origin: 'http://evil.example' })), 403);
  assert.equal(await outcome(connect(port, { host: 'evil.example' })), 403);
});

test('a socket for an unknown agent or another path is refused', async (context) => {
  const { port, close } = await setup();
  context.after(close);
  assert.equal(await outcome(connect(port, { id: 'gone' })), 404);
  const other = new WebSocket(`ws://127.0.0.1:${port}/elsewhere`, { origin: `http://127.0.0.1:${port}` });
  assert.equal(await outcome(other), 404);
});
