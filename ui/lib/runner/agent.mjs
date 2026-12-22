const defaultScrollback = 200000;

export function createAgent({ pty, idleMs, timers, statusWaiting = () => false, scrollbackLimit = defaultScrollback }) {
  const listeners = new Set();
  let chunks = [];
  let keptLength = 0;
  let timer = null;
  const agent = { state: 'working' };

  const emit = (event) => {
    for (const listener of listeners) listener(event);
  };

  const setState = (state) => {
    if (agent.state === state) return;
    agent.state = state;
    emit({ type: 'state', state });
  };

  const arm = () => {
    timers.clearTimeout(timer);
    timer = timers.setTimeout(() => setState('waiting'), idleMs);
  };

  const refresh = () => {
    if (agent.state === 'exited') return;
    if (statusWaiting()) {
      timers.clearTimeout(timer);
      setState('waiting');
    }
  };

  pty.onData((data) => {
    chunks.push(data);
    keptLength += data.length;
    while (chunks.length > 1 && keptLength - chunks[0].length >= scrollbackLimit) keptLength -= chunks.shift().length;
    emit({ type: 'data', data });
    if (statusWaiting()) {
      setState('waiting');
      return;
    }
    setState('working');
    arm();
  });

  pty.onExit(({ exitCode }) => {
    timers.clearTimeout(timer);
    agent.state = 'exited';
    emit({ type: 'exit', code: exitCode });
  });

  arm();

  return Object.assign(agent, {
    refresh,
    output() {
      const text = chunks.join('').slice(-scrollbackLimit);
      chunks = [text];
      keptLength = text.length;
      return text;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write(data) {
      if (agent.state !== 'waiting') return false;
      pty.write(data);
      return true;
    },
    resize: (cols, rows) => pty.resize(cols, rows),
    stop() {
      if (agent.state === 'exited') return;
      try {
        pty.kill();
      } catch {
        return;
      }
    },
  });
}
