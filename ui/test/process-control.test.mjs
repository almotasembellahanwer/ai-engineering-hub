import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdentifyPid, createKillPid } from '../lib/runner/process-control.mjs';

test('on Windows the whole process tree is killed with taskkill', () => {
  const calls = [];
  const killPid = createKillPid({ execFile: (...args) => { calls.push(args); return { unref() {} }; }, platform: 'win32', kill: () => assert.fail('no direct kill') });
  killPid(4321);
  assert.equal(calls[0][0], 'taskkill');
  assert.deepEqual(calls[0][1], ['/PID', '4321', '/T', '/F']);
});

test('elsewhere the pid is signalled and a dead pid is ignored', () => {
  const killed = [];
  createKillPid({ execFile: () => assert.fail('no taskkill'), platform: 'linux', kill: (pid) => killed.push(pid) })(77);
  assert.deepEqual(killed, [77]);
  assert.doesNotThrow(() => createKillPid({ platform: 'linux', kill: () => { throw new Error('ESRCH'); } })(78));
});

test('the identity of a pid is its start time and command line, empty when it cannot be read', async () => {
  const identify = createIdentifyPid({ execFile: (file, args, options, callback) => callback(null, '2026-12-06T10:00:00Z|node agent.js\r\n'), platform: 'win32' });
  assert.equal(await identify(5), '2026-12-06T10:00:00Z|node agent.js');
  const failing = createIdentifyPid({ execFile: (file, args, options, callback) => callback(new Error('x'), ''), platform: 'win32' });
  assert.equal(await failing(5), null);
  const empty = createIdentifyPid({ execFile: (file, args, options, callback) => callback(null, '  \n'), platform: 'win32' });
  assert.equal(await empty(5), null);
});
