import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanOp, DEFAULT_CONFIG, DoodleGame, normalizeConfig, normalizeWord, parseWords, validateConfig } from './engine.ts';
import type { DoodleAction, DoodleConfig } from './types.ts';
import { WORDS } from './words.ts';
import { CHAOS_CHALLENGES, GIANT_BRUSH_SIZE, MEMORY_PEEK_MS, RAINBOW_COLOURS, STROKE_LIMIT, TINY_BRUSH_SIZE } from './chaos.ts';

const host = { now: 0, isHost: true };
const at = (now: number) => ({ now, isHost: false });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
const line = { k: 'line', s: 1, c: 13, w: 10, p: [10, 10, 50, 60] } as const;

function game(n = 3, config: Partial<DoodleConfig> = {}, modeId = 'classic') {
  return new DoodleGame({ players: players(n), config: { ...DEFAULT_CONFIG, ...config }, modeId, now: 0, random: () => 0.3 });
}

/** Starts drawing: the drawer picks the first word. Returns the drawer id and the word. */
function draw(g: DoodleGame, now = 0) {
  const drawer = g.view('p0').drawerId;
  g.handle(drawer, { type: 'choose', index: 0 }, at(now));
  return { drawer, word: g.view(drawer).word! };
}

test('config is clamped and custom-only needs enough words', () => {
  const c = normalizeConfig({ rounds: 99, drawTime: 87, hints: -2, customWords: 'a', customOnly: true });
  assert.deepEqual([c.rounds, c.drawTime, c.hints, c.customOnly], [10, 90, 0, true]);
  assert.match(validateConfig(c, 3, 'classic')!, /at least 3 custom words/);
  assert.equal(validateConfig({ ...c, customWords: 'cat, dog,\nbig fish' }, 3, 'classic'), null);
  assert.match(validateConfig(DEFAULT_CONFIG, 1, 'classic')!, /at least 2/);
  assert.deepEqual(parseWords('Cat, cat , ,ice  cream\nDOG'), ['Cat', 'ice cream', 'DOG']);
  assert.equal(normalizeConfig({ chaosRounds: true }).chaosRounds, true);
  assert.equal(normalizeConfig({ chaosRounds: 'true' }).chaosRounds, false);
});

function chaosGame(challenge: number, config: Partial<DoodleConfig> = {}) {
  let calls = 0;
  return new DoodleGame({
    players: players(2),
    config: { ...DEFAULT_CONFIG, chaosRounds: true, customWords: 'elephant', customOnly: true, wordChoices: 1, ...config },
    modeId: 'classic', now: 0, random: () => calls++ === 0 ? 0.99 : (challenge + 0.1) / CHAOS_CHALLENGES.length,
  });
}

test('chaos is opt-in and gives half the players a challenge every round', () => {
  assert.equal(game().view('p0').chaos, null);
  const g = chaosGame(0);
  const selected: string[][] = [[], [], []];
  for (let turn = 0; turn < 6; turn++) {
    const view = g.view('p0');
    const challenge = view.chaos;
    if (challenge) selected[view.round - 1]!.push(view.drawerId);
    assert.deepEqual(g.view('p1').chaos, challenge, 'everyone sees the active drawer’s challenge');
    const restored = DoodleGame.restore(JSON.parse(JSON.stringify(g.snapshot())));
    assert.deepEqual(restored.view('p1').chaos, challenge, 'restoring does not reroll the challenge');
    g.handle('p0', { type: 'advance' }, host);
    g.handle('p0', { type: 'advance' }, host);
  }
  assert.deepEqual(selected.map((ids) => ids.length), [1, 1, 1]);
  assert.notEqual(selected[0]![0], selected[1]![0], 'the second player gets the next challenge');
  assert.equal(g.phase, 'gameOver');
});

test('chaos selects an exact half for even groups and alternates rounding for odd groups', () => {
  for (let n = 2; n <= 12; n++) {
    const g = game(n, { rounds: 4, chaosRounds: true, customWords: 'elephant', customOnly: true, wordChoices: 1 });
    const totals = new Map<string, number>();
    const perRound = [0, 0, 0, 0];
    for (let turn = 0; turn < n * 4; turn++) {
      const view = g.view('p0');
      if (view.chaos) {
        perRound[view.round - 1]!++;
        totals.set(view.drawerId, (totals.get(view.drawerId) ?? 0) + 1);
      }
      g.handle('p0', { type: 'advance' }, host);
      g.handle('p0', { type: 'advance' }, host);
    }
    assert.deepEqual(perRound, [Math.ceil(n / 2), Math.floor(n / 2), Math.ceil(n / 2), Math.floor(n / 2)], `${n} players`);
    assert.deepEqual(players(n).map((p) => totals.get(p.id) ?? 0), Array(n).fill(2), 'every player gets an equal share');
  }
});

test('restoring mid-round preserves which future players have chaos', () => {
  const g = game(6, { chaosRounds: true, customWords: 'elephant', customOnly: true, wordChoices: 1 });
  const restored = DoodleGame.restore(JSON.parse(JSON.stringify(g.snapshot())));
  for (let turn = 0; turn < 6; turn++) {
    assert.deepEqual(restored.view('p0').chaos, g.view('p0').chaos);
    assert.equal(restored.view('p0').drawerId, g.view('p0').drawerId);
    for (const current of [g, restored]) {
      current.handle('p0', { type: 'advance' }, host);
      current.handle('p0', { type: 'advance' }, host);
    }
  }
});

test('one-colour chaos enforces black ink while preserving the eraser', () => {
  const g = chaosGame(0);
  assert.equal(g.view('p0').chaos?.id, 'oneColour');
  g.stream('p0', { type: 'draw', op: { ...line, c: 3 } });
  g.stream('p0', { type: 'draw', op: { ...line, c: 0, s: 2 } });
  g.stream('p0', { type: 'draw', op: { k: 'fill', s: 3, c: 7, x: 20, y: 20 } });
  assert.deepEqual(g.view('p1').canvas.map((op) => op.c), [13, 0, 13]);
  g.stream('p0', { type: 'undo' });
  assert.equal(g.view('p1').canvas.length, 2);
  g.stream('p0', { type: 'clear' });
  assert.equal(g.view('p1').canvas.length, 0);
});

test('giant-brush chaos enforces width for pen and eraser and blocks fill', () => {
  const g = chaosGame(1);
  assert.equal(g.view('p0').chaos?.id, 'giantBrush');
  g.stream('p0', { type: 'draw', op: { ...line, c: 3, w: 1 } });
  g.stream('p0', { type: 'draw', op: { ...line, c: 0, w: 64, s: 2 } });
  assert.equal(g.stream('p0', { type: 'draw', op: { k: 'fill', s: 3, c: 7, x: 20, y: 20 } }), null);
  assert.deepEqual(g.view('p1').canvas.map((op) => op.k === 'line' ? [op.c, op.w] : null), [[3, GIANT_BRUSH_SIZE], [0, GIANT_BRUSH_SIZE]]);
});

test('memory chaos hides the word server-side after five seconds and survives reconnects', () => {
  const g = chaosGame(2, { hints: 0 });
  assert.equal(g.view('p0').chaos?.id, 'memory');
  assert.equal(g.view('p0').word, 'elephant');
  assert.equal(g.view('p1').word, null);
  assert.equal(g.deadline(), MEMORY_PEEK_MS);
  assert.equal(g.tick(MEMORY_PEEK_MS - 1), false);
  assert.equal(g.tick(MEMORY_PEEK_MS), true);
  assert.equal(g.view('p0').word, null);
  assert.equal(g.view('p0').choices, null);
  assert.equal(g.view('p0').hint, '________');
  const restored = DoodleGame.restore(JSON.parse(JSON.stringify(g.snapshot())));
  assert.equal(restored.view('p0').word, null, 'a reconnect cannot reveal the word again');
  assert.equal(restored.deadline(), restored.phaseEndsAt);
  restored.handle('p1', { type: 'chat', text: 'elephant' }, at(6000));
  assert.equal(restored.phase, 'turnEnd');
  assert.equal(restored.view('p0').word, 'elephant', 'the answer returns at the reveal');
  assert.ok(restored.view('p1').players.find((p) => p.id === 'p1')!.score > 0);
});

test('tiny-brush chaos enforces the smallest width and blocks fill', () => {
  const g = chaosGame(3);
  assert.equal(g.view('p0').chaos?.id, 'tinyBrush');
  g.stream('p0', { type: 'draw', op: { ...line, w: 44 } });
  g.stream('p0', { type: 'draw', op: { ...line, c: 0, w: 44, s: 2 } });
  assert.equal(g.stream('p0', { type: 'draw', op: { k: 'fill', s: 3, c: 7, x: 20, y: 20 } }), null);
  assert.deepEqual(g.view('p1').canvas.map((op) => op.k === 'line' ? op.w : null), [TINY_BRUSH_SIZE, TINY_BRUSH_SIZE]);
});

test('no-erasing chaos blocks white ink, undo and clear on the server', () => {
  const g = chaosGame(4);
  assert.equal(g.view('p0').chaos?.id, 'noErasing');
  g.stream('p0', { type: 'draw', op: { ...line, c: 0 } });
  g.stream('p0', { type: 'draw', op: { k: 'fill', s: 2, c: 0, x: 20, y: 20 } });
  const before = g.view('p1');
  assert.deepEqual(before.canvas.map((op) => op.c), [13, 13]);
  assert.equal(g.stream('p0', { type: 'undo' }), null);
  assert.equal(g.stream('p0', { type: 'clear' }), null);
  assert.deepEqual(g.view('p1').canvas, before.canvas);
  assert.equal(g.view('p1').canvasRev, before.canvasRev);
  const restored = DoodleGame.restore(JSON.parse(JSON.stringify(g.snapshot())));
  assert.equal(restored.stream('p0', { type: 'undo' }), null);
  g.handle('p0', { type: 'advance' }, host);
  g.handle('p0', { type: 'advance' }, host);
  assert.equal(g.view('p1').chaos, null);
  g.stream('p1', { type: 'draw', op: line });
  assert.equal(g.stream('p1', { type: 'clear' })?.kind, 'clear', 'normal turns restore clear');
});

test('speed-draw chaos halves the timer, hint intervals and scoring time scale', () => {
  const g = chaosGame(5, { drawTime: 80, hints: 2 });
  assert.equal(g.view('p0').chaos?.id, 'speedDraw');
  assert.equal(g.view('p0').drawTime, 40);
  assert.equal(g.phaseEndsAt, 40_000);
  assert.equal(g.deadline(), 13_333);
  g.handle('p1', { type: 'chat', text: 'elephant' }, at(20_000));
  assert.equal(g.view('p1').players.find((p) => p.id === 'p1')!.score, 275, 'halfway through earns the halfway score');
  assert.equal(g.config.drawTime, 80, 'lobby setting is unchanged');
  g.handle('p0', { type: 'advance' }, { now: 21_000, isHost: true });
  assert.equal(g.view('p1').drawTime, 80, 'normal turn gets the full time');
  assert.equal(g.phaseEndsAt, 101_000);
  const quick = chaosGame(5, { drawTime: 30, hints: 0 });
  assert.equal(quick.phaseEndsAt, 15_000);
  quick.tick(15_000);
  assert.equal(quick.view('p0').turnResult?.reason, 'timeUp');
});

test('rainbow chaos colours each stroke by its id and keeps the eraser', () => {
  const g = chaosGame(7);
  assert.equal(g.view('p0').chaos?.id, 'rainbow');
  g.stream('p0', { type: 'draw', op: { ...line, s: 1, c: 13 } });
  g.stream('p0', { type: 'draw', op: { ...line, s: 1, c: 21 } });
  g.stream('p0', { type: 'draw', op: { ...line, s: 2, c: 13 } });
  g.stream('p0', { type: 'draw', op: { ...line, s: 3, c: 0 } });
  g.stream('p0', { type: 'draw', op: { k: 'fill', s: 9, c: 13, x: 20, y: 20 } });
  const n = RAINBOW_COLOURS.length;
  assert.deepEqual(g.view('p1').canvas.map((op) => op.c), [RAINBOW_COLOURS[1 % n], RAINBOW_COLOURS[1 % n], RAINBOW_COLOURS[2 % n], 0, RAINBOW_COLOURS[9 % n]]);
});

test('ten-strokes chaos stops new strokes on the server, and undo gives none back', () => {
  const g = chaosGame(10);
  assert.equal(g.view('p0').chaos?.id, 'strokeLimit');
  assert.equal(g.view('p1').strokesLeft, STROKE_LIMIT);
  // One stroke arrives in several pieces that share its id.
  g.stream('p0', { type: 'draw', op: { ...line, s: 1 } });
  g.stream('p0', { type: 'draw', op: { ...line, s: 1 } });
  assert.equal(g.view('p1').strokesLeft, STROKE_LIMIT - 1);
  // Undo frees stroke id 1 again, but redrawing it costs another stroke.
  g.stream('p0', { type: 'undo' });
  g.stream('p0', { type: 'draw', op: { ...line, s: 1 } });
  assert.equal(g.view('p1').strokesLeft, STROKE_LIMIT - 2);
  for (let s = 2; s <= STROKE_LIMIT - 1; s++) assert.equal(g.stream('p0', { type: 'draw', op: { ...line, s } })?.kind, 'op');
  assert.equal(g.view('p1').strokesLeft, 0);
  assert.equal(g.stream('p0', { type: 'draw', op: { ...line, s: STROKE_LIMIT - 1 } })?.kind, 'op', 'the last stroke can finish');
  assert.equal(g.stream('p0', { type: 'draw', op: { ...line, s: 99 } }), null);
  assert.equal(g.stream('p0', { type: 'draw', op: { k: 'fill', s: 100, c: 3, x: 5, y: 5 } }), null, 'fills count as strokes');
  const restored = DoodleGame.restore(JSON.parse(JSON.stringify(g.snapshot())));
  assert.equal(restored.stream('p0', { type: 'draw', op: { ...line, s: 101 } }), null, 'a reconnect keeps the count');
  g.handle('p0', { type: 'advance' }, host);
  g.handle('p0', { type: 'advance' }, host);
  assert.equal(g.view('p1').strokesLeft, null);
  for (let s = 1; s <= STROKE_LIMIT + 2; s++) assert.equal(g.stream('p1', { type: 'draw', op: { ...line, s } })?.kind, 'op');
});

test('client-side chaos challenges leave strokes untouched on the server', () => {
  for (const [index, id] of [[6, 'upsideDown'], [8, 'blindfold'], [9, 'shakyHands']] as const) {
    const g = chaosGame(index);
    assert.equal(g.view('p0').chaos?.id, id);
    g.stream('p0', { type: 'draw', op: { ...line, c: 3 } });
    g.stream('p0', { type: 'draw', op: { k: 'fill', s: 2, c: 7, x: 20, y: 20 } });
    assert.deepEqual(g.view('p1').canvas, [{ ...line, c: 3 }, { k: 'fill', s: 2, c: 7, x: 20, y: 20 }]);
    assert.equal(g.view('p1').strokesLeft, null);
  }
});

test('games saved before chaos restore as normal games', () => {
  const snapshot = JSON.parse(JSON.stringify(game().snapshot()));
  delete snapshot.config.chaosRounds;
  for (const key of ['chaos', 'lastChaosId', 'roundChaos', 'chaosCounts', 'memoryHidesAt', 'memoryHidden', 'strokesUsed', 'openStroke']) delete snapshot[key];
  const restored = DoodleGame.restore(snapshot);
  assert.equal(restored.config.chaosRounds, false);
  assert.equal(restored.view('p0').chaos, null);
  draw(restored);
  assert.ok(restored.view('p0').word);
});

test('chaos selection uses the remaining players after someone leaves', () => {
  const g = game(4, { chaosRounds: true, customWords: 'elephant', customOnly: true, wordChoices: 1 });
  g.playerLeft('p3', 0);
  for (let turn = 0; turn < 3; turn++) {
    g.handle('p0', { type: 'advance' }, host);
    g.handle('p0', { type: 'advance' }, host);
  }
  let selected = 0;
  for (let turn = 0; turn < 3; turn++) {
    assert.equal(g.view('p0').round, 2);
    if (g.view('p0').chaos) selected++;
    assert.notEqual(g.view('p0').drawerId, 'p3');
    g.handle('p0', { type: 'advance' }, host);
    g.handle('p0', { type: 'advance' }, host);
  }
  assert.equal(selected, 1, 'round two rounds down half of three remaining players');
});

test('only the drawer sees the choices and the word; others get a mask', () => {
  const g = game();
  assert.equal(g.phase, 'choose');
  const drawer = g.view('p0').drawerId;
  const other = drawer === 'p0' ? 'p1' : 'p0';
  assert.equal(g.view(drawer).choices!.length, 3);
  assert.equal(g.view(other).choices, null);
  const { word } = draw(g);
  assert.equal(g.phase, 'draw');
  assert.equal(g.view(other).word, null);
  assert.equal(g.view(other).hint.length, word.length);
  assert.ok(!/[a-z]/i.test(g.view(other).hint), 'no letters revealed yet');
});

test('a correct guess is hidden, scores by speed, and ends the turn when everyone has it', () => {
  const g = game(3, { drawTime: 100 });
  const { drawer, word } = draw(g);
  const [a, b] = ['p0', 'p1', 'p2'].filter((id) => id !== drawer) as [string, string];

  g.handle(a, { type: 'chat', text: `  ${word.toUpperCase()} ` }, at(0));
  assert.equal(g.view(a).word, word, 'guessers learn the word');
  assert.equal(g.view(b).word, null);
  assert.ok(!g.view(b).chat.some((l) => l.text.toLowerCase().includes(word.toLowerCase())), 'the guess is not shown');
  assert.ok(g.view(b).chat.some((l) => l.kind === 'guessed'));

  g.handle(a, { type: 'chat', text: 'so easy' }, at(0));
  assert.ok(g.view(drawer).chat.some((l) => l.kind === 'secret'), 'drawer sees guessed chat');
  assert.ok(!g.view(b).chat.some((l) => l.kind === 'secret'), 'non-guessers do not');

  g.handle(b, { type: 'chat', text: word }, at(50_000));
  assert.equal(g.phase, 'turnEnd');
  const v = g.view(b);
  const pts = (id: string) => v.players.find((p) => p.id === id)!;
  assert.equal(pts(a).turnPoints, 500);
  assert.equal(pts(b).turnPoints, 275);
  assert.equal(pts(drawer).turnPoints, 388, 'drawer earns the average');
  assert.equal(pts(a).score, 500);
  assert.equal(v.turnResult!.reason, 'allGuessed');
  assert.ok(v.chat.some((l) => l.kind === 'secret'), 'secrets go public after the turn');
});

test('close guesses get a private nudge', () => {
  const g = game(3, { customWords: 'giraffe, kitten, potato', customOnly: true });
  const { drawer, word } = draw(g);
  const [a, b] = ['p0', 'p1', 'p2'].filter((id) => id !== drawer) as [string, string];
  g.handle(a, { type: 'chat', text: word.slice(0, -1) }, at(0));
  assert.ok(g.view(a).chat.some((l) => l.kind === 'close'));
  assert.ok(!g.view(b).chat.some((l) => l.kind === 'close'));
  assert.ok(g.view(b).chat.some((l) => l.kind === 'chat'), 'the guess itself is public');
});

test('hints reveal letters over time and the turn times out', () => {
  const g = game(2, { drawTime: 90, hints: 2, customWords: 'elephant', customOnly: true, wordChoices: 1 });
  assert.equal(g.phase, 'draw', 'a single choice skips straight to drawing');
  const guesser = g.view('p0').drawerId === 'p0' ? 'p1' : 'p0';
  const letters = () => g.view(guesser).hint.replace(/_/g, '').length;
  assert.equal(g.tick(29_000), false);
  assert.equal(letters(), 0);
  assert.equal(g.tick(30_000), true);
  assert.equal(letters(), 1);
  g.tick(60_000);
  assert.equal(letters(), 2);
  g.tick(90_000);
  assert.equal(g.phase, 'turnEnd');
  assert.equal(g.view(guesser).turnResult!.reason, 'timeUp');
  assert.equal(g.view(guesser).word, 'elephant');
});

test('blitz: the first correct guess drops the clock', () => {
  const g = game(3, { drawTime: 80 }, 'blitz');
  const { drawer, word } = draw(g);
  const guesser = ['p0', 'p1', 'p2'].find((id) => id !== drawer)!;
  g.handle(guesser, { type: 'chat', text: word }, at(10_000));
  assert.equal(g.phaseEndsAt, 25_000);
});

test('everyone draws once per round, then the game ends', () => {
  const g = game(3, { rounds: 2 });
  const drawers: string[] = [];
  let now = 0;
  while (g.phase !== 'gameOver') {
    drawers.push(g.view('p0').drawerId);
    draw(g, now);
    now = g.phaseEndsAt;
    g.tick(now);
    assert.equal(g.phase, 'turnEnd');
    now = g.phaseEndsAt;
    g.tick(now);
  }
  assert.deepEqual(drawers, ['p0', 'p1', 'p2', 'p0', 'p1', 'p2']);
  assert.ok(g.view('p0').winnerIds.length > 0);
});

test('only the drawer can draw; ops are validated, undone by stroke, and cleared', () => {
  const g = game();
  const { drawer } = draw(g);
  const other = drawer === 'p0' ? 'p1' : 'p0';
  assert.equal(g.stream(other, { type: 'draw', op: line }), null);
  assert.equal(g.stream(drawer, { type: 'chat', text: 'hi' }), undefined, 'non-drawing actions fall through');
  assert.equal(g.stream(drawer, { type: 'draw', op: { ...line, p: [1, 2, 3] } }), null, 'odd point count');
  const rev = g.view(other).canvasRev;
  assert.deepEqual(g.stream(drawer, { type: 'draw', op: { ...line, p: [-5, 9999] } }), { kind: 'op', op: { ...line, p: [0, 600] }, rev: rev + 1 });
  g.stream(drawer, { type: 'draw', op: { ...line, s: 2 } });
  g.stream(drawer, { type: 'draw', op: { ...line, s: 2 } });
  assert.equal(g.view(other).canvas.length, 3);
  assert.deepEqual(g.stream(drawer, { type: 'undo' }), { kind: 'undo', rev: rev + 4 });
  assert.equal(g.view(other).canvas.length, 1, 'undo removes the whole last stroke');
  g.stream(drawer, { type: 'clear' });
  assert.equal(g.view(other).canvas.length, 0);
  assert.equal(cleanOp({ k: 'fill', s: 1, c: 99, x: 5, y: 5 })!.c, 25, 'colour clamped to palette');
});

test('drawer leaving ends the turn; dropping below two players ends the game', () => {
  const g = game(3);
  const { drawer } = draw(g);
  g.playerLeft(drawer, 0);
  assert.equal(g.phase, 'turnEnd');
  assert.equal(g.view('p2').turnResult!.reason, 'drawerLeft');
  g.playerLeft(drawer === 'p1' ? 'p2' : 'p1', 0);
  assert.equal(g.phase, 'gameOver');
});

test('host can skip the choosing phase and the turn', () => {
  const g = game();
  g.handle('p0', { type: 'advance' }, host);
  assert.equal(g.phase, 'draw', 'a word is picked automatically');
  g.handle('p0', { type: 'advance' }, host);
  assert.equal(g.phase, 'turnEnd');
  assert.equal(g.view('p1').turnResult!.reason, 'skipped');
  assert.ok(g.handle('p1', { type: 'advance' }, at(0)));
});

test('a snapshot restores mid-turn, hints and all', () => {
  const g = game(3, { drawTime: 90, hints: 2 });
  const { drawer, word } = draw(g);
  g.stream(drawer, { type: 'draw', op: line });
  const copy = DoodleGame.restore(JSON.parse(JSON.stringify(g.snapshot())));
  assert.deepEqual(copy.view('p1'), g.view('p1'));
  assert.equal(copy.deadline(), 30_000, 'next hint is the next deadline');
  const guesser = ['p0', 'p1', 'p2'].find((id) => id !== drawer)!;
  copy.handle(guesser, { type: 'chat', text: word }, at(1000));
  assert.ok(copy.view(guesser).players.find((p) => p.id === guesser)!.guessed);
  copy.tick(30_000);
  assert.match(copy.view(drawer).hint, /[^_ ]/, 'a letter is revealed after a restore');
});

test('outcome: placed by score, leavers last', () => {
  const g = game(3);
  assert.equal(g.outcome(), null);
  g.playerLeft('p1', 0);
  g.playerLeft('p2', 0);
  assert.deepEqual(
    g.outcome()!.entries.map((e) => [e.id, e.place, e.won, e.left, e.score]),
    [['p0', 1, true, false, 0], ['p1', 2, false, true, 0], ['p2', 2, false, true, 0]],
  );
});

test('expanded word pool contains distinct, usable prompts', () => {
  assert.ok(WORDS.length >= 900);
  assert.equal(new Set(WORDS.map(normalizeWord)).size, WORDS.length, 'no equivalent prompts');
  assert.deepEqual(parseWords(WORDS.join(',')), WORDS, 'all prompts satisfy custom-word limits');
});

test('drawing ratings are shared, replaceable and removable without changing scores', () => {
  const g = game();
  draw(g);
  const turnId = g.view('p1').turnId;
  assert.equal(g.handle('p1', { type: 'rate', turnId, rating: 'like' }, at(100)), null);
  g.handle('p1', { type: 'rate', turnId, rating: 'like' }, at(100));
  g.handle('p2', { type: 'rate', turnId, rating: 'dislike' }, at(100));
  assert.deepEqual(g.view('p0').ratings, { likes: 1, dislikes: 1, mine: null });
  assert.deepEqual(g.view('p1').ratings, { likes: 1, dislikes: 1, mine: 'like' });
  g.handle('p1', { type: 'rate', turnId, rating: 'dislike' }, at(100));
  assert.deepEqual(g.view('p2').ratings, { likes: 0, dislikes: 2, mine: 'dislike' });
  g.handle('p2', { type: 'rate', turnId, rating: null }, at(100));
  assert.deepEqual(g.view('p2').ratings, { likes: 0, dislikes: 1, mine: null });
  assert.ok(g.view('p0').players.every((p) => p.score === 0));
});

test('ratings reject self-votes, non-players, leavers, invalid values and stale turns', () => {
  const g = game(4);
  const turnId = g.view('p1').turnId;
  const vote = { type: 'rate', turnId, rating: 'like' } as const;
  g.handle('p1', vote, at(0));
  assert.equal(g.view('p0').ratings.likes, 0, 'cannot rate word selection');
  draw(g);
  assert.match(g.handle('p0', vote, at(0))!, /own drawing/);
  assert.match(g.handle('stranger', vote, at(0))!, /not in this game/);
  g.playerLeft('p3', 0);
  assert.match(g.handle('p3', vote, at(0))!, /not in this game/);
  assert.match(g.handle('p1', { ...vote, rating: 'bad' } as unknown as DoodleAction, at(0))!, /like or dislike/);
  g.handle('p1', { ...vote, turnId: turnId - 1 }, at(0));
  assert.deepEqual(g.view('p0').ratings, { likes: 0, dislikes: 0, mine: null });
  g.handle('p0', { type: 'advance' }, host);
  g.handle('p1', vote, at(0));
  assert.equal(g.view('p0').ratings.likes, 1, 'can rate during the reveal');
  g.handle('p0', { type: 'advance' }, host);
  assert.deepEqual(g.view('p1').ratings, { likes: 0, dislikes: 0, mine: null });
  draw(g);
  g.handle('p2', vote, at(0));
  assert.equal(g.view('p0').ratings.likes, 0, 'delayed vote cannot rate the next drawing');
  g.playerLeft('p2', 0);
  g.playerLeft('p1', 0);
  assert.equal(g.phase, 'gameOver');
  g.handle('p0', { ...vote, turnId: g.view('p0').turnId }, at(0));
  assert.equal(g.view('p0').ratings.likes, 0, 'game-over ratings are read-only');
});

test('ratings survive JSON snapshots and older games restore with no ratings', () => {
  const g = game();
  draw(g);
  const turnId = g.view('p1').turnId;
  g.handle('p1', { type: 'rate', turnId, rating: 'like' }, at(0));
  const snapshot = JSON.parse(JSON.stringify(g.snapshot()));
  const copy = DoodleGame.restore(snapshot);
  assert.deepEqual(copy.view('p1'), g.view('p1'));
  copy.handle('p1', { type: 'rate', turnId, rating: 'dislike' }, at(0));
  assert.deepEqual(copy.view('p1').ratings, { likes: 0, dislikes: 1, mine: 'dislike' });
  delete snapshot.ratings;
  delete snapshot.ratingReactions;
  delete snapshot.ratingReactionSeq;
  const legacy = DoodleGame.restore(snapshot);
  assert.deepEqual(legacy.view('p1').ratings, { likes: 0, dislikes: 0, mine: null });
  assert.ok(legacy.view('p1').players.every((p) => p.reaction === null));
  legacy.handle('p1', { type: 'rate', turnId, rating: 'like' }, at(0));
  assert.equal(legacy.view('p0').ratings.likes, 1);
});

test('rating popups identify the voter, survive snapshots and only replay on a new rating', () => {
  const g = game();
  draw(g);
  const turnId = g.view('p1').turnId;
  const vote = { type: 'rate', turnId, rating: 'dislike' } as const;
  g.handle('p1', vote, at(100));
  const reaction = g.view('p0').players.find((p) => p.id === 'p1')!.reaction;
  assert.deepEqual(reaction, { id: 1, rating: 'dislike', at: 100 });
  assert.equal(g.view('p0').players.find((p) => p.id === 'p0')!.reaction, null);
  assert.deepEqual(g.view('p2').players.find((p) => p.id === 'p1')!.reaction, reaction);
  g.handle('p1', vote, at(200));
  assert.deepEqual(g.view('p0').players.find((p) => p.id === 'p1')!.reaction, reaction, 'duplicate vote does not restart popup');
  const copy = DoodleGame.restore(JSON.parse(JSON.stringify(g.snapshot())));
  assert.deepEqual(copy.view('p2').players.find((p) => p.id === 'p1')!.reaction, reaction);
  copy.handle('p1', { ...vote, rating: 'like' }, at(250));
  assert.deepEqual(copy.view('p0').players.find((p) => p.id === 'p1')!.reaction, { id: 2, rating: 'like', at: 250 });
  copy.handle('p1', { ...vote, rating: null }, at(300));
  assert.equal(copy.view('p0').players.find((p) => p.id === 'p1')!.reaction, null);
  copy.handle('p2', vote, at(350));
  copy.handle('p0', { type: 'advance' }, host);
  copy.handle('p0', { type: 'advance' }, host);
  assert.ok(copy.view('p0').players.every((p) => p.reaction === null), 'popups reset on the next drawing');
});

test('a player who left can rejoin with their score and keep guessing', () => {
  const g = game(3);
  draw(g);
  const word = g.view('p0').word!;
  g.playerLeft('p2', 100);
  assert.equal(g.view('p2').players.find((p) => p.id === 'p2')!.gone, true);
  assert.match(g.handle('p2', { type: 'chat', text: word }, at(200))!, /not in this game/);

  assert.equal(g.playerRejoined('p2'), true);
  assert.equal(g.playerRejoined('stranger'), false);
  assert.equal(g.view('p2').players.find((p) => p.id === 'p2')!.gone, false);
  assert.equal(g.handle('p2', { type: 'chat', text: word }, at(300)), null);
  assert.equal(g.view('p2').players.find((p) => p.id === 'p2')!.guessed, true);
});
