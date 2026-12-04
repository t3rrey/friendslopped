import { DRAWING_REACTION_MS, type DoodleView, type DrawingRating } from '@friendslopped/doodle';

/** Play once for a fresh reaction, never for reconnects, expired popups or unchanged snapshots. */
export function drawingRatingCue(previous: DoodleView | null | undefined, next: DoodleView, now: number): DrawingRating | null {
  if (!previous || previous.turnId !== next.turnId || (next.phase !== 'draw' && next.phase !== 'turnEnd')) return null;
  const before = new Map(previous.players.map((p) => [p.id, p.reaction?.id]));
  const newest = next.players
    .flatMap((p) => p.reaction && !p.gone && p.reaction.id !== before.get(p.id) && p.reaction.at + DRAWING_REACTION_MS > now ? [p.reaction] : [])
    .sort((a, b) => b.id - a.id)[0];
  return newest?.rating ?? null;
}
