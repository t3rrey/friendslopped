import { after, beforeEach, test } from 'node:test';
import { Redis } from 'ioredis';
import assert from 'node:assert/strict';
import type { LobbyState, LobbySummary, ServerMessage } from '@friendslopped/shared';
import type { DoodleView } from '@friendslopped/doodle';
import { Hub, type Connection } from './hub.ts';
import { createMemoryBackend } from './store/memory.ts';
import { createRedisBackend } from './store/redis.ts';
import type { Backend } from './store/types.ts';

// Set TEST_REDIS_URL to run the same scenarios against a real Redis (it flushes that database!).
const REDIS_URL = process.env.TEST_REDIS_URL;
const backends: Backend[] = [];
after(async () => {
  await Promise.all(backends.map((b) => b.close()));
});
beforeEach(async () => {
  if (!REDIS_URL) return;
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  await redis.quit();
});

/** Two Hubs sharing one backend behave like two serverless instances serving the same lobbies. */
function cluster() {
  const backend = REDIS_URL ? createRedisBackend(REDIS_URL) : createMemoryBackend();
  backends.push(backend);
  const clock = { now: 1_000_000 };
  const hub = () => new Hub(backend.store, backend.bus(), () => clock.now);
  return { clock, a: hub(), b: hub(), c: hub() };
}

const settle = () => new Promise((r) => setTimeout(r, 15));

class Client {
  msgs: ServerMessage[] = [];
  id = '';
  token = '';
  conn: Connection = { send: (m) => void this.msgs.push(m) };
  constructor(
    public hub: Hub,
    public name: string,
  ) {}
  async join(sessionToken?: string) {
    this.id = await this.hub.hello(this.conn, { type: 'hello', name: this.name, sessionToken });
    this.token = (this.msgs.find((m) => m.type === 'welcome') as { sessionToken: string }).sessionToken;
    await settle();
    return this;
  }
  async send(msg: Parameters<Hub['handle']>[1]) {
    await this.hub.handle(this.id, msg, this.conn);
    await settle();
  }
  get lobby(): LobbyState | null {
    const last = this.msgs.filter((m) => m.type === 'lobby').at(-1);
    return last?.type === 'lobby' ? last.lobby : null;
  }
  get errors() {
    return this.msgs.flatMap((m) => (m.type === 'error' ? [m.message] : []));
  }
  lobbyList(): LobbySummary[] {
    const last = this.msgs.filter((m) => m.type === 'lobbies').at(-1);
    return last?.type === 'lobbies' ? last.lobbies : [];
  }
}

async function lobbyOf(hosts: Client, others: Client[], gameId = 'tunedin', modeId = 'party') {
  await hosts.send({ type: 'createLobby', gameId, modeId, name: 'Test', isPrivate: false });
  const code = hosts.lobby!.code;
  for (const o of others) await o.send({ type: 'joinLobby', code });
  return code;
}

test('players on different instances share one lobby', async () => {
  const { a, b } = cluster();
  const host = await new Client(a, 'Host').join();
  const guest = await new Client(b, 'Guest').join();
  const code = await lobbyOf(host, [guest]);

  assert.equal(guest.errors.length, 0, guest.errors.join());
  assert.deepEqual(host.lobby!.players.map((p) => p.name), ['Host', 'Guest']);
  assert.deepEqual(guest.lobby!.players.map((p) => p.name), ['Host', 'Guest']);
  assert.equal(guest.lobby!.code, code);
  assert.equal(guest.lobby!.hostId, host.id);
});

test('joining an unknown code or a full/started lobby fails cleanly', async () => {
  const { a, b } = cluster();
  const host = await new Client(a, 'Host').join();
  const guest = await new Client(b, 'Guest').join();
  await guest.send({ type: 'joinLobby', code: 'NOPE' });
  assert.deepEqual(guest.errors, ['No lobby with that code.']);
  assert.equal(guest.lobby, null);

  const extras = await Promise.all([1, 2].map((i) => new Client(b, `P${i}`).join()));
  const code = await lobbyOf(host, [guest, ...extras]);
  await host.send({ type: 'startGame' });
  const late = await new Client(a, 'Late').join();
  await late.send({ type: 'joinLobby', code });
  assert.deepEqual(late.errors, ['That game is already in progress.']);
});

test('the lobby browser lists public lobbies and updates live for everyone', async () => {
  const { a, b } = cluster();
  const browser = await new Client(b, 'Browser').join();
  assert.deepEqual(browser.lobbyList(), []);
  const host = await new Client(a, 'Host').join();
  const code = await lobbyOf(host, []);
  assert.deepEqual(browser.lobbyList().map((l) => [l.code, l.playerCount]), [[code, 1]]);

  const guest = await new Client(a, 'Guest').join();
  await guest.send({ type: 'joinLobby', code });
  assert.equal(browser.lobbyList()[0]!.playerCount, 2);

  await host.send({ type: 'updateLobby', isPrivate: true });
  assert.deepEqual(browser.lobbyList(), []);
});

test('a full Tuned In round works with players spread over three instances', async () => {
  const { a, b, c, clock } = cluster();
  const players = [
    await new Client(a, 'P0').join(),
    await new Client(b, 'P1').join(),
    await new Client(c, 'P2').join(),
    await new Client(b, 'P3').join(),
  ];
  await lobbyOf(players[0]!, players.slice(1));
  await players[0]!.send({ type: 'startGame' });

  for (const p of players) assert.equal((p.lobby!.game as { phase: string }).phase, 'clue');
  const psychic = players.find((p) => (p.lobby!.game as { psychicId: string }).psychicId === p.id)!;
  const guessers = players.filter((p) => p !== psychic);
  assert.notEqual((psychic.lobby!.game as { target: number | null }).target, null);
  for (const g of guessers) assert.equal((g.lobby!.game as { target: number | null }).target, null, 'only the psychic sees the target');

  await psychic.send({ type: 'gameAction', action: { type: 'clue', text: 'Lukewarm tea' } });
  for (const p of players) assert.equal((p.lobby!.game as { phase: string }).phase, 'guess');
  for (const g of guessers) {
    await g.send({ type: 'gameAction', action: { type: 'dial', value: 40 } });
    await g.send({ type: 'gameAction', action: { type: 'lock' } });
  }
  for (const p of players) assert.equal((p.lobby!.game as { phase: string }).phase, 'reveal');

  // The reveal timer fires on whichever instance ticks first, and every instance hears about it.
  clock.now += 60_000;
  await b.tick();
  await settle();
  for (const p of players) assert.equal((p.lobby!.game as { round: number }).round, 2);
});

test('timers advance when only one instance is ticking', async () => {
  const { a, b, clock } = cluster();
  const players = [await new Client(a, 'P0').join(), await new Client(b, 'P1').join(), await new Client(b, 'P2').join()];
  await lobbyOf(players[0]!, players.slice(1));
  await players[0]!.send({ type: 'startGame' });
  const phase = () => (players[2]!.lobby!.game as { phase: string }).phase;
  assert.equal(phase(), 'clue');
  clock.now += 10 * 60_000;
  await a.tick(); // the clue timer ran out: nobody gave a clue
  await settle();
  assert.equal(phase(), 'reveal');
});

test('a player can reconnect through a different instance and keep their seat', async () => {
  const { a, b } = cluster();
  const host = await new Client(a, 'Host').join();
  const guest = await new Client(a, 'Guest').join();
  const code = await lobbyOf(host, [guest]);

  await a.disconnect(guest.id, guest.conn);
  const back = await new Client(b, 'Guest').join(guest.token);
  assert.equal(back.id, guest.id);
  assert.equal(back.lobby!.code, code);
  assert.equal(back.lobby!.players.length, 2);
  assert.ok(back.lobby!.players.every((p) => p.connected));
});

test('the host can kick a player on another instance', async () => {
  const { a, b } = cluster();
  const host = await new Client(a, 'Host').join();
  const guest = await new Client(b, 'Guest').join();
  await lobbyOf(host, [guest]);
  await host.send({ type: 'kick', playerId: guest.id });

  assert.ok(guest.msgs.some((m) => m.type === 'kicked'));
  assert.equal(guest.lobby, null);
  assert.equal(host.lobby!.players.length, 1);
});

test('only the host can start, and leaving hands over the host', async () => {
  const { a, b } = cluster();
  const host = await new Client(a, 'Host').join();
  const guest = await new Client(b, 'Guest').join();
  const third = await new Client(b, 'Third').join();
  await lobbyOf(host, [guest, third]);
  await guest.send({ type: 'startGame' });
  assert.deepEqual(guest.errors, ['Only the host can start.']);

  await host.send({ type: 'leaveLobby' });
  assert.equal(host.lobby, null);
  assert.equal(guest.lobby!.hostId, guest.id);
  assert.equal(third.lobby!.players.length, 2);
});

test('abandoned players are dropped after the grace period, and empty lobbies disappear', async () => {
  const { a, b, clock } = cluster();
  const host = await new Client(a, 'Host').join();
  const guest = await new Client(b, 'Guest').join();
  const code = await lobbyOf(host, [guest]);

  await b.disconnect(guest.id, guest.conn);
  // Pretend the host's page stays open: its lease is renewed as time passes.
  clock.now += 15_000;
  await a.renewLeases();
  await a.tick();
  await settle();
  assert.equal(host.lobby!.players.find((p) => p.id === guest.id)!.connected, false);

  clock.now += 3 * 60_000;
  await a.renewLeases();
  await a.tick();
  await settle();
  assert.deepEqual(host.lobby!.players.map((p) => p.name), ['Host']);

  // The last player leaving removes the lobby from the browser.
  await host.send({ type: 'leaveLobby' });
  const browser = await new Client(b, 'Browser').join();
  assert.deepEqual(browser.lobbyList(), []);
  await browser.send({ type: 'joinLobby', code });
  assert.deepEqual(browser.errors, ['No lobby with that code.']);
});

test('a full Mafia game plays out across instances', async () => {
  const { a, b, clock } = cluster();
  const players = await Promise.all(
    Array.from({ length: 5 }, (_, i) => new Client(i % 2 ? a : b, `P${i}`).join()),
  );
  await lobbyOf(players[0]!, players.slice(1), 'mafia', 'speed');
  await players[0]!.send({ type: 'startGame' });
  type View = { phase: string; myRole: string; myAlive: boolean };
  const view = (p: Client) => p.lobby!.game as View;
  assert.equal(view(players[0]!).phase, 'reveal');
  assert.ok(players.some((p) => view(p).myRole === 'killer'));

  // Let the timers run the whole game: nobody acts, so nobody ever dies and phases just cycle.
  for (let i = 0; i < 8; i++) {
    clock.now += 5 * 60_000;
    await (i % 2 ? a : b).tick();
    await settle();
    await Promise.all(players.map((p) => (i % 2 ? a : b).renewLeases()));
  }
  const phases = players.map((p) => view(p).phase);
  assert.equal(new Set(phases).size, 1, `everyone agrees on the phase: ${phases}`);
  assert.notEqual(phases[0], 'reveal');
});

test('a French Toast word plays out with players spread over three instances', async () => {
  const { a, b, c, clock } = cluster();
  const players = [
    await new Client(a, 'P0').join(),
    await new Client(b, 'P1').join(),
    await new Client(c, 'P2').join(),
    await new Client(b, 'P3').join(),
  ];
  await lobbyOf(players[0]!, players.slice(1), 'frenchtoast', 'coop');
  await players[0]!.send({ type: 'startGame' });
  type View = { phase: string; alienId: string; secret: string | null; track: unknown[]; feed: { kind: string; text?: string }[] };
  const view = (p: Client) => p.lobby!.game as View;
  for (const p of players) assert.equal(view(p).phase, 'hint');

  const alien = players.find((p) => view(p).alienId === p.id)!;
  const earthlings = players.filter((p) => p !== alien);
  assert.notEqual(view(alien).secret, null);
  for (const e of earthlings) assert.equal(view(e).secret, null, 'only the Alien sees the secret word');

  const slot = view(alien).track.findIndex((h) => !h);
  await alien.send({ type: 'gameAction', action: { type: 'placeHint', card: 0, slot } });
  await alien.send({ type: 'gameAction', action: { type: 'begin' } });
  for (const p of players) assert.equal(view(p).phase, 'guess');

  // A guess made on one instance shows up for players on every other instance.
  await earthlings[0]!.send({ type: 'gameAction', action: { type: 'guess', text: 'definitely not the word' } });
  for (const p of players) assert.ok(view(p).feed.some((e) => e.kind === 'guess' && e.text === 'definitely not the word'), 'guess visible to all');

  // The round clock runs out on whichever instance ticks first.
  clock.now += 30 * 60_000;
  await c.tick();
  await settle();
  const phases = new Set(players.map((p) => view(p).phase));
  assert.equal(phases.size, 1, `everyone agrees on the phase: ${[...phases]}`);
  assert.notEqual([...phases][0], 'guess');
});

test('Doodle strokes reach players on other instances without a full lobby update', async () => {
  const { a, b, c } = cluster();
  const host = await new Client(a, 'Host').join();
  const p2 = await new Client(b, 'P2').join();
  const p3 = await new Client(c, 'P3').join();
  const clients = [host, p2, p3];
  await lobbyOf(host, [p2, p3], 'doodle', 'classic');
  await host.send({ type: 'startGame' });
  const view = () => host.lobby!.game as { drawerId: string; phase: string; choices: string[] | null; canvas: unknown[]; canvasRev: number };
  const drawer = clients.find((cl) => cl.id === view().drawerId)!;
  const [watcher] = clients.filter((cl) => cl !== drawer) as [Client];
  await drawer.send({ type: 'gameAction', action: { type: 'choose', index: 0 } });
  assert.equal(view().phase, 'draw');

  const lobbyMsgs = watcher.msgs.filter((m) => m.type === 'lobby').length;
  const op = { k: 'line', s: 1, c: 13, w: 10, p: [10, 10, 40, 40] };
  await drawer.send({ type: 'gameAction', action: { type: 'draw', op } });
  const events = watcher.msgs.flatMap((m) => (m.type === 'gameEvent' ? [m.event] : []));
  assert.deepEqual(events, [{ kind: 'op', op, rev: view().canvasRev + 1 }]);
  assert.equal(watcher.msgs.filter((m) => m.type === 'lobby').length, lobbyMsgs, 'no full lobby re-send per stroke');
  assert.equal(drawer.msgs.filter((m) => m.type === 'gameEvent').length, 0, 'the drawer is not echoed');

  // The stroke was saved: anyone who refreshes sees it.
  await watcher.send({ type: 'gameAction', action: { type: 'chat', text: 'is it a line' } });
  assert.equal((watcher.lobby!.game as { canvas: unknown[] }).canvas.length, 1);
  await watcher.send({ type: 'gameAction', action: { type: 'draw', op } });
  assert.equal(drawer.msgs.filter((m) => m.type === 'gameEvent').length, 0, 'only the drawer can draw');
});

test('Doodle chaos settings and enforced strokes are shared across server instances', async () => {
  const { a, b } = cluster();
  const host = await new Client(a, 'Host').join();
  const guest = await new Client(b, 'Guest').join();
  await lobbyOf(host, [guest], 'doodle', 'classic');
  await host.send({ type: 'updateLobby', config: { chaosRounds: true, rounds: 2, customOnly: true, customWords: 'elephant', wordChoices: 1 } });
  assert.equal((guest.lobby!.config as { chaosRounds: boolean }).chaosRounds, true);
  await host.send({ type: 'startGame' });
  const view = (client: Client) => client.lobby!.game as DoodleView;
  const chaos = view(host).chaos;
  assert.deepEqual(view(guest).chaos, chaos);
  await host.send({ type: 'gameAction', action: { type: 'draw', op: { k: 'line', s: 1, c: 3, w: 1, p: [10, 10, 20, 20] } } });
  await guest.send({ type: 'gameAction', action: { type: 'chat', text: 'hello' } });
  const op = view(guest).canvas[0]!;
  assert.equal(op.c, chaos?.id === 'oneColour' ? 13 : 3);
  assert.ok(op.k === 'line');
  assert.equal(op.w, chaos?.id === 'giantBrush' ? 44 : chaos?.id === 'tinyBrush' ? 4 : 1);
  for (let step = 0; step < 2; step++) await host.send({ type: 'gameAction', action: { type: 'advance' } });
  assert.equal(Boolean(view(guest).chaos), !chaos, 'exactly one of the two players gets chaos');
  for (let step = 0; step < 2; step++) await host.send({ type: 'gameAction', action: { type: 'advance' } });
  assert.equal(view(guest).round, 2);
  let selected = view(guest).chaos ? 1 : 0;
  for (let step = 0; step < 2; step++) await host.send({ type: 'gameAction', action: { type: 'advance' } });
  if (view(guest).chaos) selected++;
  assert.equal(selected, 1, 'round two also assigns chaos to half the players');
});

test('Doodle ratings sync across instances, survive reconnects, and reset per drawing', async () => {
  const { a, b, c } = cluster();
  const host = await new Client(a, 'Host').join();
  const p2 = await new Client(b, 'P2').join();
  const p3 = await new Client(c, 'P3').join();
  const clients = [host, p2, p3];
  const view = (client: Client) => client.lobby!.game as DoodleView;
  await lobbyOf(host, [p2, p3], 'doodle', 'classic');
  await host.send({ type: 'startGame' });
  const drawer = clients.find((client) => client.id === view(host).drawerId)!;
  const [first, second] = clients.filter((client) => client !== drawer) as [Client, Client];
  await drawer.send({ type: 'gameAction', action: { type: 'choose', index: 0 } });
  const turnId = view(host).turnId;
  await first.send({ type: 'gameAction', action: { type: 'rate', turnId, rating: 'like' } });
  await second.send({ type: 'gameAction', action: { type: 'rate', turnId, rating: 'dislike' } });
  assert.deepEqual(view(drawer).ratings, { likes: 1, dislikes: 1, mine: null });
  assert.deepEqual(view(first).ratings, { likes: 1, dislikes: 1, mine: 'like' });
  assert.deepEqual(view(second).ratings, { likes: 1, dislikes: 1, mine: 'dislike' });
  const popup = view(drawer).players.find((p) => p.id === second.id)!.reaction;
  assert.equal(popup?.rating, 'dislike');
  assert.deepEqual(view(first).players.find((p) => p.id === second.id)!.reaction, popup);
  const reconnected = await new Client(a, first.name).join(first.token);
  assert.deepEqual(view(reconnected).ratings, { likes: 1, dislikes: 1, mine: 'like' });
  await reconnected.send({ type: 'gameAction', action: { type: 'rate', turnId, rating: 'dislike' } });
  assert.deepEqual(view(drawer).ratings, { likes: 0, dislikes: 2, mine: null });
  await second.send({ type: 'gameAction', action: { type: 'rate', turnId, rating: null } });
  assert.equal(view(drawer).ratings.dislikes, 1);
  await host.send({ type: 'gameAction', action: { type: 'advance' } });
  assert.equal(view(drawer).phase, 'turnEnd');
  assert.equal(view(drawer).ratings.dislikes, 1);
  await host.send({ type: 'gameAction', action: { type: 'advance' } });
  assert.deepEqual(view(drawer).ratings, { likes: 0, dislikes: 0, mine: null });
  assert.notEqual(view(drawer).turnId, turnId);
  assert.ok(view(drawer).players.every((p) => p.reaction === null));
});

test('a finished game goes on the leaderboard once, and leavers forfeit', async () => {
  const { a, b, c } = cluster();
  const host = await new Client(a, 'Host').join();
  const quitter = await new Client(b, 'Quitter').join();
  const last = await new Client(c, 'Last').join();
  await lobbyOf(host, [quitter, last], 'doodle', 'classic');
  await host.send({ type: 'startGame' });
  assert.equal(host.lobby!.lastMatch, null);

  // Doodle ends when fewer than two players are left.
  await quitter.send({ type: 'leaveLobby' });
  await last.send({ type: 'leaveLobby' });
  const match = host.lobby!.lastMatch!;
  assert.ok(match, 'the result is in the lobby');
  assert.equal(match.gameId, 'doodle');
  assert.equal(match.rated, true);
  assert.deepEqual(
    match.players.map((p) => [p.name, p.place, p.won, p.left]),
    [['Host', 1, true, false], ['Quitter', 2, false, true], ['Last', 2, false, true]],
  );
  assert.ok(match.players[0]!.delta > 0);

  // Later saves of the same lobby don't record the game again.
  await host.send({ type: 'returnToLobby' });
  await last.send({ type: 'getLeaderboard' });
  const reply = last.msgs.findLast((m) => m.type === 'leaderboard');
  assert.ok(reply?.type === 'leaderboard');
  assert.equal(reply.board.recent.length, 1);
  const doodle = reply.board.games.find((g) => g.gameId === 'doodle')!;
  assert.deepEqual(doodle.rows.map((r) => [r.name, r.games, r.wins]), [['Host', 1, 1], ['Last', 1, 0], ['Quitter', 1, 0]]);
  assert.equal(reply.board.overall.length, 3);

  // The result stays in the lobby until the next game starts.
  assert.equal(host.lobby!.lastMatch!.id, match.id);
  await last.send({ type: 'joinLobby', code: host.lobby!.code });
  await host.send({ type: 'startGame' });
  assert.equal(host.lobby!.lastMatch, null);
});
