// Leaderboard types shared by the engines (which report results), the server (which rates them)
// and the client (which shows the boards).

/** One player's finish, as an engine reports it at game over. */
export interface ResultEntry {
  id: string;
  name: string;
  /** 1 is best; equal places are ties. */
  place: number;
  won: boolean;
  /** Players are only rated against other teams. Null means everyone is an opponent (free-for-all). */
  team: string | null;
  /** Free-for-all points (or the crew's score in co-op), for "best score". Null when it means nothing. */
  score: number | null;
  /** A short note for match history, like "Killer" or "3 words cracked". */
  detail: string | null;
  /** Left before the end. Leavers forfeit: last place, no win. */
  left: boolean;
}

export interface GameResult {
  entries: ResultEntry[];
}

/** Competition ranking ("1224"): equal scores share a place. */
export function placesByScore(scores: number[]): number[] {
  return scores.map((s) => 1 + scores.filter((o) => o > s).length);
}

/** Players are tracked across sessions by name, so "Lachlan" and "lachlan " are one player. */
export function playerKey(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

export interface MatchPlayer {
  key: string;
  name: string;
  place: number;
  won: boolean;
  left: boolean;
  team: string | null;
  score: number | null;
  detail: string | null;
  /** Rating after this match, and how much it moved. */
  rating: number;
  delta: number;
}

export interface MatchRecord {
  id: string;
  gameId: string;
  modeId: string;
  at: number;
  /** False when nobody had an opponent (co-op), so no rating moved. */
  rated: boolean;
  players: MatchPlayer[];
}

export interface GameStanding {
  key: string;
  name: string;
  /** Null until the player has played enough games to be ranked. */
  rank: number | null;
  rating: number;
  peak: number;
  games: number;
  wins: number;
  bestScore: number | null;
  streak: number;
  bestStreak: number;
  lastPlayed: number;
}

export interface GameBoard {
  gameId: string;
  /** Ranked players first (by rating), then provisional ones. */
  rows: GameStanding[];
}

export interface OverallStanding {
  key: string;
  name: string;
  rank: number;
  /** Championship points from each game's ranking (1st 10, 2nd 6, 3rd 4, 4th 3, 5th 2, 6th 1). */
  points: number;
  /** Games this player is ranked #1 in. */
  crowns: number;
  wins: number;
  games: number;
  /** Rank in each game they're ranked in. */
  ranks: Record<string, number>;
}

export interface LeaderboardData {
  overall: OverallStanding[];
  games: GameBoard[];
  recent: MatchRecord[];
  /** Games a player needs before they're ranked in a game. */
  minGames: number;
}
