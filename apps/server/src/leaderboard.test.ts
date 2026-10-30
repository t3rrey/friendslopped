import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameResult, ResultEntry } from '@friendslopped/shared';
import { K, MIN_GAMES, rateMatch, standings, START_RATING, type PlayerRecord } from './leaderboard.ts';

const entry = (name: string, place: number, more: Partial<ResultEntry> = {}): ResultEntry => ({
  id: name,
  name,
  place,
  won: place === 1,
  team: null,
  score: null,
  detail: null,
  left: false,
  ...more,
});

let seq = 0;
/** Rates a match against `board` and saves the result into it, like the store would. */
function play(board: Map<string, PlayerRecord>, gameId: string, entries: ResultEntry[], leftIds: string[] = []) {
  const result: GameResult = { entries };
  const out = rateMatch({ id: `m${++seq}`, gameId, modeId: 'x', at: seq, result, leftIds: new Set(leftIds) }, board);
  for (const p of out.players) board.set(p.key, p);
  return out.match;
}

const delta = (match: ReturnType<typeof play>, name: string) => match.players.find((p) => p.name === name)!.delta;

test('free-for-all: winners gain, losers lose, and the total is about zero', () => {
  const board = new Map<string, PlayerRecord>();
  const m = play(board, 'doodle', [entry('Ann', 1), entry('Bob', 2), entry('Cat', 3)]);
  assert.equal(m.rated, true);
  assert.equal(delta(m, 'Ann'), K / 2);
  assert.equal(delta(m, 'Bob'), 0);
  assert.equal(delta(m, 'Cat'), -K / 2);
  assert.equal(board.get('ann')!.games.doodle!.rating, START_RATING + K / 2);
  assert.equal(board.get('ann')!.games.doodle!.wins, 1);
  assert.equal(board.get('bob')!.games.doodle!.streak, 0);
});

test('ties share the points', () => {
  const board = new Map<string, PlayerRecord>();
  const m = play(board, 'doodle', [entry('Ann', 1), entry('Bob', 1), entry('Cat', 3)]);
  assert.equal(delta(m, 'Ann'), delta(m, 'Bob'));
  assert.ok(delta(m, 'Ann') > 0);
});

test('team games only compare players with the other team', () => {
  const board = new Map<string, PlayerRecord>();
  const m = play(board, 'mafia', [
    entry('K1', 1, { team: 'killers' }),
    entry('T1', 2, { team: 'town', won: false }),
    entry('T2', 2, { team: 'town', won: false }),
    entry('T3', 2, { team: 'town', won: false }),
  ]);
  // Every player faced only equal-rated opponents they all beat (or lost to), so the swing is the same size.
  assert.equal(delta(m, 'K1'), K / 2);
  for (const t of ['T1', 'T2', 'T3']) assert.equal(delta(m, t), -K / 2);
});

test('co-op games count but move no ratings', () => {
  const board = new Map<string, PlayerRecord>();
  const m = play(board, 'frenchtoast', [entry('Ann', 1, { team: 'Crew', score: 9 }), entry('Bob', 1, { team: 'Crew', score: 9 })]);
  assert.equal(m.rated, false);
  assert.equal(delta(m, 'Ann'), 0);
  assert.equal(board.get('ann')!.games.frenchtoast!.games, 1);
  assert.equal(board.get('ann')!.games.frenchtoast!.bestScore, 9);
});

test('leavers forfeit, even ones the engine still placed first', () => {
  const board = new Map<string, PlayerRecord>();
  const m = play(board, 'mafia', [
    entry('K1', 1, { team: 'killers' }),
    entry('K2', 1, { team: 'killers' }),
    entry('T1', 2, { team: 'town', won: false }),
  ], ['K2']);
  const k2 = m.players.find((p) => p.name === 'K2')!;
  assert.equal(k2.left, true);
  assert.equal(k2.won, false);
  assert.equal(k2.place, 3);
  assert.ok(k2.delta < 0);
  assert.equal(board.get('k2')!.games.mafia!.wins, 0);
});

test('players are matched by name, ignoring case and spacing', () => {
  const board = new Map<string, PlayerRecord>();
  play(board, 'doodle', [entry('Ann', 1), entry('Bob', 2)]);
  play(board, 'doodle', [entry(' ann ', 1), entry('BOB', 2)]);
  assert.equal(board.size, 2);
  assert.equal(board.get('ann')!.games.doodle!.games, 2);
  assert.equal(board.get('ann')!.games.doodle!.streak, 2);
  assert.equal(board.get('ann')!.name, ' ann ');
});

test('upsets are worth more than expected wins', () => {
  const board = new Map<string, PlayerRecord>();
  for (let i = 0; i < 5; i++) play(board, 'doodle', [entry('Pro', 1), entry('Noob', 2)]);
  const expectedWin = play(board, 'doodle', [entry('Pro', 1), entry('Noob', 2)]);
  const upset = play(board, 'doodle', [entry('Noob', 1), entry('Pro', 2)]);
  assert.ok(delta(upset, 'Noob') > delta(expectedWin, 'Pro'));
});

test('boards rank players by rating once they have played enough, and the overall champion wins the most points', () => {
  const board = new Map<string, PlayerRecord>();
  for (let i = 0; i < MIN_GAMES; i++) {
    play(board, 'doodle', [entry('Ann', 1), entry('Bob', 2), entry('Cat', 3)]);
    play(board, 'tunedin', [entry('Bob', 1), entry('Cat', 2), entry('Ann', 3)]);
    play(board, 'mafia', [entry('Bob', 1, { team: 'k' }), entry('Ann', 2, { team: 't', won: false }), entry('Cat', 2, { team: 't', won: false })]);
  }
  play(board, 'doodle', [entry('Newbie', 1), entry('Ann', 2)]);

  const data = standings([...board.values()], ['mafia', 'tunedin', 'doodle', 'frenchtoast'], []);
  const doodle = data.games.find((g) => g.gameId === 'doodle')!;
  assert.deepEqual(doodle.rows.map((r) => [r.name, r.rank]), [['Ann', 1], ['Bob', 2], ['Cat', 3], ['Newbie', null]]);
  assert.equal(data.games.find((g) => g.gameId === 'frenchtoast')!.rows.length, 0);

  // Bob: 1st in Tuned In and Mafia (10 + 10) + 2nd in Doodle (6) = 26.
  const [first] = data.overall;
  assert.equal(first!.name, 'Bob');
  assert.equal(first!.points, 26);
  assert.equal(first!.crowns, 2);
  assert.deepEqual(first!.ranks, { mafia: 1, tunedin: 1, doodle: 2 });
  assert.equal(data.overall.find((o) => o.name === 'Newbie')!.points, 0);
});
