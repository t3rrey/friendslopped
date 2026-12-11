import { CHAOS_INK_COLOUR, GIANT_BRUSH_SIZE, TINY_BRUSH_SIZE, type ChaosChallenge } from '@friendslopped/doodle';
import type { Brush } from './Sketchpad.tsx';

/** Derive the effective brush without losing the player's normal preferences. */
export function chaosBrush(brush: Brush, chaos: ChaosChallenge | null): Brush {
  if (chaos?.id === 'oneColour') return { ...brush, color: CHAOS_INK_COLOUR };
  if (chaos?.id === 'giantBrush') return { ...brush, size: GIANT_BRUSH_SIZE, tool: brush.tool === 'fill' ? 'pen' : brush.tool };
  if (chaos?.id === 'tinyBrush') return { ...brush, size: TINY_BRUSH_SIZE, tool: brush.tool === 'fill' ? 'pen' : brush.tool };
  if (chaos?.id === 'noErasing') return {
    ...brush,
    color: brush.color === 0 ? CHAOS_INK_COLOUR : brush.color,
    tool: brush.tool === 'eraser' ? 'pen' : brush.tool,
  };
  return brush;
}

/** How the drawer's own board misbehaves. Guessers always see the true drawing. */
export interface BoardEffects {
  /** The board is shown rotated 180°, and input is turned to match. */
  flipped?: boolean;
  /** Finished strokes disappear from the drawer's screen. */
  blind?: boolean;
  /** Pointer input wobbles. */
  shaky?: boolean;
  /** Each stroke takes the next rainbow colour. */
  rainbow?: boolean;
}

export function chaosEffects(chaos: ChaosChallenge | null): BoardEffects {
  return {
    flipped: chaos?.id === 'upsideDown',
    blind: chaos?.id === 'blindfold',
    shaky: chaos?.id === 'shakyHands',
    rainbow: chaos?.id === 'rainbow',
  };
}

/**
 * A hand tremor: two slow sine waves plus a little noise, so lines wobble
 * like a nervous hand instead of fuzzing into static.
 */
export function tremor(t: number): [number, number] {
  const dx = 9 * Math.sin(t / 61) + 4 * Math.sin(t / 17 + 1.3) + (Math.random() - 0.5) * 3;
  const dy = 9 * Math.sin(t / 53 + 2.1) + 4 * Math.sin(t / 23) + (Math.random() - 0.5) * 3;
  return [dx, dy];
}
