import type { GameInfo, GameResult } from '@friendslopped/shared';

export interface GameContext {
  now: number;
  isHost: boolean;
}

/** A running match. Lobbies talk to every game through this interface. */
export interface GameInstance {
  handle(playerId: string, action: unknown, ctx: GameContext): string | null;
  /**
   * Optional fast path for high-frequency actions like brush strokes. Return an
   * event to relay to the other players instead of re-sending the whole lobby,
   * null to drop the action, or undefined to fall back to `handle`.
   */
  stream?(playerId: string, action: unknown): unknown;
  /** Advance timers; returns true if anything changed. */
  tick(now: number): boolean;
  view(playerId: string): unknown;
  playerLeft(playerId: string, now: number): void;
  /** Brings back a player who previously left/timed out, if they still have a seat in this match. */
  playerRejoined(playerId: string): boolean;
  isOver(): boolean;
  /** Who finished where, for the leaderboard. Null until the game is over. */
  outcome(): GameResult | null;
  /** When tick() next has something to do, or null when the game needs no timer. */
  deadline(): number | null;
  /** Plain JSON, so lobbies can live in a shared store instead of one process. */
  snapshot(): unknown;
}

export interface GameDefinition<Config = unknown> {
  info: GameInfo;
  defaultConfig(): Config;
  normalizeConfig(raw: unknown, prev: Config): Config;
  /** Why the game can't start with this config/player count, or null. */
  startError(config: Config, playerCount: number, modeId: string): string | null;
  create(opts: { players: { id: string; name: string }[]; config: Config; modeId: string; now: number }): GameInstance;
  restore(snapshot: unknown): GameInstance;
}
