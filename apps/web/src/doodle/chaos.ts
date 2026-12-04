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
