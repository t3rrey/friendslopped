import { decode, encode, placesByScore, type GameResult } from '@friendslopped/shared';
import type {
  ChatKind,
  ChatLine,
  DoodleAction,
  DoodleConfig,
  DoodleEvent,
  DoodleMode,
  DoodlePhase,
  DoodleView,
  DrawOp,
  DrawingRating,
  DrawingReaction,
  ChaosChallenge,
  ChaosId,
  TurnEndReason,
} from './types.ts';
import { WORDS } from './words.ts';
import { CHAOS_CHALLENGES, MEMORY_PEEK_MS, STROKE_LIMIT, chaosDrawTime, constrainChaosOp } from './chaos.ts';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 12;

/** The board every client draws on; the client scales it to fit. */
export const CANVAS_W = 800;
export const CANVAS_H = 600;

// skribbl-style palette: a light row and a dark row. White doubles as the eraser.
export const PALETTE = [
  '#ffffff', '#c1c1c1', '#ef130b', '#ff7100', '#ffe400', '#00cc00', '#00ff91', '#00b2ff', '#231fd3', '#a300ba', '#df69a7', '#ffac8e', '#a0522d',
  '#000000', '#505050', '#740b07', '#c23800', '#e8a200', '#005510', '#00785d', '#00569e', '#0e0865', '#550069', '#873554', '#cc774d', '#63300d',
];
export const BRUSH_SIZES = [4, 10, 18, 30, 44];

const CHAT_MAX = 100;
const WORD_MAX = 30;
export const CUSTOM_WORDS_MAX = 1000;
/** Numbers (x,y pairs) in one line op, and in a whole drawing. The drawing is saved with the lobby, so keep it modest. */
const OP_POINTS_MAX = 256;
const CANVAS_POINTS_MAX = 40_000;
const CANVAS_OPS_MAX = 2000;
const CHAT_KEPT = 120;
const CHAT_SHOWN = 60;

export const MODES: DoodleMode[] = [
  {
    id: 'classic',
    name: 'Classic',
    description: 'Take turns drawing while everyone races to guess. Faster guesses score more.',
    chooseSeconds: 15,
    turnEndSeconds: 6,
    rushSeconds: null,
  },
  {
    id: 'blitz',
    name: 'Blitz',
    description: 'The moment someone guesses, the clock drops to 15 seconds. Everyone else had better hurry.',
    chooseSeconds: 10,
    turnEndSeconds: 5,
    rushSeconds: 15,
  },
];

export const DEFAULT_CONFIG: DoodleConfig = {
  rounds: 3,
  drawTime: 80,
  wordChoices: 3,
  hints: 2,
  customWords: '',
  customOnly: false,
  chaosRounds: false,
};

export function getMode(id: string): DoodleMode {
  return MODES.find((m) => m.id === id) ?? MODES[0]!;
}

/** Lowercase, accents and punctuation stripped, so "Ice-Cream" matches "ice cream". */
export function normalizeWord(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

const isLetter = (ch: string) => /[\p{L}\p{N}]/u.test(ch);

/** Splits the host's custom word list, dropping blanks and duplicates. */
export function parseWords(raw: string): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const part of raw.split(/[,\n]/)) {
    const word = part.replace(/\s+/g, ' ').trim();
    const key = normalizeWord(word);
    if (!key || word.length > WORD_MAX || seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return words;
}

/** Levenshtein distance, stopping early once it's clearly more than `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, row[j]!);
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return prev[b.length]!;
}

export function normalizeConfig(raw: unknown, prev: DoodleConfig = DEFAULT_CONFIG): DoodleConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (key: 'rounds' | 'drawTime' | 'wordChoices' | 'hints', min: number, max: number, step = 1) => {
    const v = src[key];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v / step) * step)) : prev[key];
  };
  return {
    rounds: num('rounds', 1, 10),
    drawTime: num('drawTime', 30, 180, 10),
    wordChoices: num('wordChoices', 1, 5),
    hints: num('hints', 0, 5),
    customWords: typeof src.customWords === 'string' ? src.customWords.slice(0, CUSTOM_WORDS_MAX) : prev.customWords,
    customOnly: typeof src.customOnly === 'boolean' ? src.customOnly : prev.customOnly,
    chaosRounds: typeof src.chaosRounds === 'boolean' ? src.chaosRounds : (prev.chaosRounds ?? false),
  };
}

export function validateConfig(config: DoodleConfig, playerCount: number, _modeId: string): string | null {
  if (playerCount < MIN_PLAYERS) return `Need at least ${MIN_PLAYERS} players (have ${playerCount}).`;
  if (playerCount > MAX_PLAYERS) return `At most ${MAX_PLAYERS} players.`;
  const custom = parseWords(config.customWords).length;
  if (config.customOnly && custom < config.wordChoices) {
    return `Custom words only needs at least ${config.wordChoices} custom words (have ${custom}).`;
  }
  return null;
}

/** Clamps a drawing op from the client, or null if it's malformed. */
export function cleanOp(raw: unknown): DrawOp | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const int = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : null;
  const s = int(o.s, 0, 1_000_000);
  const c = int(o.c, 0, PALETTE.length - 1);
  if (s === null || c === null) return null;
  if (o.k === 'fill') {
    const x = int(o.x, 0, CANVAS_W - 1);
    const y = int(o.y, 0, CANVAS_H - 1);
    return x === null || y === null ? null : { k: 'fill', s, c, x, y };
  }
  if (o.k !== 'line') return null;
  const w = int(o.w, 1, 64);
  const p = o.p;
  if (w === null || !Array.isArray(p) || p.length < 2 || p.length > OP_POINTS_MAX || p.length % 2) return null;
  const points: number[] = [];
  for (let i = 0; i < p.length; i++) {
    const v = int(p[i], 0, i % 2 ? CANVAS_H : CANVAS_W);
    if (v === null) return null;
    points.push(v);
  }
  return { k: 'line', s, c, w, p: points };
}

interface Seat {
  id: string;
  name: string;
  seat: number;
  score: number;
  guessed: boolean;
  turnPoints: number | null;
  gone: boolean;
}

interface StoredLine extends ChatLine {
  /** Only these players see it (close calls). */
  to: string | null;
  /** Secret lines belong to one turn; they go public when it ends. */
  turn: number;
}

export interface DoodleOptions {
  players: { id: string; name: string }[];
  config: DoodleConfig;
  modeId: string;
  now: number;
  random?: () => number;
}

/**
 * skribbl.io-style drawing and guessing game. Every round, each player takes a
 * turn as the drawer: they pick one of a few words and draw it while everyone
 * else types guesses in chat. Guessers score more the sooner they get it; the
 * drawer scores the average of what the guessers earned. Letters are revealed
 * as hints while the clock runs down. Highest score after the last round wins.
 */
export class DoodleGame {
  readonly mode: DoodleMode;
  readonly config: DoodleConfig;
  phase: DoodlePhase = 'choose';
  round = 1;
  phaseEndsAt = 0;
  private seats: Seat[];
  private random: () => number;
  private customWords: string[];
  private used = new Set<string>();
  /** Drawers for the current round, in seat order. */
  private order: string[];
  private turnIdx = -1;
  private turnNo = 0;
  private chaos: ChaosChallenge | null = null;
  private roundChaos = new Map<string, ChaosChallenge>();
  private chaosCounts = new Map<string, number>();
  private lastChaosId: ChaosId | null = null;
  private memoryHidesAt: number | null = null;
  private memoryHidden = false;
  /** Ten Strokes: strokes started this turn, and the id of the one in progress. */
  private strokesUsed = 0;
  private openStroke: number | null = null;
  private ratings = new Map<string, DrawingRating>();
  private ratingReactions = new Map<string, DrawingReaction>();
  private ratingReactionSeq = 0;
  private drawerId = '';
  private choices: string[] = [];
  private word = '';
  private revealed = new Set<number>();
  private hintOrder: number[] = [];
  private hintTimes: number[] = [];
  private drawStartedAt = 0;
  private canvas: DrawOp[] = [];
  private canvasPoints = 0;
  private canvasRev = 0;
  private chat: StoredLine[] = [];
  private chatSeq = 0;
  private turnResult: DoodleView['turnResult'] = null;

  constructor(opts: DoodleOptions) {
    const error = validateConfig(opts.config, opts.players.length, opts.modeId);
    if (error) throw new Error(error);
    this.mode = getMode(opts.modeId);
    this.config = opts.config;
    this.random = opts.random ?? Math.random;
    this.customWords = parseWords(opts.config.customWords);
    this.seats = opts.players.map((p, i) => ({ id: p.id, name: p.name, seat: i, score: 0, guessed: false, turnPoints: null, gone: false }));
    this.order = this.seats.map((s) => s.id);
    this.nextTurn(opts.now);
  }

  /** Plain-JSON copy of the whole game, so a match can live outside one process. */
  snapshot(): unknown {
    return encode(this);
  }

  static restore(data: unknown): DoodleGame {
    const game = Object.assign(Object.create(DoodleGame.prototype) as DoodleGame, decode(data));
    game.random = Math.random;
    game.ratings ??= new Map();
    game.ratingReactions ??= new Map();
    game.ratingReactionSeq ??= 0;
    game.config.chaosRounds ??= false;
    game.chaos ??= null;
    // Keep an active legacy challenge without rerolling a drawing in progress.
    game.roundChaos ??= new Map(game.chaos ? [[game.drawerId, game.chaos]] : []);
    game.chaosCounts ??= new Map();
    game.lastChaosId ??= null;
    game.memoryHidesAt ??= null;
    game.memoryHidden ??= false;
    game.strokesUsed ??= 0;
    game.openStroke ??= null;
    return game;
  }

  /** When tick() next has something to do: a hint reveal or the end of the phase. */
  deadline(): number | null {
    if (this.phase === 'gameOver') return null;
    return Math.min(
      this.phaseEndsAt,
      this.phase === 'draw' ? (this.hintTimes[0] ?? Infinity) : Infinity,
      this.phase === 'draw' && !this.memoryHidden ? (this.memoryHidesAt ?? Infinity) : Infinity,
    );
  }

  private seat(id: string) {
    return this.seats.find((s) => s.id === id);
  }

  private present() {
    return this.seats.filter((s) => !s.gone);
  }

  private guessers() {
    return this.present().filter((s) => s.id !== this.drawerId);
  }

  isOver() {
    return this.phase === 'gameOver';
  }

  private say(kind: ChatKind, text: string, playerId: string | null = null, to: string | null = null) {
    this.chat.push({ id: ++this.chatSeq, kind, playerId, text, to, turn: this.turnNo });
    if (this.chat.length > CHAT_KEPT) this.chat.splice(0, this.chat.length - CHAT_KEPT);
  }

  // ---- flow ----------------------------------------------------------------

  private enter(phase: DoodlePhase, now: number) {
    this.phase = phase;
    const seconds = { choose: this.mode.chooseSeconds, draw: chaosDrawTime(this.config.drawTime, this.chaos), turnEnd: this.mode.turnEndSeconds, gameOver: 0 }[phase];
    this.phaseEndsAt = phase === 'gameOver' ? 0 : now + seconds * 1000;
  }

  private nextTurn(now: number) {
    if (this.present().length < MIN_PLAYERS) return this.enter('gameOver', now);
    for (;;) {
      this.turnIdx++;
      if (this.turnIdx >= this.order.length) {
        if (this.round >= this.config.rounds) return this.enter('gameOver', now);
        this.round++;
        this.order = this.present().map((s) => s.id);
        this.turnIdx = 0;
      }
      if (this.seat(this.order[this.turnIdx]!)?.gone === false) break;
    }
    this.turnNo++;
    if (this.turnIdx === 0) this.planChaosRound();
    this.drawerId = this.order[this.turnIdx]!;
    this.chaos = this.roundChaos.get(this.drawerId) ?? null;
    if (this.chaos) this.say('system', `${this.seat(this.drawerId)!.name}'s chaos challenge: ${this.chaos.name}. ${this.chaos.description}`);
    this.memoryHidesAt = null;
    this.memoryHidden = false;
    this.strokesUsed = 0;
    this.openStroke = null;
    this.ratings.clear();
    this.ratingReactions.clear();
    this.word = '';
    this.revealed.clear();
    this.hintTimes = [];
    this.canvas = [];
    this.canvasPoints = 0;
    this.canvasRev++;
    this.turnResult = null;
    for (const s of this.seats) {
      s.guessed = false;
      s.turnPoints = null;
    }
    this.choices = this.pickWords(this.config.wordChoices);
    if (this.choices.length === 1) return this.startDrawing(this.choices[0]!, now);
    this.enter('choose', now);
  }

  private planChaosRound() {
    this.roundChaos.clear();
    if (!this.config.chaosRounds) return;
    // Least-used players go first; shuffle ties so seat order gives no advantage.
    const candidates = this.shuffle([...this.order]).sort((a, b) =>
      (this.chaosCounts.get(a) ?? 0) - (this.chaosCounts.get(b) ?? 0),
    );
    // Odd-sized groups alternate rounding up/down, averaging exactly half over two rounds.
    const count = Math.floor(candidates.length / 2) + (candidates.length % 2 && this.round % 2 === 1 ? 1 : 0);
    for (const id of candidates.slice(0, count)) {
      const options = CHAOS_CHALLENGES.filter((challenge) => challenge.id !== this.lastChaosId);
      const challenge = options[Math.floor(this.random() * options.length)]!;
      this.roundChaos.set(id, challenge);
      this.chaosCounts.set(id, (this.chaosCounts.get(id) ?? 0) + 1);
      this.lastChaosId = challenge.id;
    }
  }

  private pickWords(n: number): string[] {
    const base = this.config.customOnly ? [] : WORDS;
    const all = [...this.customWords, ...base];
    const picks: string[] = [];
    const free = (w: string) => !picks.some((p) => normalizeWord(p) === normalizeWord(w));
    const fresh = (w: string) => free(w) && !this.used.has(normalizeWord(w));
    for (let i = 0; i < n; i++) {
      // Custom words turn up about half the time when mixed with the built-in list.
      const pool = this.customWords.length && (this.config.customOnly || this.random() < 0.5) ? this.customWords : base;
      let options = pool.filter(fresh);
      if (!options.length) options = all.filter(fresh);
      if (!options.length) options = all.filter(free); // every word used: recycle
      if (!options.length) break;
      picks.push(options[Math.floor(this.random() * options.length)]!);
    }
    return picks;
  }

  private startDrawing(word: string, now: number) {
    this.word = word;
    this.used.add(normalizeWord(word));
    this.choices = [];
    this.drawStartedAt = now;
    this.memoryHidesAt = this.chaos?.id === 'memory' ? now + MEMORY_PEEK_MS : null;
    this.enter('draw', now);

    const letters = [...word].flatMap((ch, i) => (isLetter(ch) ? [i] : []));
    this.hintOrder = this.shuffle(letters);
    const hints = Math.min(this.config.hints, Math.floor(letters.length / 2));
    const ms = chaosDrawTime(this.config.drawTime, this.chaos) * 1000;
    this.hintTimes = Array.from({ length: hints }, (_, k) => now + Math.round((ms * (k + 1)) / (hints + 1)));
    this.say('system', `${this.seat(this.drawerId)!.name} is drawing now!`);
  }

  private shuffle<T>(xs: T[]): T[] {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [xs[i], xs[j]] = [xs[j]!, xs[i]!];
    }
    return xs;
  }

  tick(now: number): boolean {
    if (this.phase === 'gameOver') return false;
    let changed = false;
    if (this.phase === 'draw' && !this.memoryHidden && this.memoryHidesAt !== null && now >= this.memoryHidesAt) {
      this.memoryHidden = true;
      changed = true;
    }
    while (this.phase === 'draw' && this.hintTimes.length && now >= this.hintTimes[0]!) {
      this.hintTimes.shift();
      const next = this.hintOrder.find((i) => !this.revealed.has(i));
      if (next !== undefined) this.revealed.add(next);
      changed = true;
    }
    if (now < this.phaseEndsAt) return changed;
    this.advance(now, 'timeUp');
    return true;
  }

  private advance(now: number, reason: TurnEndReason) {
    switch (this.phase) {
      case 'choose':
        return this.startDrawing(this.choices[Math.floor(this.random() * this.choices.length)]!, now);
      case 'draw':
        return this.endTurn(reason, now);
      case 'turnEnd':
        return this.nextTurn(now);
      case 'gameOver':
        return;
    }
  }

  private endTurn(reason: TurnEndReason, now: number) {
    const drawer = this.seat(this.drawerId)!;
    const guessers = this.guessers();
    for (const g of guessers) g.turnPoints ??= 0;
    if (!drawer.gone) {
      const total = guessers.reduce((sum, g) => sum + g.turnPoints!, 0);
      drawer.turnPoints = guessers.length ? Math.round(total / guessers.length) : 0;
    }
    for (const s of this.seats) s.score += s.turnPoints ?? 0;
    this.turnResult = { word: this.word, reason };
    if (this.word) this.say('word', `The word was “${this.word}”`);
    this.enter('turnEnd', now);
  }

  /** 500 for an instant guess, sliding down to 50 as the clock runs out. */
  private guessPoints(now: number) {
    const left = 1 - (now - this.drawStartedAt) / (chaosDrawTime(this.config.drawTime, this.chaos) * 1000);
    return Math.round(50 + 450 * Math.min(1, Math.max(0, left)));
  }

  private allGuessed() {
    const guessers = this.guessers();
    return guessers.length > 0 && guessers.every((g) => g.guessed);
  }

  // ---- input ---------------------------------------------------------------

  /**
   * Fast path for brush strokes. Returns the event to relay to the other
   * players, null to drop the action, or undefined if it isn't a drawing action.
   */
  stream(playerId: string, action: unknown): DoodleEvent | null | undefined {
    if (!action || typeof action !== 'object') return undefined;
    const a = action as DoodleAction;
    if (a.type !== 'draw' && a.type !== 'undo' && a.type !== 'clear') return undefined;
    if (this.phase !== 'draw' || playerId !== this.drawerId) return null;
    if (this.chaos?.id === 'noErasing' && (a.type === 'undo' || a.type === 'clear')) return null;

    // Undo can hand back a stroke id, so the next op always opens a new stroke.
    if (a.type !== 'draw') this.openStroke = null;
    if (a.type === 'clear') {
      if (!this.canvas.length) return null;
      this.canvas = [];
      this.canvasPoints = 0;
      return { kind: 'clear', rev: ++this.canvasRev };
    }
    if (a.type === 'undo') {
      const last = this.canvas.at(-1);
      if (!last) return null;
      while (this.canvas.at(-1)?.s === last.s) {
        const op = this.canvas.pop()!;
        if (op.k === 'line') this.canvasPoints -= op.p.length;
      }
      return { kind: 'undo', rev: ++this.canvasRev };
    }
    const cleaned = cleanOp(a.op);
    const op = cleaned && constrainChaosOp(cleaned, this.chaos);
    if (!op || this.canvas.length >= CANVAS_OPS_MAX) return null;
    const points = op.k === 'line' ? op.p.length : 0;
    if (this.canvasPoints + points > CANVAS_POINTS_MAX) return null;
    if (this.chaos?.id === 'strokeLimit' && op.s !== this.openStroke) {
      if (this.strokesUsed >= STROKE_LIMIT) return null;
      this.strokesUsed++;
      this.openStroke = op.s;
    }
    this.canvas.push(op);
    this.canvasPoints += points;
    return { kind: 'op', op, rev: ++this.canvasRev };
  }

  handle(playerId: string, action: DoodleAction, ctx: { now: number; isHost: boolean }): string | null {
    const me = this.seat(playerId);
    if (!me || me.gone) return 'You are not in this game.';
    if (!action || typeof action !== 'object') return 'Bad action.';

    switch (action.type) {
      case 'advance':
        if (!ctx.isHost) return 'Only the host can skip ahead.';
        this.advance(ctx.now, 'skipped');
        return null;

      case 'choose': {
        if (this.phase !== 'choose' || me.id !== this.drawerId) return null;
        const word = this.choices[action.index];
        if (word === undefined) return 'Pick one of the words.';
        this.startDrawing(word, ctx.now);
        return null;
      }
      case 'draw':
      case 'undo':
      case 'clear':
        this.stream(playerId, action);
        return null;

      case 'chat':
        return this.chatOrGuess(me, action.text, ctx.now);

      case 'rate':
        if (action.turnId !== this.turnNo) return null;
        if ((this.phase !== 'draw' && this.phase !== 'turnEnd') || !this.word) return null;
        if (me.id === this.drawerId) return 'You cannot rate your own drawing.';
        if (action.rating !== null && action.rating !== 'like' && action.rating !== 'dislike') return 'Pick like or dislike.';
        if (this.ratings.get(me.id) === action.rating) return null;
        if (action.rating === null) {
          this.ratings.delete(me.id);
          this.ratingReactions.delete(me.id);
        } else {
          this.ratings.set(me.id, action.rating);
          this.ratingReactions.set(me.id, { id: ++this.ratingReactionSeq, rating: action.rating, at: ctx.now });
        }
        return null;

      default:
        return 'Unknown action.';
    }
  }

  private chatOrGuess(me: Seat, raw: unknown, now: number): string | null {
    const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX) : '';
    if (!text) return null;
    if (this.phase !== 'draw') {
      this.say('chat', text, me.id);
      return null;
    }
    // The drawer and anyone who already knows the word talk among themselves.
    if (me.id === this.drawerId || me.guessed) {
      this.say('secret', text, me.id);
      return null;
    }
    const guess = normalizeWord(text);
    const answer = normalizeWord(this.word);
    if (guess === answer) {
      const first = !this.guessers().some((g) => g.guessed);
      me.guessed = true;
      me.turnPoints = this.guessPoints(now);
      this.say('guessed', `${me.name} guessed the word!`, me.id);
      const rush = this.mode.rushSeconds;
      if (this.allGuessed()) this.endTurn('allGuessed', now);
      else if (first && rush !== null) this.phaseEndsAt = Math.min(this.phaseEndsAt, now + rush * 1000);
      return null;
    }
    this.say('chat', text, me.id);
    if (answer.length >= 3 && editDistance(guess, answer, 1) <= 1) this.say('close', `“${text}” is close!`, me.id, me.id);
    return null;
  }

  playerLeft(playerId: string, now: number) {
    const s = this.seat(playerId);
    if (!s || s.gone || this.phase === 'gameOver') return;
    s.gone = true;
    this.say('system', `${s.name} left the game.`);
    if (this.present().length < MIN_PLAYERS) return this.enter('gameOver', now);
    if (s.id === this.drawerId && (this.phase === 'choose' || this.phase === 'draw')) return this.endTurn('drawerLeft', now);
    if (this.phase === 'draw' && this.allGuessed()) this.endTurn('allGuessed', now);
  }

  /** Brings back a player who was marked gone so they keep their score and rejoin the rotation. */
  playerRejoined(playerId: string): boolean {
    const s = this.seat(playerId);
    if (!s) return false;
    if (this.phase === 'gameOver' || !s.gone) return true;
    s.gone = false;
    if (!this.order.includes(s.id)) this.order.push(s.id);
    this.say('system', `${s.name} rejoined the game.`);
    return true;
  }

  // ---- views ---------------------------------------------------------------

  /** Placed by score; players who left come last. */
  outcome(): GameResult | null {
    if (this.phase !== 'gameOver') return null;
    const present = this.present();
    const places = placesByScore(present.map((s) => s.score));
    return {
      entries: this.seats.map((s) => {
        const i = present.indexOf(s);
        const place = i < 0 ? present.length + 1 : places[i]!;
        return { id: s.id, name: s.name, place, won: place === 1 && !s.gone, team: null, score: s.score, detail: `${s.score} pts`, left: s.gone };
      }),
    };
  }

  private hint() {
    return [...this.word].map((ch, i) => (isLetter(ch) && !this.revealed.has(i) ? '_' : ch)).join('');
  }

  view(playerId: string): DoodleView {
    const me = this.seat(playerId) ?? this.seats[0]!;
    const isDrawer = me.id === this.drawerId;
    const turnOver = this.phase === 'turnEnd' || this.phase === 'gameOver';
    const knowsWord = turnOver || (this.phase === 'draw' && ((isDrawer && !this.memoryHidden) || me.guessed));
    const inSecret = isDrawer || me.guessed;
    const best = Math.max(...this.present().map((s) => s.score));
    return {
      mode: this.mode,
      drawTime: chaosDrawTime(this.config.drawTime, this.chaos),
      phase: this.phase,
      round: this.round,
      totalRounds: this.config.rounds,
      phaseEndsAt: this.phaseEndsAt,
      meId: me.id,
      drawerId: this.drawerId,
      turnId: this.turnNo,
      chaos: this.chaos,
      wordHidesAt: this.memoryHidesAt,
      strokesLeft: this.chaos?.id === 'strokeLimit' ? STROKE_LIMIT - this.strokesUsed : null,
      ratings: {
        likes: [...this.ratings.values()].filter((rating) => rating === 'like').length,
        dislikes: [...this.ratings.values()].filter((rating) => rating === 'dislike').length,
        mine: this.ratings.get(me.id) ?? null,
      },
      choices: this.phase === 'choose' && isDrawer ? this.choices : null,
      word: knowsWord && this.word ? this.word : null,
      hint: this.hint(),
      canvas: this.canvas,
      canvasRev: this.canvasRev,
      players: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        seat: s.seat,
        score: s.score,
        guessed: s.guessed,
        turnPoints: turnOver ? s.turnPoints : null,
        gone: s.gone,
        reaction: s.gone ? null : this.ratingReactions.get(s.id) ?? null,
      })),
      chat: this.chat
        .filter((l) => {
          if (l.to !== null) return l.to === me.id;
          if (l.kind !== 'secret') return true;
          return l.turn !== this.turnNo || this.phase !== 'draw' || inSecret;
        })
        .slice(-CHAT_SHOWN)
        .map(({ id, kind, playerId, text }) => ({ id, kind, playerId, text })),
      turnResult: this.turnResult,
      winnerIds: this.phase === 'gameOver' ? this.present().filter((s) => s.score === best).map((s) => s.id) : [],
    };
  }
}
