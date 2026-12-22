export function openTerminal(container, agentId, { onState, onExit }) {
  const terminal = new window.Terminal({ fontFamily: '"Geist Mono", Consolas, monospace', fontSize: 13, cursorBlink: true, disableStdin: true, scrollback: 5000 });
  const fit = new window.FitAddon.FitAddon();
  terminal.loadAddon(fit);
  terminal.open(container);
  fit.fit();
  const socket = new WebSocket(`ws://${location.host}/ws/agents/${agentId}`);
  const send = (message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  socket.addEventListener('open', () => send({ type: 'resize', cols: terminal.cols, rows: terminal.rows }));
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'data') terminal.write(message.data);
    if (message.type === 'state') onState(message.state);
    if (message.type === 'exit') onExit(message.code);
  });
  socket.addEventListener('close', () => onExit(null));
  terminal.onData((data) => send({ type: 'input', data }));
  terminal.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));
  let refitFrame = 0;
  const refit = () => {
    if (refitFrame) return;
    refitFrame = requestAnimationFrame(() => {
      refitFrame = 0;
      fit.fit();
    });
  };
  window.addEventListener('resize', refit);
  return {
    setTyping(allowed) {
      terminal.options.disableStdin = !allowed;
    },
    focus: () => terminal.focus(),
    close() {
      window.removeEventListener('resize', refit);
      cancelAnimationFrame(refitFrame);
      socket.close();
      terminal.dispose();
    },
  };
}
