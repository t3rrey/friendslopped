import type { DoodleView, DrawingRating } from '@friendslopped/doodle';
import { gameAction } from '../net.ts';

export function DrawingReactions({ view }: { view: DoodleView }) {
  if (view.phase === 'choose' || (view.phase === 'turnEnd' && !view.turnResult?.word)) return null;
  const isDrawer = view.drawerId === view.meId;
  const canRate = !isDrawer && !view.players.find((p) => p.id === view.meId)?.gone && view.phase !== 'gameOver';
  const { likes, dislikes, mine } = view.ratings;

  function rate(rating: DrawingRating) {
    gameAction({ type: 'rate', turnId: view.turnId, rating: mine === rating ? null : rating });
  }

  return (
    <div className="drawing-reactions" role="group" aria-label="Drawing rating">
      <span>{isDrawer ? 'Your drawing' : canRate ? 'Rate this drawing' : 'Drawing rating'}</span>
      <div className="drawing-rating-buttons">
        <button type="button" className="drawing-rating rating-like" disabled={!canRate} aria-pressed={mine === 'like'} onClick={() => rate('like')}>
          <span aria-hidden="true">👍</span> Like <b>{likes}</b>
        </button>
        <button type="button" className="drawing-rating rating-dislike" disabled={!canRate} aria-pressed={mine === 'dislike'} onClick={() => rate('dislike')}>
          <span aria-hidden="true">👎</span> Dislike <b>{dislikes}</b>
        </button>
      </div>
      <span className="sr-only" role="status">{likes} likes and {dislikes} dislikes{mine ? `. You ${mine} this drawing.` : '.'}</span>
    </div>
  );
}
