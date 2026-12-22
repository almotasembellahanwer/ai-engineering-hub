export function fakePty() {
  const pty = {
    written: [],
    killed: false,
    resized: null,
    dataHandlers: [],
    exitHandlers: [],
    onData(handler) { pty.dataHandlers.push(handler); },
    onExit(handler) { pty.exitHandlers.push(handler); },
    write(data) { pty.written.push(data); },
    resize(cols, rows) { pty.resized = [cols, rows]; },
    kill() { pty.killed = true; },
    emit(data) { for (const handler of pty.dataHandlers) handler(data); },
    exit(exitCode) { for (const handler of pty.exitHandlers) handler({ exitCode }); },
  };
  return pty;
}

export function fakeTimers() {
  let now = 0;
  const pending = new Map();
  let next = 1;
  return {
    setTimeout(callback, delay) {
      pending.set(next, { callback, at: now + delay });
      return next++;
    },
    clearTimeout(id) { pending.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, { callback, at }] of [...pending]) {
        if (at <= now && pending.delete(id)) callback();
      }
    },
  };
}
