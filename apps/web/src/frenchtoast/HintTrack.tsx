import type { HintCard as Hint, ToastView } from '@friendslopped/frenchtoast';
import { AlienSprite } from './sprites.tsx';

/** IS NOT (deep navy) through to IS (sunny orange), like the cardboard track. */
const SLOT_COLORS = ['#173257', '#1f4f7a', '#2b9c9a', '#e9507a', '#f2702e', '#f7a325'];
export const SLOT_LABELS = ['Is not', 'Barely', 'Kinda', 'Fairly', 'Very', 'Is'];

export function HintCard({ text, isNew, selected, small }: { text: string; isNew?: boolean; selected?: boolean; small?: boolean }) {
  // Shrink long words to fit the card instead of breaking them mid-word.
  const longest = Math.max(4, ...text.split(' ').map((w) => w.length));
  return (
    <span style={{ ['--len' as string]: longest }} className={`hint-card ${isNew ? 'hint-card-new' : ''} ${selected ? 'hint-card-selected' : ''} ${small ? 'hint-card-sm' : ''}`}>
      <span className="hint-card-text">{text}</span>
      {isNew && <span className="hint-card-sticker">NEW</span>}
    </span>
  );
}

export function HintTrack({
  view,
  onSlot,
  armed,
  movingSlot,
}: {
  view: Pick<ToastView, 'track' | 'placedSlot' | 'tap' | 'round'>;
  /** Called when a slot is clicked; omit for a read-only track. */
  onSlot?: (slot: number, hint: Hint | null) => void;
  /** Something is selected, so empty slots are drop targets. */
  armed?: boolean;
  movingSlot?: number | null;
}) {
  return (
    <div className={`track ${armed ? 'track-armed' : ''}`} role="group" aria-label="Hint track, from IS NOT to IS">
      <div className="track-cap track-cap-not" aria-hidden>
        <AlienSprite mood="cold" color="#7fb0ff" />
        <b>IS NOT</b>
      </div>
      <ol className="track-slots">
        {view.track.map((hint, i) => {
          const tapped = view.tap?.slot === i && hint;
          const label = `${SLOT_LABELS[i]}${hint ? `: ${hint.text}` : ' (empty)'}`;
          return (
            <li key={i} className="track-slot" style={{ ['--slot' as string]: SLOT_COLORS[i] }}>
              <button
                type="button"
                className={`track-slot-btn ${movingSlot === i ? 'track-slot-moving' : ''}`}
                disabled={!onSlot}
                aria-label={label}
                onClick={() => onSlot?.(i, hint)}
              >
                <span className="track-slot-label">{SLOT_LABELS[i]}</span>
                {hint ? (
                  <span key={tapped ? `tap-${view.tap!.seq}` : 'still'} className={tapped ? 'track-tapped' : ''}>
                    <HintCard text={hint.text} isNew={view.placedSlot === i} selected={movingSlot === i} small />
                  </span>
                ) : (
                  <span className="track-empty" aria-hidden>
                    {armed ? '▼' : ''}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="track-cap track-cap-is" aria-hidden>
        <AlienSprite mood="close" color="#ffd23f" />
        <b>IS</b>
      </div>
    </div>
  );
}
