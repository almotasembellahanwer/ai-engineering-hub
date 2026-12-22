import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRunner } from './runner.mjs';
import { createLocalGate } from './local-gate.mjs';
import { commandFor, findExecutable as defaultFindExecutable, promptFor, stepsFor } from './commands.mjs';
import { readLimits, saveLimits } from './limits.mjs';
import { createAskMe, parseQuestion, writeAnswer } from './ask-me.mjs';
import { parseVerdict } from './orchestrator.mjs';
import { silentNotifier } from './notifier.mjs';
import { agentEnv, contextFromFile, readCodexWarning, slashed, taskFolder } from './compaction.mjs';
import { readTags } from '../../../agents/chains/collect-tagged.mjs';
import { readOptional } from '../hub.mjs';
import { readJson, writeJson } from '../json-file.mjs';

const engine = 'Claude';
const idleMs = 20000;
const tickMs = 10 * 60000;
const statuslineScript = slashed(fileURLToPath(new URL('./context-statusline.mjs', import.meta.url)));

async function readJsonArray(file) {
  const items = await readJson(file, []);
  return Array.isArray(items) ? items.filter((item) => item?.open && typeof item.id === 'string') : [];
}

function createStore(file) {
  return {
    async load() {
      const runs = await readJson(file, []);
      return Array.isArray(runs) ? runs : [];
    },
    save: (runs) => writeJson(file, runs),
  };
}

export async function createRunnerService({ dir, readHubState, spawnPty, findExecutable = defaultFindExecutable, readSettings, collect, collectTagged = null, runGate, killPid, identifyPid, timers, now, notifier = silentNotifier, codexConfigPath = path.join(os.homedir(), '.codex', 'config.toml') }) {
  const runsDir = path.join(dir, 'runs');
  const promptsDir = path.join(dir, 'prompts');
  const contextsDir = path.join(dir, 'contexts');
  const limitsFile = path.join(dir, 'limits.local.json');
  await Promise.all([runsDir, promptsDir, contextsDir].map((folder) => mkdir(folder, { recursive: true })));

  const taskDir = (run) => path.join(run.stateDir, taskFolder(run));
  const stepSlug = (run, step) => `${run.id}-${step.role.replace(/\W+/g, '-')}`;

  const readStatus = async (run) => {
    if (run.cycle === 'Orchestrator') return readOptional(run.subject.verdictFile);
    return run.cycle === 'Bug' || run.cycle === 'Feature' ? readOptional(path.join(taskDir(run), 'STATUS.md')) : '';
  };

  const asksFile = path.join(dir, 'asks.local.json');
  let askSaving = Promise.resolve();
  const initialAsks = await readJsonArray(asksFile);
  const askMe = createAskMe({
    notifier,
    now,
    initial: initialAsks,
    onChange: (open) => {
      askSaving = askSaving.then(() => writeJson(asksFile, open)).catch(() => {});
    },
  });
  const asking = new Set();
  const questionsFile = (run) => path.join(taskDir(run), 'QUESTIONS.md');
  const findRun = (runId) => runner.findRun(runId);

  async function describeAsk(ask) {
    if (ask.kind === 'failure') return { ...ask, text: `${ask.role} failed twice`, evidence: '', recommended: 'retry' };
    if (ask.kind === 'conflict') return { ...ask, text: ask.conflict, evidence: '', recommended: '' };
    const run = findRun(ask.runId);
    const parsed = run ? parseQuestion(await readOptional(questionsFile(run)), ask.question) : null;
    return { ...ask, text: parsed?.question || `waiting: Q-${ask.question}`, evidence: parsed?.evidence ?? '', recommended: parsed?.recommended ?? '' };
  }

  const escalations = new Map();
  const retried = new Set();
  const resolved = new Set();
  const conflictFile = (run) => path.join(taskDir(run), 'CONFLICT.md');

  async function writeResolution(run, item, text) {
    await writeFile(conflictFile(run), `Conflict: ${item.text}\nResolution: ${text.trim()}\n`, 'utf8');
    resolved.add(run.id);
  }
  let orchestrations = 0;

  const track = (promise) => {
    const work = promise.catch(() => {}).finally(() => asking.delete(work));
    asking.add(work);
  };

  async function route(item) {
    if (item.kind === 'approval' || item.cycle === 'Orchestrator') return askMe.add(item);
    const run = findRun(item.runId);
    if (!run || (item.kind === 'conflict' && resolved.has(run.id))) return askMe.add(item);
    orchestrations += 1;
    const verdictFile = slashed(path.join(runsDir, run.system, 'orchestrator', `${run.id}-${orchestrations}.verdict`));
    await mkdir(path.dirname(verdictFile), { recursive: true });
    const orchestratorRunId = await runner.enqueue({
      system: run.system,
      cycle: 'Orchestrator',
      subject: { bug: item.bug, folder: run.cycle === 'Feature' ? taskFolder(run) : undefined, about: item.runId, label: `${item.kind} from ${item.role}${item.bug ? ` on bug ${item.bug}` : run.cycle === 'Feature' ? ` on ${run.subject.label}` : ''}`, verdictFile, ask: { kind: item.kind, question: item.question, role: item.role, output: item.output, conflict: item.text } },
      repoPath: run.repoPath,
      stateDir: run.stateDir,
      openPRs: run.openPRs,
      steps: [{ role: 'orchestrator', agent: 'orchestrator' }],
    });
    if (!orchestratorRunId) return askMe.add(item);
    escalations.set(orchestratorRunId, item);
    return null;
  }

  function onAsk(ask) {
    track(describeAsk(ask).then(route));
  }

  async function settleVerdict(item, verdict, orchestrated) {
    const target = findRun(item.runId);
    if (!target) return false;
    if (orchestrated && verdict.kind === 'answered' && item.kind === 'question') {
      const file = questionsFile(target);
      await writeFile(file, writeAnswer(await readOptional(file), item.question, verdict.note), 'utf8');
      return runner.resume(item.runId);
    }
    if (orchestrated && verdict.kind === 'answered' && item.kind === 'conflict') {
      await writeResolution(target, item, verdict.note);
      return runner.resume(item.runId);
    }
    if (orchestrated && verdict.kind === 'retry' && (item.kind === 'failure' || item.kind === 'conflict') && !retried.has(item.runId)) {
      retried.add(item.runId);
      return runner.resume(item.runId, { reset: true });
    }
    return false;
  }

  function onOrchestrated(orchestratorRun) {
    const item = escalations.get(orchestratorRun.id);
    if (!item) return;
    escalations.delete(orchestratorRun.id);
    track((async () => {
      const verdict = parseVerdict(await readOptional(orchestratorRun.subject.verdictFile));
      const settled = await settleVerdict(item, verdict, orchestratorRun.state === 'done').catch(() => false);
      if (!settled) askMe.add({ ...item, orchestrator: verdict.kind === 'ask-me' ? verdict.note : '' });
    })());
  }

  const contextFile = (run, step) => slashed(path.join(contextsDir, `${stepSlug(run, step)}.json`));

  const readContext = (run, step) => contextFromFile(contextFile(run, step));

  const runner = createRunner({
    onAsk,
    onOrchestrated,
    spawnPty,
    readStatus,
    store: createStore(path.join(dir, 'runs.local.json')),
    killPid,
    identifyPid,
    timers,
    now,
    idleMs,
    readContext,
    limits: await readLimits(limitsFile),
    async buildCommand(run, step) {
      const promptPath = path.join(promptsDir, `${stepSlug(run, step)}.md`);
      const settingsPath = path.join(contextsDir, `${stepSlug(run, step)}.settings.json`);
      const statusLine = { type: 'command', command: `node "${statuslineScript}" "${contextFile(run, step)}"` };
      await Promise.all([
        writeFile(promptPath, `${promptFor(run, step)}\n`, 'utf8'),
        writeJson(settingsPath, { statusLine }),
      ]);
      const { file, args } = commandFor(engine, promptPath, { find: findExecutable, extraArgs: ['--settings', settingsPath] });
      return { file, args, cwd: run.repoPath, env: agentEnv(engine, process.env) };
    },
  });
  await runner.recover();
  const codexWarning = await readCodexWarning(codexConfigPath);
  if (codexWarning) runner.addWarning(codexWarning);

  async function enqueueBugs({ openPRs, bugs }) {
    const hub = await readHubState();
    const activePlans = Object.fromEntries(hub.cycles.map((cycle) => [cycle.name, cycle.active]));
    const steps = stepsFor(hub.cycles, 'Bug', activePlans);
    for (const bug of bugs) {
      const system = hub.systems.find((entry) => entry.name === bug.repo);
      const repo = hub.repos.find((entry) => entry.name === system?.mainRepo);
      if (!repo || !steps.length) continue;
      await runner.enqueue({ system: system.name, cycle: 'Bug', subject: { bug: bug.id }, repoPath: repo.path, stateDir: path.join(runsDir, system.name), openPRs, steps });
    }
  }

  const tagsFile = path.join(dir, 'tags.local.json');
  const seenFile = path.join(dir, 'features-seen.local.json');
  const seen = new Set(await readJson(seenFile, []));
  let seenSaving = Promise.resolve();
  const seenKey = (system, ref) => `${system}:${ref}`;
  const markSeen = (system, ref) => {
    seen.add(seenKey(system, ref));
    seenSaving = seenSaving.then(() => writeJson(seenFile, [...seen])).catch(() => {});
  };

  async function startFeature({ system: systemName, ref, title = null }) {
    const clean = String(ref ?? '').trim();
    if (!clean) throw new Error('Enter a spec path or an issue or work item number');
    const hub = await readHubState();
    const activePlans = Object.fromEntries(hub.cycles.map((cycle) => [cycle.name, cycle.active]));
    const steps = stepsFor(hub.cycles, 'Feature', activePlans);
    const system = hub.systems.find((entry) => entry.name === systemName);
    const repo = hub.repos.find((entry) => entry.name === system?.mainRepo);
    if (!repo) throw new Error(`${systemName} has no main repo in the registry`);
    if (!steps.length) throw new Error('The Feature cycle has no agent roles to run');
    const label = `${/^d+$/.test(clean) ? 'work item' : 'spec'} ${clean}${title ? `: ${title}` : ''}`;
    const runId = await runner.enqueue({ system: system.name, cycle: 'Feature', subject: { kind: 'feature', ref: clean, label }, repoPath: repo.path, stateDir: path.join(runsDir, system.name), openPRs: true, steps, awaitApproval: true });
    markSeen(system.name, clean);
    if (!runId) return null;
    askMe.add({ kind: 'approval', gate: true, runId, system: system.name, cycle: 'Feature', role: 'approval', bug: null, text: `Start the Feature run for ${label}?` });
    return runId;
  }

  async function enqueueFeatures(items) {
    let queued = 0;
    for (const { system, ref, title } of items) {
      if (seen.has(seenKey(system, ref))) continue;
      try {
        if (await startFeature({ system, ref, title })) queued += 1;
      } catch {
        continue;
      }
    }
    return queued;
  }

  const gate = createLocalGate({ runsDir, tickMs, now, readSettings, runGate, collect, enqueueBugs, collectTagged, readTags: () => readTags(tagsFile), enqueueFeatures });

  return {
    runner,
    gate,
    askMe,
    async settled() {
      await runner.settled();
      while (asking.size) await Promise.allSettled([...asking]);
      await askSaving;
      await seenSaving;
    },
    async answer(id, text) {
      const item = askMe.get(id);
      if (!item?.open) throw new Error('That question is not open');
      if (item.gate) throw new Error('Approve or reject this run instead');
      const run = findRun(item.runId);
      if (!run) throw new Error('That run is gone');
      if (item.kind === 'conflict') await writeResolution(run, item, text);
      else if (item.kind !== 'failure') {
        const file = questionsFile(run);
        await writeFile(file, writeAnswer(await readOptional(file), item.question, text), 'utf8');
      }
      const resumed = await runner.resume(item.runId, { reset: item.kind === 'failure' });
      if (!resumed) throw new Error('The run could not be resumed, so the question stays open');
      askMe.close(id);
      return true;
    },
    dismiss: (id) => askMe.close(id),
    startFeature,
    enqueueFeatures,
    async decide(id, approve) {
      const item = askMe.get(id);
      if (!item?.open || !item.gate) throw new Error('That approval is not open');
      const done = approve ? await runner.approve(item.runId) : runner.reject(item.runId);
      askMe.close(id);
      if (!done) throw new Error('That run is no longer waiting for approval');
      return true;
    },
    enqueueBugs,
    readStatus,
    readContext,
    tickMs,
    snapshot: () => ({ ...runner.snapshot(), gate: gate.last(), asks: askMe.open() }),
    async setLimits(wanted) {
      const saved = await saveLimits(limitsFile, wanted);
      await runner.setLimits(saved);
      return saved;
    },
  };
}
