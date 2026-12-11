import { useState, type CSSProperties } from 'react';
import { CHAOS_CHALLENGES, MEMORY_PEEK_MS, type ChaosChallenge, type DoodleView } from '@friendslopped/doodle';
import { getState, useSecondsUntil } from '../net.ts';
import { ChaosArt } from './chaosArt.tsx';

/** Height of one icon in the reveal reel; keep in step with `.chaos-reel` in wii.css. */
const REEL_ITEM_PX = 72;

/** The compact chaos bar above the board while someone draws. */
export function ChaosBanner({ view }: { view: DoodleView }) {
  const challenge = view.chaos;
  if (!challenge || view.phase !== 'draw') return null;
  const isDrawer = view.drawerId === view.meId;

  return (
    // Keyed by turn so the entrance plays once per challenge.
    <section key={view.turnId} className={`chaos-banner chaos-${challenge.id}`} aria-label={`Chaos challenge: ${challenge.name}`}>
      <span className="chaos-icon" aria-hidden="true">
        <ChaosArt challenge={challenge} />
      </span>
      <div className="chaos-banner-text">
        <small>{isDrawer ? 'Your chaos challenge' : 'Chaos challenge'}</small>
        <strong>{challenge.name}</strong>
        {challenge.id === 'memory' && isDrawer && view.wordHidesAt !== null ? (
          <MemoryMeter key={view.wordHidesAt} hidesAt={view.wordHidesAt} />
        ) : (
          <p>{challenge.description}</p>
        )}
      </div>
    </section>
  );
}

/** A bar that drains until the Memory Test word disappears. */
function MemoryMeter({ hidesAt }: { hidesAt: number }) {
  const seconds = useSecondsUntil(hidesAt);
  // Read the clock once; the CSS animation does the rest.
  const [remaining] = useState(() => Math.max(0, hidesAt - (Date.now() + getState().clockOffset)));
  const style = { '--drain': `${remaining}ms`, '--from': `${Math.min(1, remaining / MEMORY_PEEK_MS)}` } as CSSProperties;
  return (
    <div className="memory-meter" style={style}>
      <p>{seconds > 0 ? `Memorise it! Hidden in ${seconds}s` : 'Word hidden. Draw from memory!'}</p>
      <span className="memory-track" aria-hidden="true">
        <span />
      </span>
    </div>
  );
}

/** Same order for everyone watching the same turn, different each turn. */
function reelOrder(challenge: ChaosChallenge, seed: number) {
  const others = CHAOS_CHALLENGES.filter((c) => c.id !== challenge.id);
  let s = (seed * 9301 + 49297) % 233280;
  const shuffled = [...others];
  for (let i = shuffled.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  return [...shuffled, ...shuffled, challenge];
}

/** The slot-machine card that announces a chaos turn while the drawer picks a word. */
export function ChaosReveal({ challenge, turnId, isDrawer }: { challenge: ChaosChallenge; turnId: number; isDrawer: boolean }) {
  const items = reelOrder(challenge, turnId);
  const style = { '--stop': `${-(items.length - 1) * REEL_ITEM_PX}px` } as CSSProperties;
  return (
    <div className={`chaos-card chaos-${challenge.id}`} role="status" aria-label={`Chaos challenge: ${challenge.name}. ${challenge.description}`}>
      <p className="chaos-card-kicker" aria-hidden="true">
        {isDrawer ? 'Your chaos challenge' : 'Chaos turn'}
      </p>
      <div className="chaos-reel" aria-hidden="true">
        <div className="chaos-reel-strip" style={style}>
          {items.map((c, i) => (
            <span key={i}>
              <ChaosArt challenge={c} />
            </span>
          ))}
        </div>
      </div>
      <div className="chaos-card-text" aria-hidden="true">
        <strong>{challenge.name}</strong>
        <p>{challenge.description}</p>
      </div>
    </div>
  );
}
