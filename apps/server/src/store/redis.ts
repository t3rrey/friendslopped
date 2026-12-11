import { Redis } from 'ioredis';
import type { LobbySummary, MatchRecord } from '@friendslopped/shared';
import { randomUUID } from 'node:crypto';
import type { PlayerRecord } from '../leaderboard.ts';
import { MATCHES_KEPT, type Backend, type Bus, type BusMessage, type LobbyIndex, type LobbyRec, type SessionRec, type Store } from './types.ts';

const PREFIX = 'fs:';
const LOBBY_TTL_S = 12 * 60 * 60;
const SESSION_TTL_S = 48 * 60 * 60;
const LOCK_MS = 5_000;
const LOCK_WAIT_MS = 6_000;

const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class RedisStore implements Store {
  constructor(private redis: Redis) {}

  async getSessionByToken(token: string) {
    const id = await this.redis.get(`${PREFIX}tok:${token}`);
    return id ? this.getSession(id) : null;
  }
  async getSession(id: string) {
    const raw = await this.redis.get(`${PREFIX}sess:${id}`);
    return raw ? (JSON.parse(raw) as SessionRec) : null;
  }
  async putSession(rec: SessionRec) {
    await this.redis
      .multi()
      .set(`${PREFIX}sess:${rec.id}`, JSON.stringify(rec), 'EX', SESSION_TTL_S)
      .set(`${PREFIX}tok:${rec.token}`, rec.id, 'EX', SESSION_TTL_S)
      .exec();
  }

  async locked<T>(codes: string[], fn: () => Promise<T>): Promise<T> {
    // Always take locks in the same order so two multi-lobby operations can't deadlock.
    const held: { key: string; token: string }[] = [];
    try {
      for (const code of [...new Set(codes)].sort()) {
        const key = `${PREFIX}lock:${code}`;
        const token = randomUUID();
        const giveUp = Date.now() + LOCK_WAIT_MS;
        while ((await this.redis.set(key, token, 'PX', LOCK_MS, 'NX')) !== 'OK') {
          if (Date.now() > giveUp) throw new Error(`Timed out waiting for lobby ${code}`);
          await sleep(10 + Math.random() * 30);
        }
        held.push({ key, token });
      }
      return await fn();
    } finally {
      await Promise.all(held.map(({ key, token }) => this.redis.eval(RELEASE, 1, key, token).catch(() => {})));
    }
  }
  async getLobby(code: string) {
    const raw = await this.redis.get(`${PREFIX}lobby:${code}`);
    return raw ? (JSON.parse(raw) as LobbyRec) : null;
  }
  async putLobby(rec: LobbyRec, index: LobbyIndex) {
    const tx = this.redis.multi().set(`${PREFIX}lobby:${rec.code}`, JSON.stringify(rec), 'EX', LOBBY_TTL_S);
    if (index.summary) tx.hset(`${PREFIX}public`, rec.code, JSON.stringify(index.summary));
    else tx.hdel(`${PREFIX}public`, rec.code);
    await tx.zadd(`${PREFIX}due`, index.deadline, rec.code).exec();
  }
  async schedule(code: string, deadline: number) {
    // XX: only reschedule lobbies that are still indexed.
    await this.redis.zadd(`${PREFIX}due`, 'XX', deadline, code);
  }
  async deleteLobby(code: string) {
    await this.redis
      .multi()
      .del(`${PREFIX}lobby:${code}`)
      .hdel(`${PREFIX}public`, code)
      .zrem(`${PREFIX}due`, code)
      .exec();
  }
  async listPublic() {
    const all = await this.redis.hvals(`${PREFIX}public`);
    return all.map((raw) => JSON.parse(raw) as LobbySummary);
  }
  async dueLobbies(now: number, limit: number) {
    return this.redis.zrangebyscore(`${PREFIX}due`, '-inf', now, 'LIMIT', 0, limit);
  }

  async touch(leases: { sessionId: string; connId: string }[], expiresAt: number) {
    const tx = this.redis.multi();
    for (const { sessionId, connId } of leases) {
      const key = `${PREFIX}conns:${sessionId}`;
      tx.zadd(key, expiresAt, connId).pexpire(key, 120_000);
    }
    await tx.exec();
  }
  async drop(sessionId: string, connId: string) {
    await this.redis.zrem(`${PREFIX}conns:${sessionId}`, connId);
  }
  async isPresent(sessionIds: string[], now: number) {
    if (sessionIds.length === 0) return [];
    const tx = this.redis.multi();
    for (const id of sessionIds) tx.zcount(`${PREFIX}conns:${id}`, `(${now}`, '+inf');
    const results = (await tx.exec()) ?? [];
    return results.map(([err, n]) => !err && Number(n) > 0);
  }

  // Leaderboard keys have no TTL.
  async getPlayers(keys: string[]) {
    if (keys.length === 0) return [];
    const raws = await this.redis.hmget(`${PREFIX}lb:players`, ...keys);
    return raws.map((raw) => (raw ? (JSON.parse(raw) as PlayerRecord) : null));
  }
  async allPlayers() {
    const raws = await this.redis.hvals(`${PREFIX}lb:players`);
    return raws.map((raw) => JSON.parse(raw) as PlayerRecord);
  }
  async hasMatch(id: string) {
    return (await this.redis.sismember(`${PREFIX}lb:seen`, id)) === 1;
  }
  async saveMatch(match: MatchRecord, players: PlayerRecord[]) {
    const tx = this.redis.multi();
    if (players.length) tx.hset(`${PREFIX}lb:players`, Object.fromEntries(players.map((p) => [p.key, JSON.stringify(p)])));
    await tx
      .lpush(`${PREFIX}lb:matches`, JSON.stringify(match))
      .ltrim(`${PREFIX}lb:matches`, 0, MATCHES_KEPT - 1)
      .sadd(`${PREFIX}lb:seen`, match.id)
      .exec();
  }
  async recentMatches(limit: number) {
    const raws = await this.redis.lrange(`${PREFIX}lb:matches`, 0, limit - 1);
    return raws.map((raw) => JSON.parse(raw) as MatchRecord);
  }
}

class RedisBus implements Bus {
  readonly sub: Redis;
  private handlers: ((channel: string, msg: BusMessage) => void)[] = [];
  private subscribed = new Set<string>();

  constructor(private pub: Redis) {
    // Subscriber connections must never fail queued commands with MaxRetriesPerRequestError.
    this.sub = pub.duplicate({ maxRetriesPerRequest: null, enableOfflineQueue: true });
    this.sub.on('message', (channel: string, raw: string) => {
      const name = channel.slice(PREFIX.length);
      try {
        const msg = JSON.parse(raw) as BusMessage;
        for (const h of this.handlers) h(name, msg);
      } catch (err) {
        console.error('[bus] bad message', err);
      }
    });
    this.sub.on('ready', () => {
      if (this.subscribed.size > 0) {
        void this.sub.subscribe(...this.subscribed).catch((err: Error) => console.error('[bus] resubscribe', err.message));
      }
    });
    this.sub.on('error', (err: Error) => console.error('[bus]', err.message));
  }
  async publish(channel: string, msg: BusMessage) {
    await this.pub.publish(PREFIX + channel, JSON.stringify(msg));
  }
  async subscribe(channel: string) {
    const full = PREFIX + channel;
    this.subscribed.add(full);
    await this.sub.subscribe(full);
  }
  async unsubscribe(channel: string) {
    const full = PREFIX + channel;
    this.subscribed.delete(full);
    await this.sub.unsubscribe(full);
  }
  onMessage(handler: (channel: string, msg: BusMessage) => void) {
    this.handlers.push(handler);
  }
}

const TRANSIENT_REDIS_ERR = /READONLY|ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN/i;

export function createRedisBackend(url: string): Backend {
  const redis = new Redis(url, {
    maxRetriesPerRequest: 5,
    enableReadyCheck: false,
    keepAlive: 15_000,
    connectTimeout: 10_000,
    retryStrategy: (times) => Math.min(times * 200, 3_000),
    reconnectOnError: (err) => TRANSIENT_REDIS_ERR.test(err.message),
  });
  redis.on('error', (err: Error) => console.error('[redis]', err.message));
  const buses: RedisBus[] = [];
  return {
    store: new RedisStore(redis),
    bus: () => {
      const bus = new RedisBus(redis);
      buses.push(bus);
      return bus;
    },
    close: async () => {
      await Promise.all([redis, ...buses.map((b) => b.sub)].map((r) => r.quit().catch(() => {})));
    },
  };
}
