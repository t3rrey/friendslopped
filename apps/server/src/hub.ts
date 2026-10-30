import { randomBytes, randomUUID } from 'node:crypto';
import {
  cleanName,
  LOBBY_NAME_MAX,
  playerKey,
  type ClientMessage,
  type ServerMessage,
} from '@friendslopped/shared';
import { GAMES } from './games/index.ts';
import { rateMatch, standings, type PlayerRecord } from './leaderboard.ts';
import {
  addPlayer,
  deadlineOf,
  dehydrate,
  hydrate,
  removePlayer,
  startError,
  stateFor,
  summaryOf,
  type Lobby,
} from './lobby.ts';
import { BOARD_LOCK, type Bus, type BusMessage, type SessionRec, type Store } from './store/types.ts';

export interface Connection {
  send(msg: ServerMessage): void;
}

/** Connections held by this server instance. Everything else lives in the Store. */
interface LocalSession {
  conns: Map<Connection, string>;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
/** Drop a disconnected player from a waiting lobby after this long. */
const WAITING_GRACE_MS = 2 * 60_000;
/** Drop a disconnected player from a running game after this long. */
const PLAYING_GRACE_MS = 5 * 60_000;
/** A connection counts as present this long after its last lease renewal. */
const LEASE_MS = 30_000;
const LEASE_RENEW_MS = 10_000;
/** Wait this long before showing a player as disconnected, so refreshes and reconnects don't flicker. */
const AWAY_DEBOUNCE_MS = 2_500;
const TICK_MS = 500;
/** Finished matches shown in the leaderboard's history. */
const RECENT_MATCHES = 30;

const sessionChannel = (id: string) => `session:${id}`;

/**
 * Handles every connection on this server instance. It holds no lobby state of its own:
 * each message locks the lobby in the shared Store, applies the change, saves it and tells
 * the other instances over the Bus. That lets several instances (e.g. serverless functions)
 * serve one lobby at the same time.
 */
export class Hub {
  private local = new Map<string, LocalSession>();
  private dirtyLobbies = new Set<string>();
  private ticking = false;
  private timers: ReturnType<typeof setInterval>[] = [];

  constructor(
    private store: Store,
    private bus: Bus,
    private now: () => number = Date.now,
  ) {
    bus.onMessage((channel, msg) => this.onBus(channel, msg));
    void bus.subscribe('lobbies');
  }

  /** Starts the timers that run games and keep connection leases alive. Tests call tick() themselves. */
  start() {
    this.timers = [
      setInterval(() => void this.tick().catch(logError), TICK_MS),
      setInterval(() => void this.renewLeases().catch(logError), LEASE_RENEW_MS),
    ];
    for (const t of this.timers) t.unref?.();
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  // ---- connection lifecycle ------------------------------------------------

  /** Returns the id of the session the connection is bound to. */
  async hello(conn: Connection, msg: Extract<ClientMessage, { type: 'hello' }>): Promise<string> {
    let s = msg.sessionToken ? await this.store.getSessionByToken(msg.sessionToken) : null;
    s ??= { id: randomUUID(), token: randomBytes(18).toString('base64url'), name: '', lobbyCode: null };
    s.name = cleanName(msg.name) || s.name || `Player ${s.id.slice(0, 3).toUpperCase()}`;

    let entry = this.local.get(s.id);
    if (!entry) {
      this.local.set(s.id, (entry = { conns: new Map() }));
      await this.bus.subscribe(sessionChannel(s.id));
    }
    const connId = randomUUID();
    entry.conns.set(conn, connId);
    await Promise.all([this.store.putSession(s), this.store.touch([{ sessionId: s.id, connId }], this.now() + LEASE_MS)]);

    conn.send({ type: 'welcome', playerId: s.id, sessionToken: s.token, name: s.name, games: [...GAMES.values()].map((g) => g.info) });
    const { id, name, lobbyCode } = s;
    const rejoined = lobbyCode
      ? await this.mutateLobby(lobbyCode, (lobby) => {
          lobby.names[id] = name;
          lobby.connected[id] = true;
          delete lobby.awaySince[id];
        })
      : false;
    if (!rejoined) {
      if (lobbyCode) await this.store.putSession({ ...s, lobbyCode: null });
      conn.send({ type: 'lobby', lobby: null, serverNow: this.now() });
      conn.send({ type: 'lobbies', lobbies: await this.store.listPublic() });
    }
    return s.id;
  }

  async disconnect(sessionId: string, conn: Connection) {
    const entry = this.local.get(sessionId);
    const connId = entry?.conns.get(conn);
    if (!entry || !connId) return;
    entry.conns.delete(conn);
    if (entry.conns.size === 0) {
      this.local.delete(sessionId);
      await this.bus.unsubscribe(sessionChannel(sessionId));
    }
    await this.store.drop(sessionId, connId);
    const timer = setTimeout(() => void this.checkAway(sessionId).catch(logError), AWAY_DEBOUNCE_MS);
    timer.unref?.();
  }

  /** Marks a player as disconnected if none of their connections (on any instance) came back. */
  private async checkAway(sessionId: string) {
    const [present] = await this.store.isPresent([sessionId], this.now());
    if (present) return;
    const s = await this.store.getSession(sessionId);
    if (!s?.lobbyCode) return;
    await this.mutateLobby(s.lobbyCode, (lobby) => {
      if (!lobby.playerIds.includes(sessionId) || lobby.connected[sessionId] === false) return false;
      lobby.connected[sessionId] = false;
      lobby.awaySince[sessionId] ??= this.now();
    });
  }

  async renewLeases() {
    const leases = [...this.local].flatMap(([sessionId, e]) => [...e.conns.values()].map((connId) => ({ sessionId, connId })));
    if (leases.length) await this.store.touch(leases, this.now() + LEASE_MS);
  }

  // ---- housekeeping --------------------------------------------------------

  /** Runs game timers and removes abandoned players, for every lobby that's due (on any instance). */
  async tick() {
    if (this.ticking || this.local.size === 0) return;
    this.ticking = true;
    try {
      for (const code of await this.store.dueLobbies(this.now(), 20)) await this.housekeep(code);
    } finally {
      this.ticking = false;
    }
  }

  private async housekeep(code: string) {
    const abandoned: string[] = [];
    await this.store.locked([code], async () => {
      const now = this.now();
      const rec = await this.store.getLobby(code);
      const lobby = rec && hydrate(rec);
      if (!lobby) return this.store.deleteLobby(code);
      let changed = lobby.game?.tick(now) ?? false;

      const present = await this.store.isPresent(lobby.playerIds, now);
      lobby.playerIds.forEach((id, i) => {
        if (present[i] === (lobby.connected[id] ?? false)) return;
        lobby.connected[id] = present[i]!;
        if (present[i]) delete lobby.awaySince[id];
        else lobby.awaySince[id] ??= now;
        changed = true;
      });

      const grace = lobby.game && !lobby.game.isOver() ? PLAYING_GRACE_MS : WAITING_GRACE_MS;
      for (const id of [...lobby.playerIds]) {
        const since = lobby.awaySince[id];
        if (since === undefined || now - since < grace) continue;
        abandoned.push(id);
        changed = true;
        if (!removePlayer(lobby, id, now)) {
          await this.deleteLobby(lobby);
          return;
        }
      }

      if (changed) await this.commit(lobby);
      else await this.store.schedule(code, deadlineOf(lobby, now));
    });
    for (const id of abandoned) {
      const s = await this.store.getSession(id);
      if (s?.lobbyCode === code) await this.store.putSession({ ...s, lobbyCode: null });
    }
  }

  // ---- messages ------------------------------------------------------------

  async handle(sessionId: string, msg: ClientMessage, conn: Connection) {
    const s = await this.store.getSession(sessionId);
    if (!s) return;
    const fail = (message: string) => conn.send({ type: 'error', message });
    /** Tells the player why, and tells mutateLobby to leave the lobby untouched. */
    const deny = (message: string) => {
      fail(message);
      return false as const;
    };

    switch (msg.type) {
      case 'hello':
        return;
      case 'setName': {
        const name = cleanName(msg.name);
        if (!name) return fail('Pick a name first.');
        if (s.lobbyCode) {
          const renamed = await this.mutateLobby(s.lobbyCode, (lobby) => {
            if (lobby.game) return deny("You can't rename mid-game.");
            lobby.names[s.id] = name;
          });
          if (!renamed) return;
        }
        return this.store.putSession({ ...s, name });
      }
      case 'listLobbies':
        return conn.send({ type: 'lobbies', lobbies: await this.store.listPublic() });

      case 'createLobby': {
        const def = GAMES.get(msg.gameId);
        if (!def) return fail('Unknown game.');
        if (s.lobbyCode) await this.leave(s);
        for (;;) {
          const code = this.newCode();
          const created = await this.store.locked([code], async () => {
            if (await this.store.getLobby(code)) return false;
            const lobby: Lobby = {
              code,
              name: cleanName(msg.name, LOBBY_NAME_MAX) || `${s.name}'s ${def.info.name}`,
              def,
              modeId: def.info.modes.some((m) => m.id === msg.modeId) ? msg.modeId : def.info.modes[0]!.id,
              hostId: s.id,
              isPrivate: !!msg.isPrivate,
              playerIds: [],
              names: {},
              colors: {},
              connected: {},
              awaySince: {},
              config: def.defaultConfig(),
              game: null,
              matchId: null,
              lastMatch: null,
              listed: null,
            };
            addPlayer(lobby, s.id, s.name);
            await this.store.putSession({ ...s, lobbyCode: code });
            await this.commit(lobby);
            return true;
          });
          if (created) return;
        }
      }
      case 'joinLobby': {
        const code = String(msg.code).trim().toUpperCase();
        if (s.lobbyCode === code) return;
        await this.store.locked([code, ...(s.lobbyCode ? [s.lobbyCode] : [])], async () => {
          const rec = await this.store.getLobby(code);
          const target = rec && hydrate(rec);
          if (!target) return fail('No lobby with that code.');
          if (target.game) return fail('That game is already in progress.');
          if (target.playerIds.length >= target.def.info.maxPlayers) return fail('That lobby is full.');
          if (s.lobbyCode) await this.leaveLocked(s);
          addPlayer(target, s.id, s.name);
          await this.store.putSession({ ...s, lobbyCode: code });
          await this.commit(target);
        });
        return;
      }
      case 'leaveLobby':
        if (s.lobbyCode) await this.leave(s);
        return;

      case 'updateLobby': {
        if (!s.lobbyCode) return fail('Only the host can change settings.');
        await this.mutateLobby(s.lobbyCode, (lobby) => {
          if (lobby.hostId !== s.id) return deny('Only the host can change settings.');
          if (lobby.game) return deny('Settings are locked during a game.');
          if (msg.modeId && lobby.def.info.modes.some((m) => m.id === msg.modeId)) lobby.modeId = msg.modeId;
          if (msg.config !== undefined) lobby.config = lobby.def.normalizeConfig(msg.config, lobby.config);
          if (msg.name !== undefined) lobby.name = cleanName(msg.name, LOBBY_NAME_MAX) || lobby.name;
          if (msg.isPrivate !== undefined) lobby.isPrivate = !!msg.isPrivate;
        });
        return;
      }
      case 'kick': {
        if (!s.lobbyCode) return fail('Only the host can kick.');
        const rec = await this.store.getLobby(s.lobbyCode);
        if (!rec || rec.hostId !== s.id) return fail('Only the host can kick.');
        const target = await this.store.getSession(msg.playerId);
        if (!target || target.lobbyCode !== s.lobbyCode || target.id === s.id) return;
        await this.leave(target, true);
        return;
      }
      case 'startGame': {
        if (!s.lobbyCode) return fail('Only the host can start.');
        await this.mutateLobby(s.lobbyCode, (lobby) => {
          if (lobby.hostId !== s.id) return deny('Only the host can start.');
          if (lobby.game) return false;
          const error = startError(lobby);
          if (error) return deny(error);
          lobby.game = lobby.def.create({
            players: lobby.playerIds.map((id) => ({ id, name: lobby.names[id] ?? '?' })),
            config: lobby.config,
            modeId: lobby.modeId,
            now: this.now(),
          });
          lobby.matchId = randomUUID();
          lobby.lastMatch = null;
        });
        return;
      }
      case 'returnToLobby': {
        if (!s.lobbyCode) return fail('Only the host can do that.');
        await this.mutateLobby(s.lobbyCode, (lobby) => {
          if (lobby.hostId !== s.id) return deny('Only the host can do that.');
          if (lobby.game && !lobby.game.isOver()) return deny('The game is still running.');
          lobby.game = null;
        });
        return;
      }
      case 'gameAction': {
        const code = s.lobbyCode;
        if (!code) return fail('No game running.');
        await this.store.locked([code], async () => {
          const rec = await this.store.getLobby(code);
          const lobby = rec && hydrate(rec);
          if (!lobby?.game) return fail('No game running.');
          // Streamed actions (brush strokes) save quietly and go straight to the other players.
          const event = lobby.game.stream?.(s.id, msg.action);
          if (event === null) return;
          if (event !== undefined) {
            await this.store.putLobby(dehydrate(lobby), { summary: summaryOf(lobby), deadline: deadlineOf(lobby, this.now()) });
            const others = lobby.playerIds.filter((id) => id !== s.id);
            await Promise.all(others.map((id) => this.bus.publish(sessionChannel(id), { t: 'event', event })));
            return;
          }
          const error = lobby.game.handle(s.id, msg.action, { now: this.now(), isHost: lobby.hostId === s.id });
          if (error) fail(error);
          await this.commit(lobby);
        });
        return;
      }
      case 'getLeaderboard': {
        const [players, recent] = await Promise.all([this.store.allPlayers(), this.store.recentMatches(RECENT_MATCHES)]);
        conn.send({ type: 'leaderboard', board: standings(players, [...GAMES.keys()], recent) });
        return;
      }
    }
  }

  // ---- lobby helpers -------------------------------------------------------

  /**
   * Runs `change` on a lobby under its lock, then saves and announces the result.
   * `change` returns false to leave the lobby untouched. Resolves false when the lobby is gone or untouched.
   */
  private mutateLobby(code: string, change: (lobby: Lobby) => boolean | void): Promise<boolean> {
    return this.store.locked([code], async () => {
      const rec = await this.store.getLobby(code);
      const lobby = rec && hydrate(rec);
      if (!lobby || change(lobby) === false) return false;
      await this.commit(lobby);
      return true;
    });
  }

  /** Saves a lobby, then tells every instance holding one of its players. */
  private async commit(lobby: Lobby) {
    if (lobby.matchId && lobby.game?.isOver()) await this.recordMatch(lobby);
    const summary = summaryOf(lobby);
    const listed = summary ? JSON.stringify(summary) : null;
    const listChanged = listed !== lobby.listed;
    lobby.listed = listed;
    await this.store.putLobby(dehydrate(lobby), { summary, deadline: deadlineOf(lobby, this.now()) });
    await Promise.all([
      ...lobby.playerIds.map((id) => this.bus.publish(sessionChannel(id), { t: 'lobby', code: lobby.code })),
      listChanged ? this.bus.publish('lobbies', { t: 'lobbies' }) : undefined,
    ]);
  }

  /**
   * Puts a finished game on the leaderboard. Must hold the lobby's lock. The match id makes this
   * happen once even if the lobby save after it fails; a leaderboard failure never stops the game.
   */
  private async recordMatch(lobby: Lobby) {
    const id = lobby.matchId!;
    lobby.matchId = null;
    const result = lobby.game?.outcome();
    if (!result) return;
    const leftIds = new Set(result.entries.map((e) => e.id).filter((pid) => !lobby.playerIds.includes(pid)));
    try {
      lobby.lastMatch = await this.store.locked([BOARD_LOCK], async () => {
        if (await this.store.hasMatch(id)) return null;
        const at = this.now();
        const input = { id, gameId: lobby.def.info.id, modeId: lobby.modeId, at, result, leftIds };
        const keys = result.entries.map((e) => playerKey(e.name));
        const known = new Map<string, PlayerRecord>();
        (await this.store.getPlayers(keys)).forEach((p) => p && known.set(p.key, p));
        const { match, players } = rateMatch(input, known);
        await this.store.saveMatch(match, players);
        return match;
      });
    } catch (err) {
      logError(err);
    }
  }

  private async deleteLobby(lobby: Lobby) {
    await this.store.deleteLobby(lobby.code);
    if (lobby.listed) await this.bus.publish('lobbies', { t: 'lobbies' });
  }

  /** Takes a player out of their lobby. Must hold the lobby's lock. */
  private async leaveLocked(s: SessionRec, kicked = false) {
    const code = s.lobbyCode;
    s.lobbyCode = null;
    await this.store.putSession(s);
    await this.bus.publish(sessionChannel(s.id), { t: 'session', kicked });
    const rec = code ? await this.store.getLobby(code) : null;
    const lobby = rec && hydrate(rec);
    if (!lobby) return;
    if (removePlayer(lobby, s.id, this.now())) await this.commit(lobby);
    else await this.deleteLobby(lobby);
  }

  private async leave(s: SessionRec, kicked = false) {
    if (!s.lobbyCode) return;
    await this.store.locked([s.lobbyCode], () => this.leaveLocked(s, kicked));
  }

  private newCode() {
    return Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
  }

  // ---- delivery to this instance's connections -----------------------------

  private onBus(channel: string, msg: BusMessage) {
    const run = (p: Promise<void>) => void p.catch(logError);
    if (msg.t === 'lobbies') return run(this.sendLobbyList());
    const sessionId = channel.slice('session:'.length);
    if (msg.t === 'session') return run(this.syncSession(sessionId, msg.kicked));
    if (msg.t === 'event') {
      for (const conn of this.local.get(sessionId)?.conns.keys() ?? []) conn.send({ type: 'gameEvent', event: msg.event });
      return;
    }
    // Several players of one lobby on this instance each get the same message; load the lobby once.
    this.dirtyLobbies.add(msg.code);
    if (this.dirtyLobbies.size === 1) queueMicrotask(() => run(this.flushLobbies()));
  }

  private async flushLobbies() {
    const codes = [...this.dirtyLobbies];
    this.dirtyLobbies.clear();
    await Promise.all(codes.map((code) => this.deliverLobby(code)));
  }

  private async deliverLobby(code: string) {
    const rec = await this.store.getLobby(code);
    const lobby = rec && hydrate(rec);
    if (!lobby) return;
    const serverNow = this.now();
    for (const id of lobby.playerIds) {
      const entry = this.local.get(id);
      if (!entry) continue;
      const msg: ServerMessage = { type: 'lobby', lobby: stateFor(lobby, id), serverNow };
      for (const conn of entry.conns.keys()) conn.send(msg);
    }
  }

  /** Re-sends what one session should see: its lobby, or the lobby browser if it has none. */
  private async syncSession(sessionId: string, kicked?: boolean) {
    const entry = this.local.get(sessionId);
    if (!entry) return;
    const s = await this.store.getSession(sessionId);
    if (kicked) for (const conn of entry.conns.keys()) conn.send({ type: 'kicked' });
    if (s?.lobbyCode) return this.deliverLobby(s.lobbyCode);
    const lobbies = await this.store.listPublic();
    for (const conn of entry.conns.keys()) {
      conn.send({ type: 'lobby', lobby: null, serverNow: this.now() });
      conn.send({ type: 'lobbies', lobbies });
    }
  }

  /** Keeps the lobby browser live for everyone on this instance who isn't in a lobby. */
  private async sendLobbyList() {
    if (this.local.size === 0) return;
    const [lobbies, sessions] = await Promise.all([
      this.store.listPublic(),
      Promise.all([...this.local].map(async ([id, e]) => ({ e, s: await this.store.getSession(id) }))),
    ]);
    for (const { e, s } of sessions) {
      if (s?.lobbyCode) continue;
      for (const conn of e.conns.keys()) conn.send({ type: 'lobbies', lobbies });
    }
  }
}

function logError(err: unknown) {
  console.error('[hub]', err);
}
