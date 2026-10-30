import type { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '@friendslopped/shared';
import type { Connection, Hub } from './hub.ts';

export const MAX_MESSAGE_BYTES = 4096;

/** Binds one WebSocket to the hub. Shared by the local server and the Vercel function. */
export function handleConnection(hub: Hub, ws: WebSocket) {
  const conn: Connection = {
    send: (msg: ServerMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg)),
  };
  let sessionId: string | null = null;
  // The hub is async, so queue messages to keep each player's actions in order.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = (job: () => Promise<unknown>) => {
    queue = queue.then(job).catch((err) => {
      console.error('[connection]', err);
      conn.send({ type: 'error', message: 'Something went wrong on our end. Try that again.' });
    });
  };

  ws.on('message', (data) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    enqueue(async () => {
      if (!sessionId) {
        if (msg.type === 'hello') sessionId = await hub.hello(conn, msg);
        return;
      }
      await hub.handle(sessionId, msg, conn);
    });
  });

  ws.on('close', () => enqueue(async () => sessionId && hub.disconnect(sessionId, conn)));
}
