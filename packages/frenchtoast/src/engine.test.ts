import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, FrenchToastGame, isMatch, MAX_ROUNDS, normalizeConfig, START_GUESS } from './engine.ts';
import type { GuessEntry, ToastAction } from './types.ts';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));

function seeded(seed = 42) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function setup(n = 4, modeId = 'coop', config = DEFAULT_CONFIG) {
  let now = 1_000;
  const game = new FrenchToastGame({ players: players(n), config, modeId, now, random: seeded() });
  const act = (id: string, action: ToastAction, isHost = false) => game.handle(id, action, { now, isHost });
  const alien = () => game.view('p0').alienId;
  const earthling = () => game.view('p0').players.find((p) => !game.view('p0').alienIds.includes(p.id) && (game.view('p0').activeTeam === null || p.team === game.view('p0').activeTeam))!.id;
  const secret = () => game.view(alien()).secret!;
  const placeAndBegin = (slot?: number) => {
    const v = game.view(alien());
    const free = slot ?? v.track.findIndex((h) => !h);
    assert.equal(act(alien(), { type: 'placeHint', card: 0, slot: free }), null);
    assert.equal(act(alien(), { type: 'begin' }), null);
  };
  const lastGuess = () => game.view('p0').feed.filter((e): e is GuessEntry => e.kind === 'guess').at(-1)!;
  const tick = (ms: number) => {
    now += ms;
    game.tick(now);
  };
  return { game, act, alien, earthling, secret, placeAndBegin, lastGuess, tick };
}

test('matching ignores case, articles, punctuation and plurals', () => {
  assert.ok(isMatch('The Scissors!', 'scissors'));
  assert.ok(isMatch('a pancake', 'pancake'));
  assert.ok(isMatch('Pancakes', 'pancake'));
  assert.ok(isMatch('jelly-fish', 'jellyfish'));
  assert.ok(isMatch('butterflies', 'butterfly'));
  assert.ok(!isMatch('frog legs', 'frog'));
});

test('only the alien sees the secret and the hand', () => {
  const { game, alien } = setup();
  const a = alien();
  const other = ['p0', 'p1', 'p2', 'p3'].find((id) => id !== a)!;
  assert.ok(game.view(a).secret);
  assert.equal(game.view(a).hand!.length, 6);
  assert.equal(game.view(other).secret, null);
  assert.equal(game.view(other).hand, null);
});

test('the alien repeats closer guesses and the closest one otherwise', () => {
  const { game, act, alien, earthling, placeAndBegin, lastGuess } = setup();
  placeAndBegin();
  assert.equal(game.phase, 'guess');
  assert.equal(game.view('p0').closest.text, START_GUESS);

  const e = earthling();
  assert.equal(act(e, { type: 'guess', text: 'Frog' }), null);
  act(alien(), { type: 'judge', guessId: lastGuess().id, verdict: 'farther' });
  assert.equal(lastGuess().echo, START_GUESS);

  act(e, { type: 'guess', text: 'Scissors' });
  act(alien(), { type: 'judge', guessId: lastGuess().id, verdict: 'closer' });
  assert.equal(game.view('p0').closest.text, 'Scissors');

  act(e, { type: 'guess', text: 'Wrench' });
  act(alien(), { type: 'judge', guessId: lastGuess().id, verdict: 'farther' });
  assert.equal(lastGuess().echo, 'Scissors');

  // Corrections can go back to any earlier guess.
  const frog = game.view('p0').feed.find((f) => f.kind === 'guess' && f.text === 'Frog')!;
  assert.equal(act(alien(), { type: 'setClosest', guessId: frog.id }), null);
  assert.equal(game.view('p0').closest.text, 'Frog');
});

test('aliens cannot guess, duplicates are rejected and pending guesses are capped', () => {
  const { act, alien, earthling, placeAndBegin } = setup();
  placeAndBegin();
  assert.match(act(alien(), { type: 'guess', text: 'cat' })!, /repeat/);
  const e = earthling();
  assert.equal(act(e, { type: 'guess', text: 'zzq one' }), null);
  assert.match(act(e, { type: 'guess', text: 'ZZQ ONE' })!, /already/);
  assert.equal(act(e, { type: 'guess', text: 'zzq two' }), null);
  assert.match(act(e, { type: 'guess', text: 'zzq three' })!, /catch up/);
});

test('guessing the secret word ends the word and scores by round', () => {
  const { game, act, earthling, secret, placeAndBegin, tick } = setup(3, 'coop', { ...DEFAULT_CONFIG, words: 2 });
  placeAndBegin();
  tick(DEFAULT_CONFIG.roundSeconds * 1000); // round 1 times out
  assert.equal(game.phase, 'hint');
  assert.equal(game.round, 2);
  placeAndBegin();
  act(earthling(), { type: 'guess', text: secret().toUpperCase() });
  assert.equal(game.phase, 'reveal');
  const v = game.view('p0');
  assert.equal(v.result?.solved, true);
  assert.equal(v.result?.round, 2);
  assert.equal(v.crewScore, 5);
});

test('hints fill one slot per round and can be moved between rounds', () => {
  const { game, act, alien, placeAndBegin, tick } = setup();
  placeAndBegin(2);
  assert.match(act(alien(), { type: 'moveHint', from: 2, to: 0 })!, /between rounds/);
  tick(DEFAULT_CONFIG.roundSeconds * 1000);
  assert.match(act(alien(), { type: 'placeHint', card: 0, slot: 2 })!, /one hint/);
  assert.equal(act(alien(), { type: 'moveHint', from: 2, to: 5 }), null);
  assert.ok(game.view('p0').track[5]);
  assert.equal(act(alien(), { type: 'placeHint', card: 0, slot: 2 }), null);
  // Re-picking swaps the earlier card back into the hand.
  assert.equal(act(alien(), { type: 'placeHint', card: 0, slot: 3 }), null);
  assert.equal(game.view('p0').track[2], null);
  assert.equal(game.view(alien()).hand!.length, 5);
});

test('six missed rounds lose the word, then the alien rotates', () => {
  const { game, alien, placeAndBegin, tick } = setup(3, 'coop', { ...DEFAULT_CONFIG, words: 2 });
  const first = alien();
  for (let r = 0; r < MAX_ROUNDS; r++) {
    placeAndBegin();
    tick(DEFAULT_CONFIG.roundSeconds * 1000);
  }
  assert.equal(game.phase, 'reveal');
  assert.equal(game.view('p0').result?.solved, false);
  assert.ok(game.view('p0').track.every(Boolean));
  for (const id of ['p0', 'p1', 'p2']) game.handle(id, { type: 'ready' }, { now: 0, isHost: false });
  assert.equal(game.phase, 'hint');
  assert.notEqual(alien(), first);
});

test('teams alternate rounds and the other team can steal after round 6', () => {
  const { game, act, secret, placeAndBegin, tick } = setup(4, 'teams');
  const v0 = game.view('p0');
  assert.equal(v0.alienIds.length, 2);
  const opener = v0.activeTeam;
  placeAndBegin();
  // The waiting team can't guess.
  const waiting = v0.players.find((p) => p.team !== opener && !v0.alienIds.includes(p.id))!;
  assert.match(act(waiting.id, { type: 'guess', text: 'cat' })!, /team's turn/);
  tick(DEFAULT_CONFIG.roundSeconds * 1000);
  assert.notEqual(game.view('p0').activeTeam, opener);
  for (let r = 1; r < MAX_ROUNDS; r++) {
    placeAndBegin();
    tick(DEFAULT_CONFIG.roundSeconds * 1000);
  }
  assert.equal(game.phase, 'steal');
  const stealer = game.view('p0').players.find((p) => p.team === game.view('p0').stealTeam && !game.view('p0').alienIds.includes(p.id))!;
  assert.equal(game.view(stealer.id).canGuess, true);
  assert.equal(act(stealer.id, { type: 'guess', text: secret() }), null);
  assert.equal(game.phase, 'reveal');
  assert.equal(game.view('p0').teams[stealer.team!]!.score, 1);
});

test('a missed steal means nobody scores', () => {
  const { game, act, secret, placeAndBegin, tick } = setup(4, 'teams');
  for (let r = 0; r < MAX_ROUNDS; r++) {
    placeAndBegin();
    tick(DEFAULT_CONFIG.roundSeconds * 1000);
  }
  const v = game.view('p0');
  const stealer = v.players.find((p) => p.team === v.stealTeam && !v.alienIds.includes(p.id))!;
  assert.equal(act(stealer.id, { type: 'guess', text: `${secret()}zzz` }), null);
  assert.equal(game.phase, 'reveal');
  assert.deepEqual(game.view('p0').teams.map((t) => t.score), [0, 0]);
});

test('if the co-op alien leaves, the word is skipped', () => {
  const { game, alien } = setup(3);
  game.playerLeft(alien(), 2_000);
  assert.equal(game.phase, 'reveal');
  assert.match(game.view('p0').result!.note, /flew home/);
});

test('config is clamped', () => {
  const c = normalizeConfig({ words: 99, roundSeconds: 52, deck: 'nope' });
  assert.deepEqual(c, { words: 10, roundSeconds: 45, deck: 'basic' });
});

/** What a client actually receives. */
const wire = (v: unknown) => JSON.parse(JSON.stringify(v));

for (const modeId of ['coop', 'teams']) {
  test(`a ${modeId} game survives a JSON snapshot round trip mid-word`, () => {
    const { game, act, alien, earthling, placeAndBegin, secret, tick } = setup(4, modeId);
    placeAndBegin();
    act(earthling(), { type: 'guess', text: 'definitely not it' });
    assert.equal(act(alien(), { type: 'emote', emote: 'hmm' }), null);
    assert.equal(game.view('p0').emote?.id, 'hmm', 'the emote is part of the state being saved');

    const copy = FrenchToastGame.restore(JSON.parse(JSON.stringify(game.snapshot())));
    const ids = players(4).map((p) => p.id);
    for (const id of ids) assert.deepEqual(wire(copy.view(id)), wire(game.view(id)), `view for ${id}`);

    // Both copies keep playing identically: a correct guess, then the clock running out.
    for (const g of [game, copy]) {
      const a = g.view('p0').alienIds[0]!;
      const guesser = ids.find((id) => !g.view('p0').alienIds.includes(id) && (g.view('p0').activeTeam === null || g.view('p0').players.find((p) => p.id === id)!.team === g.view('p0').activeTeam))!;
      assert.equal(g.handle(guesser, { type: 'guess', text: g.view(a).secret! }, { now: 1_000, isHost: false }), null);
    }
    for (const id of ids) assert.deepEqual(wire(copy.view(id)), wire(game.view(id)), `view for ${id} after a guess`);
    assert.equal(secret().length > 0, true);
    tick(10 * 60_000);
    copy.tick(1_000 + 10 * 60_000);
    // What happens next involves random picks, and the restored game rebuilds its RNG, so only the flow must agree.
    const flow = (g: FrenchToastGame) => (({ phase, round, wordIndex }) => ({ phase, round, wordIndex }))(g.view('p0'));
    assert.deepEqual(flow(copy), flow(game));
  });
}

test('outcome: co-op is one crew, so nobody has an opponent', () => {
  const { game } = setup(3, 'coop');
  assert.equal(game.outcome(), null);
  game.playerLeft('p2', 1_000);
  game.playerLeft('p1', 1_000);
  const entries = game.outcome()!.entries;
  assert.ok(entries.every((e) => e.team === 'Crew' && e.score === 0 && !e.won));
  assert.deepEqual(entries.map((e) => [e.id, e.place, e.left]), [['p0', 1, false], ['p1', 2, true], ['p2', 2, true]]);
});

test('a player who left can rejoin; a former team Alien cannot guess the word they already saw', () => {
  const { game } = setup(4, 'teams', { ...DEFAULT_CONFIG, words: 2 });
  const initialView = game.view('p0');
  const activeTeam = initialView.activeTeam!;
  const origAlien = initialView.alienId;
  const teammate = initialView.players.find((p) => p.team === activeTeam && p.id !== origAlien)!.id;
  // Add a 3rd player on the same team? With 4 players, 2 per team: teammate becomes Alien.
  // Verify former alien who leaves and rejoins cannot guess this word.
  game.handle(origAlien, { type: 'placeHint', card: 0, slot: 0 }, { now: 0, isHost: false });
  game.handle(origAlien, { type: 'begin' }, { now: 0, isHost: false });
  game.playerLeft(origAlien, 1_000);
  assert.equal(game.view('p0').alienId, teammate);

  assert.equal(game.playerRejoined(origAlien), true);
  assert.equal(game.playerRejoined('stranger'), false);
  assert.equal(game.view(origAlien).players.find((p) => p.id === origAlien)!.gone, false);
  assert.equal(game.view(origAlien).canGuess, false, 'former Alien cannot guess the word they already saw');
  assert.match(game.handle(origAlien, { type: 'guess', text: game.view(origAlien).secret! }, { now: 2_000, isHost: false })!, /already know/);
});
