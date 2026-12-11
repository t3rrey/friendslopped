import type { LobbyState, LobbySummary } from '@friendslopped/shared';
import { GAMES } from './games/index.ts';
import type { GameDefinition, GameInstance } from './games/types.ts';
import type { LobbyRec } from './store/types.ts';

/** A lobby loaded from the store, with its game running again. Only valid inside the lobby's lock. */
export interface Lobby extends Omit<LobbyRec, 'game' | 'gameId' | 'dropped'> {
  def: GameDefinition;
  game: GameInstance | null;
  dropped: Record<string, { name: string; color: number }>;
}

export const COLOR_COUNT = 12;
/** How often housekeeping looks at a lobby even when no game timer is due. */
export const HOUSEKEEP_MS = 10_000;

export function hydrate(rec: LobbyRec): Lobby | null {
  const def = GAMES.get(rec.gameId);
  if (!def) return null;
  const { game, gameId: _, ...rest } = rec;
  // Lobbies saved before the leaderboard or seat-rejoin existed may lack optional fields.
  return {
    ...rest,
    def,
    game: game ? def.restore(game) : null,
    matchId: rec.matchId ?? null,
    lastMatch: rec.lastMatch ?? null,
    dropped: rec.dropped ?? {},
  };
}

export function dehydrate(lobby: Lobby): LobbyRec {
  const { def, game, ...rest } = lobby;
  return { ...rest, gameId: def.info.id, game: game ? game.snapshot() : null };
}

export function startError(lobby: Lobby) {
  return lobby.def.startError(lobby.config, lobby.playerIds.length, lobby.modeId);
}

export function stateFor(lobby: Lobby, viewerId: string): LobbyState {
  return {
    code: lobby.code,
    name: lobby.name,
    gameId: lobby.def.info.id,
    modeId: lobby.modeId,
    hostId: lobby.hostId,
    isPrivate: lobby.isPrivate,
    status: lobby.game ? 'playing' : 'waiting',
    maxPlayers: lobby.def.info.maxPlayers,
    players: lobby.playerIds.map((id) => ({
      id,
      name: lobby.names[id] ?? '?',
      color: lobby.colors[id] ?? 0,
      connected: lobby.connected[id] ?? false,
      isHost: id === lobby.hostId,
    })),
    config: lobby.config,
    startError: startError(lobby),
    game: lobby.game ? lobby.game.view(viewerId) : null,
    lastMatch: lobby.lastMatch,
  };
}

export function summaryOf(lobby: Lobby): LobbySummary | null {
  if (lobby.isPrivate) return null;
  const rejoinableNames = [
    ...lobby.playerIds.filter((id) => lobby.connected[id] === false).map((id) => lobby.names[id] ?? '?'),
    ...(lobby.game
      ? Object.entries(lobby.dropped)
          .filter(([id]) => !lobby.playerIds.includes(id))
          .map(([, info]) => info.name)
      : []),
  ];
  return {
    code: lobby.code,
    name: lobby.name,
    gameId: lobby.def.info.id,
    modeId: lobby.modeId,
    hostName: lobby.names[lobby.hostId] ?? '?',
    playerCount: lobby.playerIds.length,
    maxPlayers: lobby.def.info.maxPlayers,
    status: lobby.game ? 'playing' : 'waiting',
    ...(rejoinableNames.length ? { rejoinableNames } : {}),
  };
}

export function deadlineOf(lobby: Lobby, now: number) {
  return Math.min(lobby.game?.deadline() ?? Infinity, now + HOUSEKEEP_MS);
}

export function addPlayer(lobby: Lobby, id: string, name: string) {
  lobby.playerIds.push(id);
  lobby.names[id] = name;
  lobby.connected[id] = true;
  delete lobby.awaySince[id];
  const used = new Set(Object.values(lobby.colors));
  let color = 0;
  while (used.has(color) && color < COLOR_COUNT) color++;
  lobby.colors[id] = color % COLOR_COUNT;
}

/** Removes a player and hands the host role on if needed. Returns false when nobody is left. */
export function removePlayer(lobby: Lobby, id: string, now: number, opts?: { keepSeat?: boolean }) {
  if (opts?.keepSeat && lobby.game && lobby.playerIds.includes(id)) {
    lobby.dropped[id] = { name: lobby.names[id] ?? '?', color: lobby.colors[id] ?? 0 };
  }
  lobby.playerIds = lobby.playerIds.filter((p) => p !== id);
  delete lobby.names[id];
  delete lobby.colors[id];
  delete lobby.connected[id];
  delete lobby.awaySince[id];
  lobby.game?.playerLeft(id, now);
  if (lobby.playerIds.length === 0) return false;
  if (lobby.hostId === id) lobby.hostId = lobby.playerIds.find((p) => lobby.connected[p]) ?? lobby.playerIds[0]!;
  return true;
}

/** Restores a previously dropped player back into their seat in an active game. */
export function restorePlayer(lobby: Lobby, id: string): boolean {
  if (lobby.playerIds.includes(id)) {
    lobby.connected[id] = true;
    delete lobby.awaySince[id];
    delete lobby.dropped[id];
    return true;
  }
  const seat = lobby.dropped[id];
  if (!seat || !lobby.game) return false;
  if (!lobby.game.playerRejoined(id)) return false;
  delete lobby.dropped[id];
  lobby.playerIds.push(id);
  lobby.names[id] = seat.name;
  lobby.colors[id] = seat.color;
  lobby.connected[id] = true;
  delete lobby.awaySince[id];
  return true;
}
