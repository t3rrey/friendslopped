export type ToastPhase = 'hint' | 'guess' | 'steal' | 'reveal' | 'gameOver';
export type ToastModeId = 'coop' | 'teams';
export type Team = 0 | 1;
export type DeckId = 'basic' | 'advanced' | 'mixed';
/** How the Alien answers a guess: repeat it (closer), repeat the closest guess (farther), "same!", or it's the word. */
export type Verdict = 'closer' | 'farther' | 'same' | 'correct';
export type EmoteId = 'close' | 'warm' | 'cold' | 'hmm' | 'wow' | 'oops';

export interface ToastConfig {
  /** Secret words per game; the Alien role rotates each word. */
  words: number;
  /** Length of each guessing round. */
  roundSeconds: number;
  deck: DeckId;
}

export interface ToastMode {
  id: ToastModeId;
  name: string;
  description: string;
  /** Seconds per phase. Guessing uses `config.roundSeconds`. */
  timings: { hint: number; steal: number; reveal: number };
}

export type ToastAction =
  /** Alien: put a card from the hand into an empty track slot (replaces this round's earlier pick). */
  | { type: 'placeHint'; card: number; slot: number }
  /** Alien: move a hint to another slot, swapping if it's taken. */
  | { type: 'moveHint'; from: number; to: number }
  /** Alien: shout "French Toast!" and start the timer. */
  | { type: 'begin' }
  | { type: 'guess'; text: string }
  | { type: 'judge'; guessId: number; verdict: Verdict }
  /** Alien: correct the closest guess to an earlier one (null = back to French Toast). */
  | { type: 'setClosest'; guessId: number | null }
  | { type: 'emote'; emote: EmoteId }
  | { type: 'tap'; slot: number }
  | { type: 'ready' }
  /** Host only: skip the rest of the current phase. */
  | { type: 'advance' };

export interface GuessEntry {
  kind: 'guess';
  id: number;
  playerId: string;
  text: string;
  round: number;
  team: Team | null;
  /** null while waiting for the Alien; 'timeout' if the timer ran out first. */
  verdict: Verdict | 'timeout' | null;
  /** What the Alien repeated back. */
  echo: string | null;
}

export interface NoteEntry {
  kind: 'note';
  id: number;
  round: number;
  text: string;
  tone: 'round' | 'correction' | 'info';
}

export type FeedEntry = GuessEntry | NoteEntry;

export interface HintCard {
  text: string;
  round: number;
}

export interface WordResult {
  word: string;
  solved: boolean;
  /** Round the word was cracked in (1–6). */
  round: number | null;
  solverId: string | null;
  /** Teams: the team that cracked it. */
  team: Team | null;
  /** Co-op toast points: 6 for round 1 down to 1 for round 6. */
  points: number;
  note: string;
}

export interface ToastPlayerView {
  id: string;
  name: string;
  seat: number;
  team: Team | null;
  /** Words this player has cracked. */
  cracked: number;
  ready: boolean;
  gone: boolean;
}

export interface ToastView {
  mode: ToastMode;
  config: ToastConfig;
  phase: ToastPhase;
  /** 1–6 within the current word. */
  round: number;
  maxRounds: number;
  wordIndex: number;
  totalWords: number;
  phaseEndsAt: number;
  meId: string;
  /** The Alien giving hints and judging right now. */
  alienId: string;
  /** Teams: each team's Alien. Co-op: just the one. */
  alienIds: string[];
  activeTeam: Team | null;
  /** Teams: the team making the last-chance guess. */
  stealTeam: Team | null;
  /** Only Aliens see it until the reveal. */
  secret: string | null;
  /** The active Alien's six cards during the hint phase. */
  hand: string[] | null;
  /** Slot of the hint placed this round, if any. */
  placedSlot: number | null;
  track: (HintCard | null)[];
  closest: { text: string; guessId: number | null; playerId: string | null };
  feed: FeedEntry[];
  /** Latest Alien reaction / hint tap; `at` is server time so clients only animate fresh ones. */
  emote: { id: EmoteId; seq: number; at: number } | null;
  tap: { slot: number; seq: number; at: number } | null;
  canGuess: boolean;
  myPending: number;
  maxPending: number;
  players: ToastPlayerView[];
  teams: { name: string; score: number }[];
  crewScore: number;
  maxCrewScore: number;
  history: WordResult[];
  /** The word just finished, during the reveal. */
  result: WordResult | null;
  winnerTeam: Team | null;
  /** Co-op end-of-game toastiness. */
  rank: string | null;
}
