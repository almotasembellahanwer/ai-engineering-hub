import { lastStatus } from '../../../agents/chains/select-bugs.mjs';
import { createAgent } from './agent.mjs';
import { pickNext } from './limits.mjs';
import { compactAtPercent, compactInput, continueInput, handoffInput, workspaceFor } from './compaction.mjs';

const maxAttempts = 2;
const shownRuns = 30;
const keptRuns = 60;
const failureTail = 2000;
const terminalSize = { cols: 100, rows: 30 };

const isFinal = (last) => {
  if (!last) return false;
  const { skill, status } = last;
  return status.startsWith('failed') || status.startsWith('skipped') || status === 'done: no PR' || (skill === 'ship-pr' && status.startsWith('done'));
};

export const finalStatus = (statusText) => isFinal(lastStatus(statusText));

const lastLine = (text) => (text ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).at(-1) ?? '';
const isWaitingStatus = (last) => /^waiting: Q-\d+/.test(last?.status ?? '');
const waitingNumber = (last) => Number(last?.status.match(/^waiting: Q-(\d+)/)?.[1]);
const isConflictStatus = (last) => /^conflict:\s*\S/.test(last?.status ?? '');
const conflictText = (last) => last.status.replace(/^conflict:\s*/, '');
const isOrchestrator = (run) => run.cycle === 'Orchestrator';
const verdictComplete = (text) => Boolean(text.trim()) && /\n$/.test(text);
const isFailedStatus = (last) => (last?.status ?? '').startsWith('failed');
const isActive = (run) => run.state === 'queued' || run.state === 'running';
const isOpen = (run) => isActive(run) || run.state === 'approval';
const isFeature = (run) => run.cycle === 'Feature';
const featureStepEnded = (last) => ['done', 'failed', 'skipped'].some((word) => (last?.status ?? '').startsWith(word));

const askKey = (subject) => `${subject.ask?.kind ?? ''}:${subject.ask?.question ?? ''}`;
const sameSubject = (left, right) => (left.kind === 'feature' && right.kind === 'feature' && left.ref === right.ref) || (left.bug != null || left.about != null) && left.bug === right.bug && left.about === right.about && askKey(left) === askKey(right);

export function createRunner({ spawnPty, buildCommand, readStatus, store, killPid, identifyPid = async () => null, timers, now, idleMs, limits: initialLimits, readContext = null, onAsk = () => {}, onOrchestrated = () => {} }) {
  const warnings = [];
  let limits = initialLimits;
  let runs = [];
  let queue = [];
  let counter = 0;
  const live = new Map();
  const pending = new Set();
  let writing = null;
  let dirty = false;

  const track = (promise) => {
    pending.add(promise);
    promise.finally(() => pending.delete(promise));
    return promise;
  };

  const settled = async () => {
    while (pending.size) await Promise.allSettled([...pending]);
    while (writing) await writing;
  };

  async function flush() {
    while (dirty) {
      dirty = false;
      await store.save(runs.slice(-keptRuns)).catch(() => {});
    }
    writing = null;
  }

  const save = () => {
    dirty = true;
    writing ??= flush();
  };

  const safeStatus = async (run) => {
    try {
      return await readStatus(run);
    } catch {
      return '';
    }
  };

  const findRun = (id) => runs.find((run) => run.id === id);
  const liveEntryFor = (run) => [...live.values()].find((candidate) => candidate.run === run);
  const enqueueStep = (run, stepIndex) => queue.push({ system: run.system, runId: run.id, stepIndex });

  function pump() {
    for (;;) {
      const job = queue.find((entry) => isOrchestrator(findRun(entry.runId))) ?? pickNext(queue, [...live.values()].filter(({ run }) => !isOrchestrator(run)).map(({ run }) => ({ system: run.system })), limits);
      if (!job) return;
      queue = queue.filter((entry) => entry !== job);
      const run = findRun(job.runId);
      const entry = { id: `${run.id}-${job.stepIndex}-${run.steps[job.stepIndex].attempts + 1}`, run, step: run.steps[job.stepIndex], stepIndex: job.stepIndex, agent: null, waiting: false, closing: null, baseline: '', compaction: null, armed: true, asked: false };
      live.set(entry.id, entry);
      track(startStep(entry));
    }
  }

  function announce(entry, kind, extra = {}) {
    const { run, step } = entry;
    onAsk({ kind, runId: run.id, system: run.system, cycle: run.cycle, role: step.role, bug: run.subject.bug ?? null, ...extra });
  }

  function announceWaiting(entry, last, line) {
    if (entry.asked || !isWaitingStatus(last) || line === entry.baseline) return;
    entry.asked = true;
    announce(entry, last.skill === 'ship-pr' ? 'approval' : 'question', { question: waitingNumber(last) });
  }

  function announceConflict(entry, last, line) {
    if (entry.asked || !isConflictStatus(last) || line === entry.baseline) return false;
    entry.asked = true;
    entry.conflicted = true;
    announce(entry, 'conflict', { conflict: conflictText(last) });
    return true;
  }

  async function startStep(entry) {
    const { run, step } = entry;
    step.attempts += 1;
    step.state = 'working';
    run.state = 'running';
    let pty;
    try {
      const [status, { file, args, cwd, env }] = await Promise.all([safeStatus(run), buildCommand(run, step)]);
      entry.baseline = lastLine(status);
      if (entry.closing === 'user') {
        live.delete(entry.id);
        await finish(entry, 'stopped', '');
        return;
      }
      pty = spawnPty(file, args, { cwd, env, ...terminalSize });
    } catch (error) {
      live.delete(entry.id);
      await finish(entry, 'failed', `could not start the agent: ${error.message}`);
      return;
    }
    step.pid = pty.pid ?? null;
    entry.agent = createAgent({ pty, idleMs, timers, statusWaiting: () => entry.waiting });
    if (entry.closing === 'user') entry.agent.stop();
    entry.agent.subscribe((event) => {
      if (event.type === 'state') step.state = event.state;
      if (event.type === 'state' && event.state === 'waiting' && readContext) track(afterTurn(entry));
      if (event.type === 'exit') track(handleExit(entry, event.code));
    });
    const identity = step.pid ? await identifyPid(step.pid).catch(() => null) : null;
    if (live.has(entry.id)) step.pidIdentity = identity;
    save();
  }

  async function afterTurn(entry) {
    const workspace = workspaceFor(entry.run);
    if (entry.compaction === 'handoff') {
      entry.compaction = 'compact';
      entry.agent.write(compactInput(workspace));
      return;
    }
    if (entry.compaction === 'compact') {
      entry.compaction = null;
      if (!entry.waiting) entry.agent.write(continueInput(workspace));
      return;
    }
    let percent = null;
    try {
      percent = await readContext(entry.run, entry.step);
    } catch {
      return;
    }
    if (typeof percent !== 'number') return;
    if (percent < compactAtPercent) {
      entry.armed = true;
      return;
    }
    if (!entry.armed || entry.agent.state !== 'waiting') return;
    entry.armed = false;
    entry.compaction = 'handoff';
    entry.agent.write(handoffInput(workspace));
  }

  async function handleExit(entry, code) {
    const text = await safeStatus(entry.run);
    const output = entry.agent.output().slice(-failureTail);
    const last = lastStatus(text);
    live.delete(entry.id);
    if (entry.closing === 'user') return finish(entry, 'stopped', output);
    if (entry.closing === 'resume') return finish(entry, 'resume', output);
    announceWaiting(entry, last, lastLine(text));
    announceConflict(entry, last, lastLine(text));
    if (entry.conflicted) return finish(entry, 'conflict', output);
    if (isFailedStatus(last) || (entry.closing !== 'status' && code !== 0)) return finish(entry, 'failed', output || `exit code ${code}`);
    if (entry.closing !== 'status' && isWaitingStatus(last)) return finish(entry, 'waiting', output);
    return finish(entry, 'done', output);
  }

  async function finish(entry, outcome, output) {
    const { run, step, stepIndex } = entry;
    step.pid = null;
    step.pidIdentity = null;
    if (outcome === 'resume') {
      step.attempts = Math.max(0, step.attempts - 1);
      step.state = 'queued';
      run.state = 'queued';
      enqueueStep(run, stepIndex);
    } else if (outcome === 'failed' && step.attempts < maxAttempts) {
      step.state = 'queued';
      enqueueStep(run, stepIndex);
    } else if (outcome === 'failed') {
      step.state = 'failed';
      run.state = 'failed';
      run.failure = { role: step.role, output };
      if (!isOrchestrator(run)) announce(entry, 'failure', { output });
    } else if (outcome === 'stopped') {
      step.state = 'stopped';
      run.state = 'stopped';
    } else if (outcome === 'conflict') {
      step.state = 'conflict';
      run.state = 'conflict';
    } else if (outcome === 'waiting') {
      step.state = 'waiting';
      run.state = 'waiting';
    } else {
      step.state = 'done';
      if (stepIndex + 1 < run.steps.length) {
        enqueueStep(run, stepIndex + 1);
        run.steps[stepIndex + 1].state = 'queued';
      } else {
        run.state = 'done';
      }
    }
    if (!isActive(run)) run.endedAt = now().toISOString();
    save();
    pump();
    if (isOrchestrator(run) && ['done', 'failed', 'stopped'].includes(run.state)) onOrchestrated(run);
  }

  return {
    settled,

    addWarning(warning) {
      const at = warnings.findIndex((entry) => entry.id === warning.id);
      if (at >= 0) warnings[at] = warning;
      else warnings.push(warning);
    },

    async enqueue({ system, cycle, subject, repoPath, stateDir, openPRs, steps, awaitApproval = false }) {
      if (runs.some((run) => isOpen(run) && run.system === system && run.cycle === cycle && sameSubject(run.subject, subject))) return null;
      counter += 1;
      const run = {
        id: `${now().getTime()}-${counter}`,
        system, cycle, subject, repoPath, stateDir, openPRs,
        state: awaitApproval ? 'approval' : 'queued',
        startedAt: now().toISOString(),
        steps: steps.map((step, index) => ({ role: step.role, agent: step.agent, state: index === 0 && !awaitApproval ? 'queued' : 'pending', attempts: 0, pid: null })),
      };
      runs.push(run);
      if (!awaitApproval) enqueueStep(run, 0);
      save();
      pump();
      await settled();
      return run.id;
    },

    async approve(runId) {
      const run = findRun(runId);
      if (run?.state !== 'approval') return false;
      run.state = 'queued';
      run.steps[0].state = 'queued';
      enqueueStep(run, 0);
      save();
      pump();
      await settled();
      return true;
    },

    reject(runId) {
      const run = findRun(runId);
      if (run?.state !== 'approval') return false;
      for (const step of run.steps) step.state = 'stopped';
      run.state = 'stopped';
      run.endedAt = now().toISOString();
      save();
      return true;
    },

    async setLimits(next) {
      limits = next;
      pump();
      await settled();
    },

    async poll() {
      await Promise.all([...live.values()].filter((entry) => entry.agent).map(async (entry) => {
        const text = await safeStatus(entry.run);
        const last = lastStatus(text);
        const line = lastLine(text);
        entry.waiting = isWaitingStatus(last) && line !== entry.baseline;
        announceWaiting(entry, last, line);
        if (announceConflict(entry, last, line) && !entry.closing) {
          entry.closing = 'conflict';
          entry.agent.stop();
        }
        entry.agent.refresh();
        const ended = isOrchestrator(entry.run) ? verdictComplete(text) : isFeature(entry.run) ? featureStepEnded(last) : isFinal(last);
        if (!entry.closing && ended && line !== entry.baseline) {
          entry.closing = 'status';
          entry.agent.stop();
        }
      }));
    },

    async resume(runId, { reset = false } = {}) {
      const run = findRun(runId);
      if (!run) return false;
      const entry = liveEntryFor(run);
      if (entry?.agent) {
        entry.closing = 'resume';
        entry.agent.stop();
        return true;
      }
      const stepIndex = run.steps.findIndex((step) => ['waiting', 'conflict', 'failed', 'interrupted'].includes(step.state));
      if (entry || stepIndex < 0 || queue.some((job) => job.runId === runId)) return false;
      const step = run.steps[stepIndex];
      step.attempts = reset ? 0 : Math.max(0, step.attempts - 1);
      step.state = 'queued';
      run.state = 'queued';
      delete run.failure;
      delete run.endedAt;
      enqueueStep(run, stepIndex);
      save();
      pump();
      await settled();
      return true;
    },

    findRun,

    has: (id) => Boolean(live.get(id)?.agent),

    write(id, data) {
      return live.get(id)?.agent?.write(data) ?? false;
    },

    resize(id, cols, rows) {
      live.get(id)?.agent?.resize(cols, rows);
    },

    stop(id) {
      const entry = live.get(id);
      if (!entry) return false;
      entry.closing = 'user';
      entry.agent?.stop();
      return true;
    },

    stopRun(runId) {
      const run = findRun(runId);
      if (!run) return false;
      if (run.state === 'approval') return this.reject(runId);
      const entry = liveEntryFor(run);
      if (entry) return this.stop(entry.id);
      if (!queue.some((job) => job.runId === runId)) return false;
      queue = queue.filter((job) => job.runId !== runId);
      for (const step of run.steps) if (['queued', 'pending'].includes(step.state)) step.state = 'stopped';
      run.state = 'stopped';
      run.endedAt = now().toISOString();
      save();
      return true;
    },

    attach(id, listener) {
      const entry = live.get(id);
      if (!entry?.agent) return null;
      const kept = entry.agent.output();
      if (kept) listener({ type: 'data', data: kept });
      return entry.agent.subscribe(listener);
    },

    async recover() {
      runs = await store.load();
      const interrupted = runs.filter(isActive);
      await Promise.all(interrupted.flatMap((run) => run.steps).map(async (step) => {
        if (step.pid && step.pidIdentity && await identifyPid(step.pid).catch(() => null) === step.pidIdentity) killPid(step.pid);
      }));
      for (const run of interrupted) {
        for (const step of run.steps) {
          step.pid = null;
          step.pidIdentity = null;
          if (['working', 'waiting', 'queued', 'pending'].includes(step.state)) step.state = 'interrupted';
        }
        run.state = 'interrupted';
        run.endedAt = now().toISOString();
      }
      save();
      await settled();
    },

    snapshot() {
      const entries = [...live.values()];
      return {
        limits,
        warnings: warnings.map((warning) => ({ ...warning })),
        runs: runs.slice(-shownRuns).reverse(),
        queue: queue.map((job) => {
          const run = findRun(job.runId);
          return { system: job.system, runId: job.runId, cycle: run.cycle, role: run.steps[job.stepIndex].role, bug: run.subject.bug ?? null };
        }),
        agents: entries.filter((entry) => entry.agent).map((entry) => ({
          id: entry.id, runId: entry.run.id, system: entry.run.system, cycle: entry.run.cycle, role: entry.step.role, bug: entry.run.subject.bug ?? null, state: entry.agent.state,
        })),
      };
    },
  };
}
