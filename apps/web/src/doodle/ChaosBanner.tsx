import type { DoodleView } from '@friendslopped/doodle';
import { useSecondsUntil } from '../net.ts';

export function ChaosBanner({ view }: { view: DoodleView }) {
  const seconds = useSecondsUntil(view.wordHidesAt ?? 0);
  const challenge = view.chaos;
  if (!challenge || view.phase === 'gameOver') return null;
  const memory = challenge.id === 'memory' && view.phase === 'draw' && view.drawerId === view.meId;

  return (
    <section className="chaos-banner" aria-label={`Chaos challenge: ${challenge.name}`}>
      <span className="chaos-icon" aria-hidden="true">{challenge.icon}</span>
      <div>
        <small>Round {view.round} · {view.drawerId === view.meId ? 'Your chaos turn' : 'Chaos turn'}</small>
        <strong>{challenge.name}</strong>
        <p>{memory ? seconds > 0 ? `Remember your word! It disappears in ${seconds}s.` : 'Word hidden! Draw from memory.' : challenge.description}</p>
      </div>
    </section>
  );
}
