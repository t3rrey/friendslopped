import {
  DEFAULT_CONFIG,
  MafiaGame,
  MAX_PLAYERS,
  MIN_PLAYERS,
  MODES,
  normalizeConfig,
  validateConfig,
  type MafiaConfig,
} from '@friendslopped/mafia';
import * as frenchToast from '@friendslopped/frenchtoast';
import * as doodle from '@friendslopped/doodle';
import * as tunedIn from '@friendslopped/tunedin';
import type { GameResult } from '@friendslopped/shared';
import type { GameDefinition, GameInstance } from './types.ts';

interface Engine {
  handle(playerId: string, action: any, ctx: { now: number; isHost: boolean }): string | null;
  tick(now: number): boolean;
  view(playerId: string): unknown;
  playerLeft(playerId: string, now: number): void;
  playerRejoined(playerId: string): boolean;
  isOver(): boolean;
  outcome(): GameResult | null;
  snapshot(): unknown;
  phaseEndsAt: number;
}

/** Every engine exposes the same shape; this adapts one to the lobby-facing GameInstance. */
function wrap(game: Engine): GameInstance {
  return {
    handle: (id, action, ctx) => game.handle(id, action, ctx),
    tick: (now) => game.tick(now),
    view: (id) => game.view(id),
    playerLeft: (id, now) => game.playerLeft(id, now),
    playerRejoined: (id) => game.playerRejoined(id),
    isOver: () => game.isOver(),
    outcome: () => game.outcome(),
    deadline: () => (game.isOver() ? null : game.phaseEndsAt),
    snapshot: () => game.snapshot(),
  };
}

const mafia: GameDefinition<MafiaConfig> = {
  info: {
    id: 'mafia',
    name: 'Mafia',
    tagline: 'Killers hide among the village. Find them before nightfall.',
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    modes: MODES.map(({ id, name, description }) => ({ id, name, description })),
  },
  defaultConfig: () => ({ ...DEFAULT_CONFIG }),
  normalizeConfig: (raw, prev) => normalizeConfig(raw, prev),
  startError: validateConfig,
  create: (opts) => wrap(new MafiaGame(opts)),
  restore: (data) => wrap(MafiaGame.restore(data)),
};

const tunedInGame: GameDefinition<tunedIn.DialConfig> = {
  info: {
    id: 'tunedin',
    name: 'Tuned In',
    tagline: 'One clue, one dial. How well does your crew read your mind?',
    minPlayers: tunedIn.MIN_PLAYERS.party,
    maxPlayers: tunedIn.MAX_PLAYERS,
    modes: tunedIn.MODES.map(({ id, name, description }) => ({ id, name, description })),
  },
  defaultConfig: () => ({ ...tunedIn.DEFAULT_CONFIG }),
  normalizeConfig: (raw, prev) => tunedIn.normalizeConfig(raw, prev),
  startError: tunedIn.validateConfig,
  create: (opts) => wrap(new tunedIn.TunedInGame(opts)),
  restore: (data) => wrap(tunedIn.TunedInGame.restore(data)),
};

const frenchToastGame: GameDefinition<frenchToast.ToastConfig> = {
  info: {
    id: 'frenchtoast',
    name: 'French Toast',
    tagline: 'An Alien who only speaks by comparison. Is it closer than French Toast?',
    minPlayers: frenchToast.MIN_PLAYERS.coop,
    maxPlayers: frenchToast.MAX_PLAYERS,
    modes: frenchToast.MODES.map(({ id, name, description }) => ({ id, name, description })),
  },
  defaultConfig: () => ({ ...frenchToast.DEFAULT_CONFIG }),
  normalizeConfig: (raw, prev) => frenchToast.normalizeConfig(raw, prev),
  startError: frenchToast.validateConfig,
  create: (opts) => wrap(new frenchToast.FrenchToastGame(opts)),
  restore: (data) => wrap(frenchToast.FrenchToastGame.restore(data)),
};

/** Doodle also streams brush strokes, and reveals hints between phase changes. */
function wrapDoodle(game: doodle.DoodleGame): GameInstance {
  return { ...wrap(game), stream: (id, action) => game.stream(id, action), deadline: () => game.deadline() };
}

const doodleGame: GameDefinition<doodle.DoodleConfig> = {
  info: {
    id: 'doodle',
    name: 'Doodle Channel',
    tagline: 'One draws, everyone guesses. Quick hands, quicker typing.',
    minPlayers: doodle.MIN_PLAYERS,
    maxPlayers: doodle.MAX_PLAYERS,
    modes: doodle.MODES.map(({ id, name, description }) => ({ id, name, description })),
  },
  defaultConfig: () => ({ ...doodle.DEFAULT_CONFIG }),
  normalizeConfig: (raw, prev) => doodle.normalizeConfig(raw, prev),
  startError: doodle.validateConfig,
  create: (opts) => wrapDoodle(new doodle.DoodleGame(opts)),
  restore: (data) => wrapDoodle(doodle.DoodleGame.restore(data)),
};

// Register new games here; lobbies, browsing and hosting work for all of them.
export const GAMES = new Map<string, GameDefinition<any>>([
  [mafia.info.id, mafia],
  [tunedInGame.info.id, tunedInGame],
  [frenchToastGame.info.id, frenchToastGame],
  [doodleGame.info.id, doodleGame],
]);
