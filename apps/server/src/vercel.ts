import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { handleConnection, MAX_MESSAGE_BYTES } from './connection.ts';
import { Hub } from './hub.ts';
import { createRedisBackend } from './store/redis.ts';

// Entry for the Vercel function (bundled to dist/ws.mjs by `pnpm bundle`). The web client is
// served statically; this is the same lobby hub as apps/server, reached at /ws via a rewrite in
// vercel.json. Vercel runs many instances of this function at once, so lobbies live in Redis.
const url = process.env.REDIS_URL ?? process.env.KV_URL;
if (!url) throw new Error('Set REDIS_URL (or KV_URL) to the Redis that holds lobbies.');
const backend = createRedisBackend(url);
const hub = new Hub(backend.store, backend.bus());
hub.start();

const server = createServer((_req, res) => res.writeHead(426).end('Expected a WebSocket connection'));
const wss = new WebSocketServer({ server, maxPayload: MAX_MESSAGE_BYTES });
wss.on('connection', (ws) => handleConnection(hub, ws));

export default server;
