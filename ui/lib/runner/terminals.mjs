import { WebSocketServer } from 'ws';

const agentPath = /^\/ws\/agents\/([\w-]+)$/;

const maxBufferedBytes = 1024 * 1024;
const encoded = new WeakMap();

function encode(event) {
  let text = encoded.get(event);
  if (text === undefined) {
    text = JSON.stringify(event);
    encoded.set(event, text);
  }
  return text;
}

function refuse(socket, status, text) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function attachTerminals({ server, runner, allowedHosts }) {
  const sockets = new WebSocketServer({ noServer: true });
  const allowedOrigins = new Set([...allowedHosts].map((host) => `http://${host}`));

  server.on('upgrade', (request, socket, head) => {
    if (!allowedHosts.has(request.headers.host) || !allowedOrigins.has(request.headers.origin)) return refuse(socket, 403, 'Forbidden');
    const id = new URL(request.url, `http://${request.headers.host}`).pathname.match(agentPath)?.[1];
    if (!id || !runner.has(id)) return refuse(socket, 404, 'Not Found');
    sockets.handleUpgrade(request, socket, head, (client) => {
      const send = (event) => {
        if (client.readyState !== client.OPEN) return;
        if (client.bufferedAmount > maxBufferedBytes) return client.terminate();
        client.send(encode(event));
      };
      const detach = runner.attach(id, send) ?? (() => {});
      client.on('close', detach);
      client.on('message', (raw) => {
        let message;
        try {
          message = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (message.type === 'input' && typeof message.data === 'string') {
          if (!runner.write(id, message.data)) send({ type: 'refused' });
        } else if (message.type === 'resize' && Number.isInteger(message.cols) && Number.isInteger(message.rows)) {
          runner.resize(id, message.cols, message.rows);
        }
      });
    });
  });
}
