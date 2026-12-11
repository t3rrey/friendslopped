import { decode, encode, type GameResult } from '@friendslopped/shared';
import type {
  EmoteId,
  FeedEntry,
  GuessEntry,
  HintCard,
  Team,
  ToastAction,
  ToastConfig,
  ToastMode,
  ToastModeId,
  ToastPhase,
  ToastView,
  Verdict,
  WordResult,
} from './types.ts';
import { HINTS, NOUNS } from './decks.ts';

export const MAX_PLAYERS = 12;
export const MIN_PLAYERS: Record<ToastModeId, number> = { coop: 2, teams: 4 };
export const MAX_ROUNDS = 6;
export const TRACK_SLOTS = 6;
export const HAND_SIZE = 6;
/** Guesses a player can have waiting for the Alien at once, so the Alien isn't buried. */
export const MAX_PENDING = 2;
export const START_GUESS = 'French Toast';
const GUESS_MAX = 40;
const FEED_SHOWN = 80;
const EMOTE_IDS: EmoteId[] = ['close', 'warm', 'cold', 'hmm', 'wow', 'oops'];
const VERDICTS: Verdict[] = ['closer', 'farther', 'same', 'correct'];

export const MODES: ToastMode[] = [
  {
    id: 'coop',
    name: 'Co-op',
    description: 'One Alien, everyone else guesses. The whole crew wins or loses together.',
    timings: { hint: 60, steal: 0, reveal: 20 },
  },
  {
    id: 'teams',
    name: 'Teams',
    description: 'Two teams, two Aliens, one word. Teams take turns. Miss in round 6 and the other team gets one guess to steal.',
    timings: { hint: 60, steal: 45, reveal: 20 },
  },
];

export const DEFAULT_CONFIG: ToastConfig = { words: 3, roundSeconds: 45, deck: 'basic' };
export const TEAM_NAMES = ['Syrup Team', 'Butter Team'] as const;
export const ROUND_SECONDS = { min: 30, max: 90, step: 15 } as const;

export function getMode(id: string): ToastMode {
  return MODES.find((m) => m.id === id) ?? MODES[0]!;
}

export function normalizeConfig(raw: unknown, prev: ToastConfig = DEFAULT_CONFIG): ToastConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
  const seconds = num(src.roundSeconds, ROUND_SECONDS.min, ROUND_SECONDS.max, prev.roundSeconds);
  const deck = src.deck === 'basic' || src.deck === 'advanced' || src.deck === 'mixed' ? src.deck : prev.deck;
  return {
    words: num(src.words, 1, 10, prev.words),
    roundSeconds: Math.round(seconds / ROUND_SECONDS.step) * ROUND_SECONDS.step,
    deck,
  };
}

export function validateConfig(_config: ToastConfig, playerCount: number, modeId: string): string | null {
  const mode = getMode(modeId);
  const min = MIN_PLAYERS[mode.id];
  if (playerCount < min) return `${mode.name} needs at least ${min} players (have ${playerCount}).`;
  if (playerCount > MAX_PLAYERS) return `At most ${MAX_PLAYERS} players.`;
  return null;
}

/** Lowercase, drop articles and punctuation, and singularise, so "The Scissors!" matches "scissors". */
export function normalizeGuess(raw: string): string {
  const words = raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  while (words.length > 1 && ['a', 'an', 'the', 'some', 'my', 'your'].includes(words[0]!)) words.shift();
  return words.map(singular).join('');
}

function singular(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (/(ch|sh|x|ss|z)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) return w.slice(0, -1);
  return w;
}

export const isMatch = (guess: string, secret: string) => normalizeGuess(guess) === normalizeGuess(secret);

/** Co-op rank from the crew's share of the best possible score. */
export function rankFor(score: number, max: number): string {
  const r = max ? score / max : 0;
  if (r >= 0.75) return 'Golden Brown';
  if (r >= 0.5) return 'Perfectly Toasted';
  if (r >= 0.25) return 'Lightly Toasted';
  if (r > 0) return 'Barely Warm';
  return 'Soggy Bread';
}

interface Seat {
  id: string;
  name: string;
  seat: number;
  team: Team | null;
  cracked: number;
  ready: boolean;
  gone: boolean;
}

export interface FrenchToastOptions {
  players: { id: string; name: string }[];
  config: ToastConfig;
  modeId: string;
  now: number;
  random?: () => number;
}

/**
 * French Toast: an Alien who only speaks by comparison. The Alien sees a
 * secret noun. Each round they pick 1 of 6 hint cards and place it on a
 * six-step IS NOT ↔ IS track. Earthlings then shout guesses for a timed
 * round; for each one the Alien repeats either that guess (it's closer than
 * the closest so far) or the closest guess. "French Toast" starts as the
 * closest. Crack the word within six rounds to win.
 *
 * Co-op: one Alien per word, rotating; the crew scores 7 − round per word.
 * Teams: each team has an Alien. Teams alternate rounds; only the active team
 *   guesses. If nobody gets it by round 6, the other team gets one guess to
 *   steal, and a miss means both lose the word.
 */
export class FrenchToastGame {
  readonly mode: ToastMode;
  readonly config: ToastConfig;
  phase: ToastPhase = 'hint';
  round = 0;
  wordIndex = 0;
  phaseEndsAt = 0;
  private seats: Seat[];
  private random: () => number;
  private nouns: string[];
  private hintDeck: string[] = [];
  private secret = '';
  private hand: string[] = [];
  private placedSlot: number | null = null;
  private track: (HintCard | null)[] = [];
  private feed: FeedEntry[] = [];
  private nextId = 1;
  private closest: ToastView['closest'] = { text: START_GUESS, guessId: null, playerId: null };
  private emote: ToastView['emote'] = null;
  private tap: ToastView['tap'] = null;
  private seq = 0;
  /** Co-op: index into seats for the next Alien. Teams: per-team rotation. */
  private alienCursor = 0;
  private teamCursor: [number, number] = [0, 0];
  /** Co-op: [alien]. Teams: [team 0's alien, team 1's alien]. */
  private aliens: string[] = [];
  /** Players who already saw this word's secret as an Alien before leaving and rejoining. */
  private formerAliens: string[] = [];
  private firstTeam: Team = 0;
  private activeTeam: Team = 0;
  private stealTeam: Team | null = null;
  private teamScores: [number, number] = [0, 0];
  private history: WordResult[] = [];
  private result: WordResult | null = null;

  /** Plain-JSON copy of the whole game, so a match can live outside one process. */
  snapshot(): unknown {
    return encode(this);
  }

  static restore(data: unknown): FrenchToastGame {
    const game = Object.assign(Object.create(FrenchToastGame.prototype) as FrenchToastGame, decode(data));
    game.random = Math.random;
    game.formerAliens ??= [];
    return game;
  }

  constructor(opts: FrenchToastOptions) {
    const error = validateConfig(opts.config, opts.players.length, opts.modeId);
    if (error) throw new Error(error);
    this.mode = getMode(opts.modeId);
    this.config = opts.config;
    this.random = opts.random ?? Math.random;
    const pool =
      opts.config.deck === 'mixed' ? [...NOUNS.basic, ...NOUNS.advanced] : [...NOUNS[opts.config.deck]];
    this.nouns = this.shuffle(pool);

    const order = this.shuffle(opts.players.map((_, i) => i));
    this.seats = opts.players.map((p, i) => ({
      id: p.id,
      name: p.name,
      seat: i,
      team: this.mode.id === 'teams' ? ((order.indexOf(i) % 2) as Team) : null,
      cracked: 0,
      ready: false,
      gone: false,
    }));
    this.alienCursor = Math.floor(this.random() * this.seats.length);
    this.firstTeam = this.random() < 0.5 ? 0 : 1;
    this.startWord(opts.now);
  }

  private shuffle<T>(xs: T[]): T[] {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [xs[i], xs[j]] = [xs[j]!, xs[i]!];
    }
    return xs;
  }

  private seat(id: string) {
    return this.seats.find((s) => s.id === id);
  }

  private present() {
    return this.seats.filter((s) => !s.gone);
  }

  private teamMembers(team: Team) {
    return this.present().filter((s) => s.team === team);
  }

  private get alienId() {
    return this.mode.id === 'teams' ? this.aliens[this.activeTeam]! : this.aliens[0]!;
  }

  private isAlien(id: string) {
    return this.aliens.includes(id);
  }

  /** Who may guess right now. */
  private guessers() {
    if (this.phase === 'steal') {
      return this.teamMembers(this.stealTeam!).filter((s) => !this.isAlien(s.id) && !this.formerAliens.includes(s.id));
    }
    return this.present().filter(
      (s) => !this.isAlien(s.id) && !this.formerAliens.includes(s.id) && (this.mode.id === 'coop' || s.team === this.activeTeam),
    );
  }

  isOver() {
    return this.phase === 'gameOver';
  }

  // ---- flow ----------------------------------------------------------------

  private enter(phase: ToastPhase, now: number) {
    this.phase = phase;
    const seconds =
      phase === 'gameOver' ? 0 : phase === 'guess' ? this.config.roundSeconds : this.mode.timings[phase];
    this.phaseEndsAt = phase === 'gameOver' ? 0 : now + seconds * 1000;
    for (const s of this.seats) s.ready = false;
  }

  private note(text: string, tone: 'round' | 'correction' | 'info') {
    this.feed.push({ kind: 'note', id: this.nextId++, round: this.round, text, tone });
  }

  private pickAlien(team: Team | null): string | null {
    const pool = team === null ? this.present() : this.teamMembers(team);
    if (!pool.length) return null;
    if (team === null) {
      // Walk the seat order from the cursor, skipping anyone who left.
      for (let k = 0; k < this.seats.length; k++) {
        const s = this.seats[(this.alienCursor + k) % this.seats.length]!;
        if (!s.gone) {
          this.alienCursor = (this.alienCursor + k + 1) % this.seats.length;
          return s.id;
        }
      }
      return null;
    }
    return pool[this.teamCursor[team]++ % pool.length]!.id;
  }

  private startWord(now: number) {
    this.wordIndex++;
    if (this.nouns.length === 0) this.nouns = this.shuffle([...NOUNS.basic, ...NOUNS.advanced]);
    this.secret = this.nouns.pop()!;
    this.hintDeck = this.shuffle([...HINTS]);
    this.track = Array.from({ length: TRACK_SLOTS }, () => null);
    this.feed = [];
    this.closest = { text: START_GUESS, guessId: null, playerId: null };
    this.emote = null;
    this.tap = null;
    this.result = null;
    this.stealTeam = null;
    this.formerAliens = [];
    this.round = 0;
    if (this.mode.id === 'teams') {
      const a = this.pickAlien(0);
      const b = this.pickAlien(1);
      if (!a || !b) return this.enter('gameOver', now);
      this.aliens = [a, b];
      // Alternate which team opens each word.
      this.activeTeam = ((this.firstTeam + this.wordIndex - 1) % 2) as Team;
      this.activeTeam = (1 - this.activeTeam) as Team; // startRound flips it back
    } else {
      const a = this.pickAlien(null);
      if (!a) return this.enter('gameOver', now);
      this.aliens = [a];
    }
    this.startRound(now);
  }

  private startRound(now: number) {
    this.round++;
    if (this.mode.id === 'teams') this.activeTeam = (1 - this.activeTeam) as Team;
    if (this.hintDeck.length < HAND_SIZE) this.hintDeck = this.shuffle([...HINTS]);
    const onTrack = new Set(this.track.filter(Boolean).map((h) => h!.text));
    this.hand = [];
    while (this.hand.length < HAND_SIZE && this.hintDeck.length) {
      const card = this.hintDeck.pop()!;
      if (!onTrack.has(card)) this.hand.push(card);
    }
    this.placedSlot = null;
    const team = this.mode.id === 'teams' ? ` · ${TEAM_NAMES[this.activeTeam]}` : '';
    this.note(`Round ${this.round}${team}`, 'round');
    this.enter('hint', now);
  }

  tick(now: number): boolean {
    if (this.phase === 'gameOver' || now < this.phaseEndsAt) return false;
    this.advance(now);
    return true;
  }

  private advance(now: number) {
    switch (this.phase) {
      case 'hint':
        if (this.placedSlot === null) this.autoPlace();
        return this.beginGuessing(now);
      case 'guess':
        return this.endRound(now);
      case 'steal':
        this.finishWord(null, null, 'Time ran out on the steal. Nobody gets this one.');
        return this.enter('reveal', now);
      case 'reveal':
        return this.nextWord(now);
      case 'gameOver':
        return;
    }
  }

  private autoPlace() {
    const free = this.track.map((h, i) => (h ? -1 : i)).filter((i) => i >= 0);
    if (!free.length || !this.hand.length) return;
    const slot = free[Math.floor(this.random() * free.length)]!;
    this.track[slot] = { text: this.hand[0]!, round: this.round };
    this.placedSlot = slot;
  }

  private beginGuessing(now: number) {
    this.hand = [];
    const placed = this.placedSlot !== null ? this.track[this.placedSlot] : null;
    if (placed) this.note(`New hint: ${placed.text}`, 'info');
    this.enter('guess', now);
  }

  private endRound(now: number) {
    for (const e of this.feed) if (e.kind === 'guess' && e.verdict === null) e.verdict = 'timeout';
    if (this.round < MAX_ROUNDS) return this.startRound(now);
    if (this.mode.id === 'teams') {
      this.stealTeam = (1 - this.activeTeam) as Team;
      this.note(`${TEAM_NAMES[this.stealTeam]} gets one guess to steal!`, 'info');
      return this.enter('steal', now);
    }
    this.finishWord(null, null, 'Six rounds and no luck. The Alien flies home confused.');
    this.enter('reveal', now);
  }

  private finishWord(solverId: string | null, team: Team | null, note: string) {
    const solved = solverId !== null;
    const points = solved && this.mode.id === 'coop' ? MAX_ROUNDS + 1 - this.round : 0;
    if (solved) {
      const solver = this.seat(solverId);
      if (solver) solver.cracked++;
      if (this.mode.id === 'teams' && team !== null) this.teamScores[team]++;
    }
    this.result = { word: this.secret, solved, round: solved ? this.round : null, solverId, team, points, note };
    this.history.push(this.result);
  }

  private nextWord(now: number) {
    const enough = this.mode.id === 'teams' ? this.teamMembers(0).length >= 2 && this.teamMembers(1).length >= 2 : this.present().length >= 2;
    if (this.wordIndex >= this.config.words || !enough) return this.enter('gameOver', now);
    this.startWord(now);
  }

  // ---- input ---------------------------------------------------------------

  handle(playerId: string, action: ToastAction, ctx: { now: number; isHost: boolean }): string | null {
    const me = this.seat(playerId);
    if (!me || me.gone) return 'You are not in this game.';
    if (!action || typeof action !== 'object') return 'Bad action.';
    const isActiveAlien = me.id === this.alienId;

    switch (action.type) {
      case 'advance':
        if (!ctx.isHost) return 'Only the host can skip ahead.';
        if (this.phase !== 'gameOver') this.advance(ctx.now);
        return null;

      case 'placeHint': {
        if (this.phase !== 'hint' || !isActiveAlien) return 'Only the Alien places hints.';
        const { card, slot } = action;
        if (!Number.isInteger(card) || card < 0 || card >= this.hand.length) return 'Pick a card from your hand.';
        if (!Number.isInteger(slot) || slot < 0 || slot >= TRACK_SLOTS) return 'Pick a space on the track.';
        if (this.track[slot] && slot !== this.placedSlot) return 'Only one hint fits in each space.';
        // Swapping picks returns the earlier card to the hand.
        if (this.placedSlot !== null) {
          this.hand.push(this.track[this.placedSlot]!.text);
          this.track[this.placedSlot] = null;
        }
        const [text] = this.hand.splice(card, 1);
        this.track[slot] = { text: text!, round: this.round };
        this.placedSlot = slot;
        return null;
      }
      case 'moveHint': {
        if (this.phase !== 'hint' || !isActiveAlien) return 'You can only move hints between rounds.';
        const { from, to } = action;
        const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < TRACK_SLOTS;
        if (!ok(from) || !ok(to) || !this.track[from]) return 'Nothing to move there.';
        [this.track[from], this.track[to]] = [this.track[to]!, this.track[from]!];
        if (this.placedSlot === from) this.placedSlot = to;
        else if (this.placedSlot === to) this.placedSlot = from;
        return null;
      }
      case 'begin':
        if (this.phase !== 'hint' || !isActiveAlien) return null;
        if (this.placedSlot === null) return 'Place a hint on the track first.';
        this.beginGuessing(ctx.now);
        return null;

      case 'guess':
        return this.guess(me, action.text, ctx.now);

      case 'judge': {
        if (this.phase !== 'guess' || !isActiveAlien) return 'Only the Alien judges guesses.';
        if (!VERDICTS.includes(action.verdict)) return 'Bad verdict.';
        const g = this.findGuess(action.guessId);
        if (!g || g.verdict !== null) return 'That guess was already answered.';
        g.verdict = action.verdict;
        if (action.verdict === 'correct') {
          g.echo = this.secret;
          this.solve(g, ctx.now);
        } else if (action.verdict === 'closer') {
          g.echo = g.text;
          this.closest = { text: g.text, guessId: g.id, playerId: g.playerId };
        } else {
          g.echo = action.verdict === 'same' ? 'Same!' : this.closest.text;
        }
        return null;
      }
      case 'setClosest': {
        if ((this.phase !== 'guess' && this.phase !== 'hint') || !isActiveAlien) return 'Only the Alien can make corrections.';
        if (action.guessId === null) {
          this.closest = { text: START_GUESS, guessId: null, playerId: null };
        } else {
          const g = this.findGuess(action.guessId);
          if (!g || g.verdict === null || g.verdict === 'timeout') return 'Pick a guess the Alien has heard.';
          this.closest = { text: g.text, guessId: g.id, playerId: g.playerId };
        }
        this.note(`Correction! Closest is now “${this.closest.text}”.`, 'correction');
        return null;
      }
      case 'emote':
        if (!isActiveAlien || (this.phase !== 'guess' && this.phase !== 'hint')) return null;
        if (!EMOTE_IDS.includes(action.emote)) return 'Unknown emote.';
        this.emote = { id: action.emote, seq: ++this.seq, at: ctx.now };
        return null;

      case 'tap':
        if (!isActiveAlien || (this.phase !== 'guess' && this.phase !== 'hint')) return null;
        if (!Number.isInteger(action.slot) || !this.track[action.slot]) return null;
        this.tap = { slot: action.slot, seq: ++this.seq, at: ctx.now };
        return null;

      case 'ready':
        if (this.phase !== 'reveal') return null;
        me.ready = true;
        if (this.present().every((s) => s.ready)) this.advance(ctx.now);
        return null;

      default:
        return 'Unknown action.';
    }
  }

  private findGuess(id: unknown): GuessEntry | undefined {
    return this.feed.find((e): e is GuessEntry => e.kind === 'guess' && e.id === id);
  }

  private pendingOf(id: string) {
    return this.feed.filter((e) => e.kind === 'guess' && e.playerId === id && e.verdict === null).length;
  }

  private guess(me: Seat, raw: unknown, now: number): string | null {
    if (this.phase !== 'guess' && this.phase !== 'steal') return 'Wait for the Alien to say “French Toast!”';
    if (!this.guessers().includes(me)) {
      if (this.formerAliens.includes(me.id)) return 'You already know this word — wait for the next one!';
      return this.isAlien(me.id) ? 'Aliens can only repeat guesses!' : "It's not your team's turn to guess.";
    }
    const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, GUESS_MAX) : '';
    if (!normalizeGuess(text)) return 'Type a guess first.';
    const key = normalizeGuess(text);
    const dupe = this.feed.find((e): e is GuessEntry => e.kind === 'guess' && normalizeGuess(e.text) === key && e.verdict !== 'timeout');
    if (dupe && this.phase === 'guess') return `“${dupe.text}” was already guessed.`;
    if (this.phase === 'guess' && this.pendingOf(me.id) >= MAX_PENDING) return 'Let the Alien catch up first!';

    const entry: GuessEntry = {
      kind: 'guess',
      id: this.nextId++,
      playerId: me.id,
      text,
      round: this.round,
      team: me.team,
      verdict: null,
      echo: null,
    };
    this.feed.push(entry);
    if (isMatch(text, this.secret)) {
      entry.verdict = 'correct';
      entry.echo = this.secret;
      this.solve(entry, now);
    } else if (this.phase === 'steal') {
      entry.verdict = 'farther';
      entry.echo = this.closest.text;
      this.finishWord(null, null, `“${text}” wasn't it. Both teams lose this word!`);
      this.enter('reveal', now);
    }
    return null;
  }

  private solve(g: GuessEntry, now: number) {
    for (const e of this.feed) if (e.kind === 'guess' && e.verdict === null) e.verdict = 'timeout';
    const who = this.seat(g.playerId)?.name ?? 'Someone';
    const stole = this.phase === 'steal';
    const team = this.mode.id === 'teams' ? (this.seat(g.playerId)?.team ?? null) : null;
    const note = stole
      ? `${who} stole it for ${TEAM_NAMES[team!]}!`
      : this.mode.id === 'teams'
        ? `${who} cracked it for ${TEAM_NAMES[team!]} in round ${this.round}!`
        : `${who} cracked it in round ${this.round}!`;
    this.finishWord(g.playerId, team, note);
    this.enter('reveal', now);
  }

  playerLeft(playerId: string, now: number) {
    const s = this.seat(playerId);
    if (!s || s.gone || this.phase === 'gameOver') return;
    s.gone = true;
    if (this.mode.id === 'teams') {
      const team = s.team!;
      const left = this.teamMembers(team);
      if (left.length === 0) return this.enter('gameOver', now);
      // A team that loses its Alien hands the word to a teammate.
      if (this.aliens[team] === s.id) {
        if (!this.formerAliens.includes(s.id)) this.formerAliens.push(s.id);
        this.aliens[team] = left[0]!.id;
        this.note(`${left[0]!.name} takes over as ${TEAM_NAMES[team]}'s Alien.`, 'info');
      }
    } else {
      if (this.present().length < 2) return this.enter('gameOver', now);
      if (this.aliens[0] === s.id && this.phase !== 'reveal') {
        this.finishWord(null, null, 'The Alien flew home early. Word skipped.');
        return this.enter('reveal', now);
      }
    }
    if (this.phase === 'reveal' && this.present().every((p) => p.ready)) this.advance(now);
  }

  /** Brings back a player who was marked gone so they resume playing with their team and stats. */
  playerRejoined(playerId: string): boolean {
    const s = this.seat(playerId);
    if (!s) return false;
    if (this.phase === 'gameOver' || !s.gone) return true;
    s.gone = false;
    s.ready = false;
    this.note(`${s.name} rejoined the game.`, 'info');
    return true;
  }

  // ---- views ---------------------------------------------------------------

  /**
   * Teams: the team with more words places 1st (a tie places everyone 1st).
   * Co-op: one crew, so nobody has an opponent. A crew that's at least Perfectly Toasted wins.
   */
  outcome(): GameResult | null {
    if (this.phase !== 'gameOver') return null;
    const cracked = (s: Seat) => `${s.cracked} word${s.cracked === 1 ? '' : 's'} cracked`;
    if (this.mode.id === 'coop') {
      const crewScore = this.history.reduce((sum, r) => sum + r.points, 0);
      const won = crewScore > 0 && crewScore * 2 >= this.maxCrewScore();
      return {
        entries: this.seats.map((s) => ({
          id: s.id,
          name: s.name,
          place: s.gone ? 2 : 1,
          won: won && !s.gone,
          team: 'Crew',
          score: crewScore,
          detail: cracked(s),
          left: s.gone,
        })),
      };
    }
    const [a, b] = this.teamScores;
    const team: Team | null = a === b ? null : a > b ? 0 : 1;
    return {
      entries: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        place: team === null || s.team === team ? 1 : 2,
        won: team !== null && s.team === team,
        team: s.team === null ? null : TEAM_NAMES[s.team],
        score: null,
        detail: s.team === null ? cracked(s) : `${TEAM_NAMES[s.team]}, ${cracked(s)}`,
        left: s.gone,
      })),
    };
  }

  private maxCrewScore() {
    return this.history.length * MAX_ROUNDS;
  }

  view(playerId: string): ToastView {
    const me = this.seat(playerId) ?? this.seats[0]!;
    const revealed = this.phase === 'reveal' || this.phase === 'gameOver';
    const iAmAlien = this.isAlien(me.id);
    const iKnowSecret = iAmAlien || this.formerAliens.includes(me.id);
    const isActiveAlien = me.id === this.alienId;
    const crewScore = this.history.reduce((sum, r) => sum + r.points, 0);
    const [a, b] = this.teamScores;
    const winnerTeam: Team | null =
      this.phase === 'gameOver' && this.mode.id === 'teams' && a !== b ? (a > b ? 0 : 1) : null;
    return {
      mode: this.mode,
      config: this.config,
      phase: this.phase,
      round: this.round,
      maxRounds: MAX_ROUNDS,
      wordIndex: this.wordIndex,
      totalWords: this.config.words,
      phaseEndsAt: this.phaseEndsAt,
      meId: me.id,
      alienId: this.alienId,
      alienIds: [...this.aliens],
      activeTeam: this.mode.id === 'teams' ? this.activeTeam : null,
      stealTeam: this.stealTeam,
      secret: revealed || iKnowSecret ? this.secret : null,
      hand: this.phase === 'hint' && isActiveAlien ? [...this.hand] : null,
      placedSlot: this.phase === 'hint' ? this.placedSlot : null,
      track: this.track.map((h) => (h ? { ...h } : null)),
      closest: { ...this.closest },
      feed: this.feed.slice(-FEED_SHOWN).map((e) => ({ ...e })),
      emote: this.emote,
      tap: this.tap,
      canGuess: (this.phase === 'guess' || this.phase === 'steal') && this.guessers().includes(me),
      myPending: this.pendingOf(me.id),
      maxPending: MAX_PENDING,
      players: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        seat: s.seat,
        team: s.team,
        cracked: s.cracked,
        ready: s.ready,
        gone: s.gone,
      })),
      teams: this.mode.id === 'teams' ? TEAM_NAMES.map((name, i) => ({ name, score: this.teamScores[i]! })) : [],
      crewScore,
      maxCrewScore: this.maxCrewScore(),
      history: this.history.map((r) => ({ ...r })),
      result: revealed ? this.result : null,
      winnerTeam,
      rank: this.phase === 'gameOver' && this.mode.id === 'coop' ? rankFor(crewScore, this.maxCrewScore()) : null,
    };
  }
}
