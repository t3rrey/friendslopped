import type { ChaosId, DoodleView } from '@friendslopped/doodle';
import { useSecondsUntil } from '../net.ts';
import oneColour from './art/chaos-oneColour.png';
import giantBrush from './art/chaos-giantBrush.png';
import memory from './art/chaos-memory.png';
import tinyBrush from './art/chaos-tinyBrush.png';
import noErasing from './art/chaos-noErasing.png';
import speedDraw from './art/chaos-speedDraw.png';

/** Glossy channel-style badges, one per challenge. */
const CHAOS_ART: Record<ChaosId, string> = { oneColour, giantBrush, memory, tinyBrush, noErasing, speedDraw };

export function ChaosBanner({ view }: { view: DoodleView }) {
  const seconds = useSecondsUntil(view.wordHidesAt ?? 0);
  const challenge = view.chaos;
  if (!challenge || view.phase === 'gameOver') return null;
  const memoryTurn = challenge.id === 'memory' && view.phase === 'draw' && view.drawerId === view.meId;

  return (
    <section className="chaos-banner" aria-label={`Chaos challenge: ${challenge.name}`}>
      <img className="chaos-icon" src={CHAOS_ART[challenge.id]} alt="" width={64} height={64} />
      <div>
        <small>Round {view.round} · {view.drawerId === view.meId ? 'Your chaos turn' : 'Chaos turn'}</small>
        <strong>{challenge.name}</strong>
        <p>{memoryTurn ? seconds > 0 ? `Remember your word! It disappears in ${seconds}s.` : 'Word hidden! Draw from memory.' : challenge.description}</p>
      </div>
    </section>
  );
}
