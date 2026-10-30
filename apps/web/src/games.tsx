import type { ComponentType, ReactNode } from 'react';
import type { LobbyState } from '@friendslopped/shared';
import { FrenchToastGame } from './frenchtoast/FrenchToastGame.tsx';
import { FrenchToastLobby } from './frenchtoast/FrenchToastLobby.tsx';
import { FrenchToastRules, FrenchToastSettings } from './frenchtoast/FrenchToastSettings.tsx';
import { DoodleGame } from './doodle/DoodleGame.tsx';
import { DoodleLobby } from './doodle/DoodleLobby.tsx';
import { DoodleRules, DoodleSettings } from './doodle/DoodleSettings.tsx';
import { MafiaGame } from './mafia/MafiaGame.tsx';
import { MafiaRules, MafiaSettings } from './mafia/MafiaSettings.tsx';
import { TunedInGame } from './tunedin/TunedInGame.tsx';
import { TunedInLobby } from './tunedin/TunedInLobby.tsx';
import { TunedInRules, TunedInSettings } from './tunedin/TunedInSettings.tsx';

export interface ClientGame {
  /** Visual style: N64 cartridge-era, GameCube disc-era, French Toast's pixel-art breakfast planet, or Wii Menu. */
  theme: 'n64' | 'cube' | 'toast' | 'wii';
  icon: ReactNode;
  labelArt: string;
  Settings: ComponentType<{ lobby: LobbyState; editable: boolean }>;
  Rules?: ComponentType<{ lobby: LobbyState }>;
  Game: ComponentType<{ lobby: LobbyState }>;
  /** Replaces the shared lobby room screen. */
  Lobby?: ComponentType<{ lobby: LobbyState }>;
}

// Client half of the game registry (server half lives in apps/server/src/games).
export const CLIENT_GAMES: Record<string, ClientGame> = {
  mafia: {
    theme: 'n64',
    icon: '☾',
    labelArt: 'radial-gradient(circle at 70% 30%, #ffe9a8 0 14%, transparent 15%), linear-gradient(180deg, #1a1f6b, #5b1030)',
    Settings: MafiaSettings,
    Rules: MafiaRules,
    Game: MafiaGame,
  },
  tunedin: {
    theme: 'cube',
    icon: '◠',
    labelArt: 'conic-gradient(from -90deg at 50% 100%, #ffc20e 0 25deg, #00a651 25deg 50deg, #e4202e 50deg 70deg, #00a651 70deg 95deg, #ffc20e 95deg 120deg, #2a5db0 120deg 180deg, transparent 180deg), linear-gradient(180deg, #2a5db0, #12205a)',
    Settings: TunedInSettings,
    Rules: TunedInRules,
    Game: TunedInGame,
    Lobby: TunedInLobby,
  },
  frenchtoast: {
    theme: 'toast',
    icon: '🍞',
    labelArt: 'radial-gradient(circle at 50% 120%, #ff8a2a 0 30%, transparent 31%), repeating-conic-gradient(from 0deg at 50% 50%, #ff7aa2 0 25%, #fff4dc 0 50%) 0 0 / 22px 22px',
    Settings: FrenchToastSettings,
    Rules: FrenchToastRules,
    Game: FrenchToastGame,
    Lobby: FrenchToastLobby,
  },
  doodle: {
    theme: 'wii',
    icon: '✎',
    labelArt: 'repeating-linear-gradient(0deg, rgba(0, 0, 0, 0.04) 0 1px, transparent 1px 4px), linear-gradient(180deg, #ffffff, #e6eef3)',
    Settings: DoodleSettings,
    Rules: DoodleRules,
    Game: DoodleGame,
    Lobby: DoodleLobby,
  },
};
