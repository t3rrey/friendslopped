export type DoodlePhase = 'choose' | 'draw' | 'turnEnd' | 'gameOver';
export type DoodleModeId = 'classic' | 'blitz';
export type TurnEndReason = 'allGuessed' | 'timeUp' | 'drawerLeft' | 'skipped';
export type DrawingRating = 'like' | 'dislike';

export interface DrawingReaction {
  id: number;
  rating: DrawingRating;
  at: number;
}

export const DRAWING_REACTION_MS = 3000;

export type ChaosId =
  | 'oneColour'
  | 'giantBrush'
  | 'memory'
  | 'tinyBrush'
  | 'noErasing'
  | 'speedDraw'
  | 'upsideDown'
  | 'rainbow'
  | 'blindfold'
  | 'shakyHands'
  | 'strokeLimit';
export interface ChaosChallenge {
  id: ChaosId;
  name: string;
  description: string;
  icon: string;
}

export interface DoodleConfig {
  rounds: number;
  /** Seconds the drawer gets each turn. */
  drawTime: number;
  /** How many words the drawer picks from. */
  wordChoices: number;
  /** Letters revealed over the course of a turn. */
  hints: number;
  /** Comma- or newline-separated words added by the host. */
  customWords: string;
  customOnly: boolean;
  /** Give half the players a chaos challenge each round. */
  chaosRounds: boolean;
}

export interface DoodleMode {
  id: DoodleModeId;
  name: string;
  description: string;
  chooseSeconds: number;
  turnEndSeconds: number;
  /** Once someone guesses, the clock drops to this many seconds (Blitz). */
  rushSeconds: number | null;
}

/** One piece of a drawing. Coordinates are on a fixed CANVAS_W × CANVAS_H board. */
export type DrawOp =
  /** A polyline in palette colour `c`, width `w`. `s` groups the pieces of one stroke for undo. */
  | { k: 'line'; s: number; c: number; w: number; p: number[] }
  | { k: 'fill'; s: number; c: number; x: number; y: number };

export type DoodleAction =
  | { type: 'choose'; index: number }
  | { type: 'draw'; op: DrawOp }
  | { type: 'undo' }
  | { type: 'clear' }
  | { type: 'chat'; text: string }
  /** One rating per guesser for this turn; null removes their rating. */
  | { type: 'rate'; turnId: number; rating: DrawingRating | null }
  /** Host only: skip the rest of the current phase. */
  | { type: 'advance' };

/**
 * Relayed to everyone but the drawer as strokes happen, without a full lobby update.
 * `rev` is the canvas revision after the change, so clients can drop events a snapshot already covers.
 */
export type DoodleEvent = ({ kind: 'op'; op: DrawOp } | { kind: 'undo' } | { kind: 'clear' }) & { rev: number };

/**
 * chat: a guess or message everyone sees. secret: only the drawer and players who
 * already guessed see it. close: a private "you're close" note. guessed/system/word: announcements.
 */
export type ChatKind = 'chat' | 'secret' | 'close' | 'guessed' | 'system' | 'word';

export interface ChatLine {
  id: number;
  kind: ChatKind;
  playerId: string | null;
  text: string;
}

export interface DoodlePlayerView {
  id: string;
  name: string;
  seat: number;
  score: number;
  guessed: boolean;
  /** Points earned this turn, shown once the turn ends. */
  turnPoints: number | null;
  gone: boolean;
  /** Most recent rating reaction; clients only show it briefly after `at`. */
  reaction: DrawingReaction | null;
}

export interface DoodleView {
  mode: DoodleMode;
  drawTime: number;
  phase: DoodlePhase;
  round: number;
  totalRounds: number;
  phaseEndsAt: number;
  meId: string;
  drawerId: string;
  /** Identifies the drawing so delayed ratings cannot reach the next turn. */
  turnId: number;
  ratings: { likes: number; dislikes: number; mine: DrawingRating | null };
  chaos: ChaosChallenge | null;
  /** Server deadline for the Memory Test word to disappear; null in other challenges. */
  wordHidesAt: number | null;
  /** Strokes the drawer has left in a Ten Strokes challenge; null in other challenges. */
  strokesLeft: number | null;
  /** Drawer only, while choosing. */
  choices: string[] | null;
  /** The word, for the drawer, players who guessed it, and everyone once the turn ends. */
  word: string | null;
  /** The word with unrevealed letters as `_`. Empty while the drawer is choosing. */
  hint: string;
  canvas: DrawOp[];
  /** Bumped on every change to the canvas, across the whole game. */
  canvasRev: number;
  players: DoodlePlayerView[];
  chat: ChatLine[];
  turnResult: { word: string; reason: TurnEndReason } | null;
  winnerIds: string[];
}
