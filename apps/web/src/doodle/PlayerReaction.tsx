import { DRAWING_REACTION_MS, type DrawingReaction } from '@friendslopped/doodle';
import { useSecondsUntil } from '../net.ts';

export function PlayerReaction({ reaction, name }: { reaction: DrawingReaction; name: string }) {
  const seconds = useSecondsUntil(reaction.at + DRAWING_REACTION_MS);
  if (!seconds) return null;

  return (
    <span
      className={`player-reaction player-reaction-${reaction.rating}`}
      role="status"
      aria-label={`${name} ${reaction.rating === 'like' ? 'liked' : 'disliked'} the drawing`}
    >
      <span aria-hidden="true">{reaction.rating === 'like' ? '👍' : '👎'}</span>
    </span>
  );
}
