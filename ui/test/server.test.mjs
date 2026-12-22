import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

async function freePort() {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

test('the server serves the office script the page imports', { timeout: 10000 }, async (context) => {
  const port = await freePort();
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url)), '--no-open'], { env: { ...process.env, WORKFLOW_UI_PORT: String(port), WORKFLOW_UI_RUNNER_DIR: await mkdtemp(path.join(os.tmpdir(), 'server-runner-')) } });
  context.after(() => server.kill());
  await once(server.stdout, 'data');
  const response = await fetch(`http://127.0.0.1:${port}/office.js`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/javascript/);
  assert.equal(await response.text(), await readFile(new URL('../public/office.js', import.meta.url), 'utf8'));
});

test('the server serves the settings module the office script imports', { timeout: 10000 }, async (context) => {
  const port = await freePort();
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url)), '--no-open'], { env: { ...process.env, WORKFLOW_UI_PORT: String(port), WORKFLOW_UI_RUNNER_DIR: await mkdtemp(path.join(os.tmpdir(), 'server-runner-')) } });
  context.after(() => server.kill());
  await once(server.stdout, 'data');
  const script = await readFile(new URL('../public/office.js', import.meta.url), 'utf8');
  const [, specifier] = script.match(/from '([^']*settings\.mjs)'/);
  const response = await fetch(new URL(specifier, `http://127.0.0.1:${port}/office.js`));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/javascript/);
});

test('the server no longer serves a hero picture', { timeout: 10000 }, async (context) => {
  const port = await freePort();
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url)), '--no-open'], { env: { ...process.env, WORKFLOW_UI_PORT: String(port), WORKFLOW_UI_RUNNER_DIR: await mkdtemp(path.join(os.tmpdir(), 'server-runner-')) } });
  context.after(() => server.kill());
  await once(server.stdout, 'data');
  assert.equal((await fetch(`http://127.0.0.1:${port}/hero`)).status, 404);
});

async function startServer(context) {
  const port = await freePort();
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url)), '--no-open'], { env: { ...process.env, WORKFLOW_UI_PORT: String(port), WORKFLOW_UI_RUNNER_DIR: await mkdtemp(path.join(os.tmpdir(), 'server-runner-')) } });
  context.after(() => server.kill());
  await once(server.stdout, 'data');
  return `http://127.0.0.1:${port}`;
}

test('the server reports the runner snapshot', { timeout: 15000 }, async (context) => {
  const base = await startServer(context);
  const snapshot = await (await fetch(`${base}/api/runner`)).json();
  assert.deepEqual(snapshot.limits, { office: 4, system: 2 });
  assert.deepEqual([snapshot.runs, snapshot.queue, snapshot.agents], [[], [], []]);
});

test('the server serves the xterm files from node_modules', { timeout: 15000 }, async (context) => {
  const base = await startServer(context);
  for (const [route, type] of [['/vendor/xterm.js', /javascript/], ['/vendor/xterm.css', /css/], ['/vendor/addon-fit.js', /javascript/]]) {
    const response = await fetch(`${base}${route}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), type);
  }
  assert.equal((await fetch(`${base}/vendor/package.json`)).status, 404);
});

test('limits are validated before they are saved and the stop routes answer for unknown ids', { timeout: 15000 }, async (context) => {
  const base = await startServer(context);
  const put = (url, method, body) => fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await put('/api/limits', 'PUT', { office: 0, system: 1 })).status, 400);
  assert.deepEqual(await (await put('/api/agents/stop', 'POST', { id: 'nope' })).json(), { stopped: false });
  assert.deepEqual(await (await put('/api/runs/stop', 'POST', { runId: 'nope' })).json(), { stopped: false });
});

test('a terminal socket from a foreign origin is refused', { timeout: 15000 }, async (context) => {
  const base = await startServer(context);
  const { WebSocket } = await import('ws');
  const socket = new WebSocket(`${base.replace('http', 'ws')}/ws/agents/x`, { origin: 'http://evil.example' });
  const [, response] = await once(socket, 'unexpected-response');
  assert.equal(response.statusCode, 403);
});

test('the snapshot lists open Ask me items and answering an unknown one is refused', { timeout: 15000 }, async (context) => {
  const base = await startServer(context);
  assert.deepEqual((await (await fetch(`${base}/api/runner`)).json()).asks, []);
  const response = await fetch(`${base}/api/ask/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'ask-9', answer: 'yes' }) });
  assert.equal(response.status, 400);
});

test('starting a Feature run needs a ref and a known system, and deciding an unknown approval is refused', { timeout: 15000 }, async (context) => {
  const base = await startServer(context);
  const post = (route, body) => fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post('/api/features/start', { system: 'Nowhere', ref: '1' })).status, 400);
  assert.equal((await post('/api/features/start', { system: 'Nowhere', ref: '' })).status, 400);
  assert.equal((await post('/api/ask/decide', { id: 'ask-9', approve: true })).status, 400);
});
