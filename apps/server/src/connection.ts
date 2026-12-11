import type { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '@friendslopped/shared';
import type { Connection, Hub } from './hub.ts';

export const MAX_MESSAGE_BYTES = 4096;
const WS_PING_MS = 25_000;

/** Binds one WebSocket to the hub. Shared by the local server and the Vercel function. */
export function handleConnection(hub: Hub, ws: WebSocket) {
  const conn: Connection = {
    send: (msg: ServerMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg)),
  };
  let sessionId: string | null = null;
  let alive = true;
  ws.on('pong', () => {
    alive = true;
  });
  const pingTimer = setInterval(() => {
    if (ws.readyState !== ws.OPEN) return;
    if (!alive) {
      ws.terminate();
      return;
    }
    alive = false;
    ws.ping();
  }, WS_PING_MS);
  pingTimer.unref?.();

  // The hub is async, so queue messages to keep each player's actions in order.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = (job: () => Promise<unknown>) => {
    queue = queue.then(job).catch((err) => {
      console.error('[connection]', err);
      conn.send({ type: 'error', message: 'Something went wrong on our end. Try that again.' });
    });
  };

  ws.on('message', (data) => {
    alive = true;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'ping') {
      conn.send({ type: 'pong', serverNow: Date.now() });
      return;
    }
    enqueue(async () => {
      if (!sessionId) {
        if (msg.type === 'hello') sessionId = await hub.hello(conn, msg);
        return;
      }
      const nextSessionId = await hub.handle(sessionId, msg, conn);
      if (nextSessionId) sessionId = nextSessionId;
    });
  });

  ws.on('close', () => {
    clearInterval(pingTimer);
    enqueue(async () => sessionId && hub.disconnect(sessionId, conn));
  });
}
