import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { hubConfig, publicDir } from './lib/paths.mjs';
import { readState, saveSystemInHub, deleteSystemInHub, activate, savePlanInHub, deletePlanInHub } from './lib/hub.mjs';
import { pickFolder } from './lib/folder-picker.mjs';
import { startRunner } from './lib/runner/bootstrap.mjs';
import { attachTerminals } from './lib/runner/terminals.mjs';

const host = '127.0.0.1';
const port = Number(process.env.WORKFLOW_UI_PORT ?? 4317);
const allowedHosts = new Set([`${host}:${port}`, `localhost:${port}`]);
const vendorFiles = {
  '/vendor/xterm.js': ['node_modules/@xterm/xterm/lib/xterm.js', 'text/javascript; charset=utf-8'],
  '/vendor/xterm.css': ['node_modules/@xterm/xterm/css/xterm.css', 'text/css; charset=utf-8'],
  '/vendor/addon-fit.js': ['node_modules/@xterm/addon-fit/lib/addon-fit.js', 'text/javascript; charset=utf-8'],
};
const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/office.js': ['office.js', 'text/javascript; charset=utf-8'],
  '/terminal.js': ['terminal.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/agents/chains/settings.mjs': ['../../agents/chains/settings.mjs', 'text/javascript; charset=utf-8'],
};

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  if (!(request.headers['content-type'] ?? '').startsWith('application/json')) throw new Error('Expected a JSON body');
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

const runner = await startRunner(hubConfig);

const routes = {
  'GET /api/runner': () => runner.snapshot(),
  'POST /api/ask/answer': async (request) => {
    const { id, answer } = await readJson(request);
    return { resumed: await runner.answer(id, String(answer ?? '')) };
  },
  'POST /api/ask/dismiss': async (request) => {
    runner.dismiss((await readJson(request)).id);
    return { dismissed: true };
  },
  'POST /api/ask/decide': async (request) => {
    const { id, approve } = await readJson(request);
    return { decided: await runner.decide(id, approve === true) };
  },
  'POST /api/features/start': async (request) => {
    const { system, ref } = await readJson(request);
    const runId = await runner.startFeature({ system: String(system ?? ''), ref });
    if (!runId) throw new Error('That spec or work item already has a Feature run in progress');
    return { runId };
  },
  'PUT /api/limits': async (request) => runner.setLimits(await readJson(request)),
  'POST /api/agents/stop': async (request) => ({ stopped: runner.runner.stop((await readJson(request)).id) }),
  'POST /api/runs/stop': async (request) => ({ stopped: runner.runner.stopRun((await readJson(request)).runId) }),
  'GET /api/state': () => readState(hubConfig),
  'POST /api/pick-folder': async (request) => {
    await readJson(request);
    return pickFolder();
  },
  'PUT /api/systems': async (request) => saveSystemInHub(hubConfig, await readJson(request)),
  'DELETE /api/systems': async (request) => deleteSystemInHub(hubConfig, (await readJson(request)).name),
  'PUT /api/plans': async (request) => savePlanInHub(hubConfig, await readJson(request)),
  'DELETE /api/plans': async (request) => deletePlanInHub(hubConfig, await readJson(request)),
  'PUT /api/active': async (request) => activate(hubConfig, await readJson(request)),
};

async function serveStatic(response, pathname) {
  const vendor = vendorFiles[pathname];
  const [file, contentType] = vendor ?? staticFiles[pathname];
  response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  response.end(await readFile(vendor ? path.join(hubConfig.hubDir, file) : path.join(publicDir, file)));
}

async function handle(request, response) {
  if (!allowedHosts.has(request.headers.host)) return sendJson(response, 403, { error: 'Forbidden host' });
  const { pathname } = new URL(request.url, `http://${request.headers.host}`);
  if (request.method === 'GET' && (staticFiles[pathname] || vendorFiles[pathname])) return serveStatic(response, pathname);
  const route = routes[`${request.method} ${pathname}`];
  if (!route) return sendJson(response, 404, { error: 'Not found' });
  try {
    sendJson(response, 200, await route(request));
  } catch (error) {
    sendJson(response, 400, { error: error.message });
  }
}

function handleSafely(request, response) {
  handle(request, response).catch((error) => {
    if (response.headersSent) response.destroy(error);
    else sendJson(response, 500, { error: error.message });
  });
}

const server = http.createServer(handleSafely);
attachTerminals({ server, runner: runner.runner, allowedHosts });
server.listen(port, host, () => {
  const url = `http://${host}:${port}/`;
  console.log(`Workflow UI: ${url}`);
  if (!process.argv.includes('--no-open')) execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true });
});
