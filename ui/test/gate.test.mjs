import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGate } from '../../agents/chains/gate.mjs';

const sundayMorning = new Date('2026-11-29T09:00:00Z');
const office = (changes = {}) => ({ enabled: true, days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 24, timezone: 'UTC', ...changes });
const system = (name, changes = {}) => ({ name, enabled: true, days: [0], from: 7, to: 19, timezone: 'UTC', pick: [], tracker: { org: 'org', project: name, repo: `${name}-repo` }, ...changes });
const settingsOf = (...systems) => ({ runner: 'cloud', openPRs: true, office: office(), systems });

async function runsWith(settings, files = {}) {
  const runs = await mkdtemp(path.join(os.tmpdir(), 'gate-'));
  if (settings !== undefined) await writeFile(path.join(runs, 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(runs, name)), { recursive: true });
    await writeFile(path.join(runs, name), text);
  }
  return runs;
}

function tracker(bugsByProject) {
  const calls = [];
  const collect = async (query) => {
    calls.push(query);
    const entry = bugsByProject[query.project] ?? [];
    if (entry instanceof Error) throw entry;
    return entry.filter((id) => !query.pick.length || query.pick.includes(id)).map((id) => ({ id }));
  };
  return { collect, calls };
}

async function gate(settings, bugsByProject, { now = sundayMorning, files } = {}) {
  const runs = await runsWith(settings, files);
  const { collect, calls } = tracker(bugsByProject);
  const result = await runGate(runs, { now, collect });
  const queued = result.fire ? JSON.parse(await readFile(path.join(runs, 'queue.json'), 'utf8')) : null;
  return { ...result, runs, calls, queued, ids: queued?.bugs.map((bug) => [bug.repo, bug.id]) ?? [], text: [...result.log, ...result.failures, result.reason].join('\n') };
}

test('G1 and C2: office and system open queue its bugs in the shape the cloud task reads', async () => {
  const { queued, calls, runs } = await gate({ ...settingsOf(system('Store')), openPRs: false }, { Store: [1] });
  assert.deepEqual(queued, { at: sundayMorning.toISOString(), openPRs: false, bugs: [{ repo: 'Store', id: 1, action: 'start', reason: 'new' }] });
  assert.deepEqual(calls, [{ org: 'org', project: 'Store', repo: 'Store-repo', state: path.join(runs, 'Store'), pick: [] }]);
});

test('G2: an office that is off or closed queues nothing and says so', async () => {
  for (const [changes, reason] of [[{ enabled: false }, /office hours are off/], [{ from: 12, to: 14 }, /outside office hours/]]) {
    const result = await gate({ ...settingsOf(system('Store')), office: office(changes) }, { Store: [1] });
    assert.equal(result.fire, false);
    assert.match(result.reason, reason);
    assert.deepEqual(result.calls, []);
  }
});

test('G3: a system that is off or closed is skipped while the others run', async () => {
  const result = await gate(settingsOf(system('A', { enabled: false }), system('B', { from: 12, to: 14 }), system('C')), { A: [1], B: [2], C: [3] });
  assert.deepEqual(result.ids, [['C', 3]]);
  assert.match(result.text, /A: schedule is off/);
  assert.match(result.text, /B: outside its hours/);
});

test('G4: with the local runner nothing is queued and the reason names the Runner', async () => {
  const result = await gate({ ...settingsOf(system('Store')), runner: 'local' }, { Store: [1] });
  assert.equal(result.fire, false);
  assert.match(result.reason, /Runner is local/);
  assert.deepEqual(result.calls, []);
});

test('G5: several open systems share one queue with 3 places each', async () => {
  const result = await gate(settingsOf(system('A'), system('B')), { A: [1, 2, 3, 4], B: [5, 6, 7, 8] });
  assert.deepEqual(result.ids, [['A', 1], ['A', 2], ['A', 3], ['B', 5], ['B', 6], ['B', 7]]);
});

test('G6: a bug two systems share is queued once, for the first, without using the second system places', async () => {
  const shared = (name) => system(name, { tracker: { org: 'org', project: 'Shared', repo: name } });
  const runs = await runsWith(settingsOf(shared('A'), shared('B')));
  const collect = async ({ repo }) => (repo === 'A' ? [{ id: 1 }] : [1, 2, 3, 4].map((id) => ({ id })));
  const { payload } = await runGate(runs, { now: sundayMorning, collect });
  assert.deepEqual(payload.bugs.map((bug) => [bug.repo, bug.id]), [['A', 1], ['B', 2], ['B', 3], ['B', 4]]);
});

test('G7 and G8: picks apply to their own system, and a pick the tracker does not return is logged', async () => {
  const result = await gate(settingsOf(system('A', { pick: [2, 99] }), system('B')), { A: [1, 2], B: [5] });
  assert.deepEqual(result.ids, [['A', 2], ['B', 5]]);
  assert.deepEqual(result.calls.map((call) => call.pick), [[2, 99], []]);
  assert.match(result.text, /A: picked bug 99 skipped: missing or not in project A/);
});

test('G9: no open system or no bugs means no queue and a logged reason', async () => {
  const closed = await gate(settingsOf(system('A', { enabled: false })), { A: [1] });
  assert.deepEqual([closed.fire, closed.reason], [false, 'no system is open']);
  const empty = await gate(settingsOf(system('A')), { A: [] });
  assert.deepEqual([empty.fire, empty.reason], [false, 'no bugs to work on']);
  await assert.rejects(readFile(path.join(empty.runs, 'queue.json')), { code: 'ENOENT' });
});

test('G10: one failing tracker leaves the others queued and is reported by name', async () => {
  const result = await gate(settingsOf(system('A'), system('B')), { A: new Error('HTTP 500'), B: [5] });
  assert.equal(result.fire, true);
  assert.deepEqual(result.ids, [['B', 5]]);
  assert.deepEqual(result.failures, ['A: tracker query failed: HTTP 500']);
});

test('G11: when every query fails nothing is queued and each is reported', async () => {
  const result = await gate(settingsOf(system('A'), system('B')), { A: new Error('x'), B: new Error('y') });
  assert.equal(result.fire, false);
  assert.equal(result.failures.length, 2);
});

test('G13: office and system hours are each read in their own timezone', async () => {
  const cairo = office({ from: 11, to: 12, timezone: 'Africa/Cairo' });
  const open = await gate({ ...settingsOf(system('A', { from: 9, to: 10 })), office: cairo }, { A: [1] });
  assert.deepEqual(open.ids, [['A', 1]]);
  const closed = await gate({ ...settingsOf(system('A', { from: 9, to: 10, timezone: 'Asia/Tokyo' })), office: cairo }, { A: [1] });
  assert.equal(closed.fire, false);
});

test('G15: with no settings file nothing runs', async () => {
  const result = await gate(undefined, { Retail: [1] });
  assert.equal(result.fire, false);
  assert.deepEqual([result.calls, result.failures], [[], []]);
});

test('G16: invalid JSON or a bad office or runner value fails the job', async () => {
  const good = settingsOf(system('A'));
  for (const settings of ['{', { ...good, runner: 'moon' }, { ...good, office: office({ from: 30 }) }, { ...good, office: office({ enabled: 'yes' }) }, { ...good, openPRs: 'no' }]) {
    const runs = await runsWith(settings);
    await assert.rejects(runGate(runs, { now: sundayMorning, collect: tracker({ A: [1] }).collect }));
    await assert.rejects(readFile(path.join(runs, 'queue.json')), { code: 'ENOENT' });
  }
});

test('G17: a bad open system is skipped and reported, and bad values in an off system are ignored', async () => {
  const result = await gate(settingsOf(
    system('A', { from: 20, to: 2 }),
    system('B', { tracker: undefined }),
    system('C', { pick: ['x'] }),
    system('D', { enabled: false, timezone: 'Nowhere' }),
    system('E'),
  ), { E: [5] });
  assert.deepEqual(result.ids, [['E', 5]]);
  assert.deepEqual(result.failures.map((failure) => failure.split(':')[0]), ['A', 'B', 'C']);
});

test('G19: an old file keeps its run times and picks for Store', async () => {
  const old = { enabled: true, openPRs: true, days: [0], from: 9, to: 10, timezone: 'UTC' };
  const open = await gate(old, { Retail: [1] });
  assert.deepEqual(open.ids, [['Store', 1]]);
  assert.equal(open.calls[0].project, 'Retail');
  assert.equal((await gate(old, { Retail: [1] }, { now: new Date('2026-11-29T10:00:00Z') })).fire, false);
  assert.equal((await gate({ ...old, enabled: false }, { Retail: [1] })).fire, false);
});

test('bug run state is read from the system folder', async () => {
  const files = { 'Store/bug-1/STATUS.md': '2026-11-29 08:00 ship-pr done: https://example.test/pr/1\n' };
  const runs = await runsWith(settingsOf(system('Store')), files);
  let state;
  await runGate(runs, { now: sundayMorning, collect: async (query) => { state = query.state; return []; } });
  assert.equal(state, path.join(runs, 'Store'));
});

test('the command writes fire for the workflow and fails when settings are bad', async () => {
  const script = fileURLToPath(new URL('../../agents/chains/gate.mjs', import.meta.url));
  const runs = await runsWith({ ...settingsOf(system('A')), runner: 'local' });
  const output = path.join(runs, 'github-output');
  const stdout = execFileSync(process.execPath, [script, runs], { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output } });
  assert.match(stdout, /Runner is local/);
  assert.equal(await readFile(output, 'utf8'), 'fire=false\n');
  const broken = await runsWith('{');
  assert.throws(() => execFileSync(process.execPath, [script, broken], { stdio: 'pipe' }));
});

test('G17: bad values in an old schedule that is off are ignored', async () => {
  const result = await gate({ enabled: false, days: 5, pick: 'x' }, {});
  assert.deepEqual([result.fire, result.failures], [false, []]);
});

test('G4b: the local gate runs only for the local runner and skips the cloud one', async () => {
  const local = await runsWith({ ...settingsOf(system('Store')), runner: 'local' });
  const { collect } = tracker({ Store: [1] });
  const fired = await runGate(local, { now: sundayMorning, collect, runner: 'local' });
  assert.equal(fired.fire, true);
  assert.deepEqual(fired.payload.bugs.map((bug) => bug.id), [1]);
  const cloud = await runsWith(settingsOf(system('Store')));
  const skipped = await runGate(cloud, { now: sundayMorning, collect, runner: 'local' });
  assert.equal(skipped.fire, false);
  assert.match(skipped.reason, /Runner is cloud: nothing runs locally/);
});
