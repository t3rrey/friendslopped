import type { LobbySummary, MatchRecord } from '@friendslopped/shared';
import type { PlayerRecord } from '../leaderboard.ts';

/** A player's identity. Survives reconnects, and lives as long as the browser tab keeps its token. */
export interface SessionRec {
  id: string;
  token: string;
  name: string;
  lobbyCode: string | null;
  /** Last lobby this session belonged to while a game was running, so timed-out players auto-rejoin. */
  lastLobbyCode?: string | null;
}

/** A lobby as stored: plain JSON. `game` is the engine's snapshot. */
export interface LobbyRec {
  code: string;
  name: string;
  gameId: string;
  modeId: string;
  hostId: string;
  isPrivate: boolean;
  playerIds: string[];
  names: Record<string, string>;
  colors: Record<string, number>;
  connected: Record<string, boolean>;
  /** When each disconnected player was last seen; they're dropped after a grace period. */
  awaySince: Record<string, number>;
  /** Players who timed out or left mid-game (not kicked) and can still reclaim their seat. */
  dropped?: Record<string, { name: string; color: number }>;
  config: unknown;
  game: unknown | null;
  /** Set while a game runs, so its result is recorded on the leaderboard exactly once. */
  matchId: string | null;
  /** The last finished game's leaderboard result, shown until the next game starts. */
  lastMatch: MatchRecord | null;
  /** The summary last shown in the lobby browser, so we only refresh it when it changes. */
  listed: string | null;
}

export interface LobbyIndex {
  /** Shown in the lobby browser, or null for private lobbies. */
  summary: LobbySummary | null;
  /** When housekeeping must next look at this lobby (game timers, abandoned players). */
  deadline: number;
}

export type BusMessage =
  /** The lobby changed: everyone in it should be sent a fresh view. */
  | { t: 'lobby'; code: string }
  /** This session's own state changed (joined, left, kicked): recompute what it sees. */
  | { t: 'session'; kicked?: boolean }
  /** The public lobby list changed. */
  | { t: 'lobbies' }
  /** A game event (like a brush stroke) for this session, sent without a fresh lobby view. */
  | { t: 'event'; event: unknown };

/**
 * Shared state for every server instance. Nothing here may be cached by the Hub,
 * because another instance can change it at any time.
 */
export interface Store {
  getSessionByToken(token: string): Promise<SessionRec | null>;
  getSession(id: string): Promise<SessionRec | null>;
  putSession(rec: SessionRec): Promise<void>;

  /** Runs `fn` while holding the locks for these lobby codes. Reads and writes of a lobby belong inside one. */
  locked<T>(codes: string[], fn: () => Promise<T>): Promise<T>;
  getLobby(code: string): Promise<LobbyRec | null>;
  putLobby(rec: LobbyRec, index: LobbyIndex): Promise<void>;
  /** Moves a lobby's next housekeeping time without rewriting it. */
  schedule(code: string, deadline: number): Promise<void>;
  deleteLobby(code: string): Promise<void>;
  listPublic(): Promise<LobbySummary[]>;
  /** Lobbies whose deadline has passed. */
  dueLobbies(now: number, limit: number): Promise<string[]>;

  /** A connection holds a lease while it's open. A session is present while any lease is unexpired. */
  touch(leases: { sessionId: string; connId: string }[], expiresAt: number): Promise<void>;
  drop(sessionId: string, connId: string): Promise<void>;
  isPresent(sessionIds: string[], now: number): Promise<boolean[]>;

  // The leaderboard is kept forever, unlike sessions and lobbies. Writes belong inside locked([BOARD_LOCK]).
  getPlayers(keys: string[]): Promise<(PlayerRecord | null)[]>;
  allPlayers(): Promise<PlayerRecord[]>;
  hasMatch(id: string): Promise<boolean>;
  /** Saves a rated match along with its players' new records. */
  saveMatch(match: MatchRecord, players: PlayerRecord[]): Promise<void>;
  /** Newest first. */
  recentMatches(limit: number): Promise<MatchRecord[]>;
}

/** Lock name that guards leaderboard writes. Lobby codes are 4 letters, so it can't clash. */
export const BOARD_LOCK = '~leaderboard';
/** How many finished matches the store keeps for match history. */
export const MATCHES_KEPT = 100;

/** Pub/sub between instances. Every instance, including the publisher, receives each message it subscribed to. */
export interface Bus {
  publish(channel: string, msg: BusMessage): Promise<void>;
  subscribe(channel: string): Promise<void>;
  unsubscribe(channel: string): Promise<void>;
  onMessage(handler: (channel: string, msg: BusMessage) => void): void;
}

export interface Backend {
  store: Store;
  /** One bus per server instance. */
  bus(): Bus;
  /** Closes connections, for tests and clean shutdown. */
  close(): Promise<void>;
}
