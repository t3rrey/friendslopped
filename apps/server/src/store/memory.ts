import type { LobbySummary } from '@friendslopped/shared';
import type { Backend, Bus, BusMessage, LobbyIndex, LobbyRec, SessionRec, Store } from './types.ts';

/**
 * In-process backend for local dev and tests. Several Hubs can share one MemoryStore,
 * which stands in for several server instances sharing Redis.
 */
class MemoryStore implements Store {
  private sessions = new Map<string, SessionRec>();
  private tokens = new Map<string, string>();
  private lobbies = new Map<string, string>();
  private summaries = new Map<string, LobbySummary>();
  private deadlines = new Map<string, number>();
  private leases = new Map<string, Map<string, number>>();
  private tails = new Map<string, Promise<unknown>>();

  async getSessionByToken(token: string) {
    const id = this.tokens.get(token);
    return id ? this.getSession(id) : null;
  }
  async getSession(id: string) {
    const rec = this.sessions.get(id);
    return rec ? { ...rec } : null;
  }
  async putSession(rec: SessionRec) {
    this.sessions.set(rec.id, { ...rec });
    this.tokens.set(rec.token, rec.id);
  }

  async locked<T>(codes: string[], fn: () => Promise<T>): Promise<T> {
    const [code, ...rest] = [...new Set(codes)].sort();
    if (code === undefined) return fn();
    const run = (this.tails.get(code) ?? Promise.resolve()).then(() => this.locked(rest, fn));
    // Keep the chain alive even when fn throws.
    this.tails.set(code, run.catch(() => {}));
    return run;
  }
  async getLobby(code: string) {
    const raw = this.lobbies.get(code);
    return raw ? (JSON.parse(raw) as LobbyRec) : null;
  }
  async putLobby(rec: LobbyRec, index: LobbyIndex) {
    this.lobbies.set(rec.code, JSON.stringify(rec));
    if (index.summary) this.summaries.set(rec.code, index.summary);
    else this.summaries.delete(rec.code);
    this.deadlines.set(rec.code, index.deadline);
  }
  async schedule(code: string, deadline: number) {
    if (this.lobbies.has(code)) this.deadlines.set(code, deadline);
  }
  async deleteLobby(code: string) {
    this.lobbies.delete(code);
    this.summaries.delete(code);
    this.deadlines.delete(code);
  }
  async listPublic() {
    return [...this.summaries.values()];
  }
  async dueLobbies(now: number, limit: number) {
    return [...this.deadlines].filter(([, at]) => at <= now).slice(0, limit).map(([code]) => code);
  }

  async touch(leases: { sessionId: string; connId: string }[], expiresAt: number) {
    for (const { sessionId, connId } of leases) {
      let conns = this.leases.get(sessionId);
      if (!conns) this.leases.set(sessionId, (conns = new Map()));
      conns.set(connId, expiresAt);
    }
  }
  async drop(sessionId: string, connId: string) {
    this.leases.get(sessionId)?.delete(connId);
  }
  async isPresent(sessionIds: string[], now: number) {
    return sessionIds.map((id) => [...(this.leases.get(id)?.values() ?? [])].some((until) => until > now));
  }
}

export function createMemoryBackend(): Backend {
  const store = new MemoryStore();
  const buses = new Set<MemoryBus>();
  class MemoryBus implements Bus {
    private channels = new Set<string>();
    private handlers: ((channel: string, msg: BusMessage) => void)[] = [];
    constructor() {
      buses.add(this);
    }
    async publish(channel: string, msg: BusMessage) {
      // Deliver asynchronously, like a network would.
      const copy = JSON.parse(JSON.stringify(msg)) as BusMessage;
      for (const bus of buses) {
        if (bus.channels.has(channel)) queueMicrotask(() => bus.handlers.forEach((h) => h(channel, copy)));
      }
    }
    async subscribe(channel: string) {
      this.channels.add(channel);
    }
    async unsubscribe(channel: string) {
      this.channels.delete(channel);
    }
    onMessage(handler: (channel: string, msg: BusMessage) => void) {
      this.handlers.push(handler);
    }
  }
  return { store, bus: () => new MemoryBus(), close: async () => {} };
}
