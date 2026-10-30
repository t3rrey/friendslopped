import {
  playerKey,
  type GameBoard,
  type GameResult,
  type GameStanding,
  type LeaderboardData,
  type MatchPlayer,
  type MatchRecord,
  type OverallStanding,
} from '@friendslopped/shared';

export const START_RATING = 1000;
/** Most a rating can move in one game. */
export const K = 32;
/** Games a player needs before they're ranked in a game. */
export const MIN_GAMES = 3;
/** Championship points for each place on a game's board; the overall winner has the most. */
export const POINTS = [10, 6, 4, 3, 2, 1];

export interface GameStats {
  rating: number;
  peak: number;
  games: number;
  wins: number;
  bestScore: number | null;
  streak: number;
  bestStreak: number;
  lastPlayed: number;
}

/** Everything the leaderboard knows about one player, keyed by their name (see playerKey). */
export interface PlayerRecord {
  key: string;
  name: string;
  games: Record<string, GameStats>;
}

const fresh = (): GameStats => ({
  rating: START_RATING,
  peak: START_RATING,
  games: 0,
  wins: 0,
  bestScore: null,
  streak: 0,
  bestStreak: 0,
  lastPlayed: 0,
});

const expected = (rating: number, opponent: number) => 1 / (1 + 10 ** ((opponent - rating) / 400));
const tenths = (n: number) => Math.round(n * 10) / 10;

export interface MatchInput {
  id: string;
  gameId: string;
  modeId: string;
  at: number;
  result: GameResult;
  /** Players who left the lobby before the end (some engines can't tell). */
  leftIds: Set<string>;
}

/**
 * Rates a finished game with multiplayer Elo. Each player is compared with every opponent
 * (everyone in a free-for-all, the other team in team games): beating them scores 1, tying
 * 0.5, losing 0. The rating moves by K times the average of (score − expected score), so a
 * game is worth the same however many people played. Leavers forfeit and come last.
 */
export function rateMatch(input: MatchInput, known: Map<string, PlayerRecord>): { match: MatchRecord; players: PlayerRecord[] } {
  // Two players with the same name are one leaderboard player; keep the better finish.
  const byKey = new Map<string, (typeof input.result.entries)[number]>();
  for (const e of [...input.result.entries].sort((a, b) => a.place - b.place)) {
    const key = playerKey(e.name);
    if (key && !byKey.has(key)) byKey.set(key, { ...e, left: e.left || input.leftIds.has(e.id) });
  }
  const entries = [...byKey].map(([key, e]) => ({ key, ...e }));
  const lastPlace = Math.max(0, ...entries.filter((e) => !e.left).map((e) => e.place)) + 1;
  for (const e of entries) {
    if (!e.left) continue;
    e.place = lastPlace;
    e.won = false;
  }

  const before = new Map(entries.map((e) => [e.key, known.get(e.key)?.games[input.gameId] ?? fresh()]));
  let rated = false;
  const players: PlayerRecord[] = [];
  const results: MatchPlayer[] = entries.map((e) => {
    const stats = before.get(e.key)!;
    const opponents = entries.filter((o) => o !== e && (e.team === null || o.team !== e.team));
    let delta = 0;
    if (opponents.length) {
      rated = true;
      const total = opponents.reduce((sum, o) => {
        const actual = e.place < o.place ? 1 : e.place === o.place ? 0.5 : 0;
        return sum + actual - expected(stats.rating, before.get(o.key)!.rating);
      }, 0);
      delta = tenths((K * total) / opponents.length);
    }
    const rating = tenths(stats.rating + delta);
    const streak = e.won ? stats.streak + 1 : 0;
    const next: GameStats = {
      rating,
      peak: Math.max(stats.peak, rating),
      games: stats.games + 1,
      wins: stats.wins + (e.won ? 1 : 0),
      bestScore: e.score === null ? stats.bestScore : Math.max(stats.bestScore ?? -Infinity, e.score),
      streak,
      bestStreak: Math.max(stats.bestStreak, streak),
      lastPlayed: input.at,
    };
    const prev = known.get(e.key);
    players.push({ key: e.key, name: e.name, games: { ...prev?.games, [input.gameId]: next } });
    return { key: e.key, name: e.name, place: e.place, won: e.won, left: e.left, team: e.team, score: e.score, detail: e.detail, rating, delta };
  });

  results.sort((a, b) => a.place - b.place || b.delta - a.delta);
  return { match: { id: input.id, gameId: input.gameId, modeId: input.modeId, at: input.at, rated, players: results }, players };
}

/** Builds every board: each game's ranking by rating, and the overall championship across games. */
export function standings(players: PlayerRecord[], gameIds: string[], recent: MatchRecord[]): LeaderboardData {
  const games: GameBoard[] = gameIds.map((gameId) => {
    const rows: GameStanding[] = players.flatMap((p) => {
      const s = p.games[gameId];
      return s ? [{ key: p.key, name: p.name, rank: null, ...s }] : [];
    });
    const ranked = rows
      .filter((r) => r.games >= MIN_GAMES)
      .sort((a, b) => b.rating - a.rating || b.wins - a.wins || a.name.localeCompare(b.name));
    ranked.forEach((r, i) => (r.rank = i + 1));
    const provisional = rows
      .filter((r) => r.games < MIN_GAMES)
      .sort((a, b) => b.games - a.games || b.rating - a.rating || a.name.localeCompare(b.name));
    return { gameId, rows: [...ranked, ...provisional] };
  });

  const overall: OverallStanding[] = players
    .map((p) => {
      const ranks: Record<string, number> = {};
      for (const board of games) {
        const rank = board.rows.find((r) => r.key === p.key)?.rank;
        if (rank) ranks[board.gameId] = rank;
      }
      const stats = Object.values(p.games);
      return {
        key: p.key,
        name: p.name,
        rank: 0,
        points: Object.values(ranks).reduce((sum, r) => sum + (POINTS[r - 1] ?? 0), 0),
        crowns: Object.values(ranks).filter((r) => r === 1).length,
        wins: stats.reduce((sum, s) => sum + s.wins, 0),
        games: stats.reduce((sum, s) => sum + s.games, 0),
        ranks,
      };
    })
    .filter((o) => o.games > 0);
  const better = (a: OverallStanding, b: OverallStanding) => b.points - a.points || b.crowns - a.crowns || b.wins - a.wins;
  overall.sort((a, b) => better(a, b) || b.games - a.games || a.name.localeCompare(b.name));
  // Equal points, crowns and wins share a rank.
  overall.forEach((o, i) => (o.rank = i > 0 && better(overall[i - 1]!, o) === 0 ? overall[i - 1]!.rank : i + 1));

  return { overall, games, recent, minGames: MIN_GAMES };
}
