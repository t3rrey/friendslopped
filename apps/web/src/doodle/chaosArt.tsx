import type { ChaosChallenge, ChaosId } from '@friendslopped/doodle';
import oneColour from './art/chaos-oneColour.png';
import giantBrush from './art/chaos-giantBrush.png';
import memory from './art/chaos-memory.png';
import tinyBrush from './art/chaos-tinyBrush.png';
import noErasing from './art/chaos-noErasing.png';
import speedDraw from './art/chaos-speedDraw.png';
import upsideDown from './art/chaos-upsideDown.png';
import rainbow from './art/chaos-rainbow.png';
import blindfold from './art/chaos-blindfold.png';
import shakyHands from './art/chaos-shakyHands.png';
import strokeLimit from './art/chaos-strokeLimit.png';

/** Glossy channel-style badges, one per challenge. */
const CHAOS_ART: Record<ChaosId, string> = {
  oneColour,
  giantBrush,
  memory,
  tinyBrush,
  noErasing,
  speedDraw,
  upsideDown,
  rainbow,
  blindfold,
  shakyHands,
  strokeLimit,
};

/** A challenge's badge, or its emoji if a new challenge has no art yet. */
export function ChaosArt({ challenge }: { challenge: ChaosChallenge }) {
  const src = CHAOS_ART[challenge.id] as string | undefined;
  return src ? <img className="chaos-art" src={src} alt="" draggable={false} /> : <>{challenge.icon}</>;
}
