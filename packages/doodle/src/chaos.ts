import type { ChaosChallenge, DrawOp } from './types.ts';

export const GIANT_BRUSH_SIZE = 44;
export const TINY_BRUSH_SIZE = 4;
export const CHAOS_INK_COLOUR = 13;
export const MEMORY_PEEK_MS = 5000;

export const CHAOS_CHALLENGES: readonly ChaosChallenge[] = [
  { id: 'oneColour', name: 'One Colour', description: 'Black ink only! You can still erase.', icon: '⚫' },
  { id: 'giantBrush', name: 'Giant Brush', description: 'A huge brush for every stroke. No bucket fill!', icon: '🖌️' },
  { id: 'memory', name: 'Memory Test', description: 'The word disappears after five seconds. Draw from memory!', icon: '🧠' },
  { id: 'tinyBrush', name: 'Tiny Brush', description: 'Only the smallest brush. No bucket fill!', icon: '✏️' },
  { id: 'noErasing', name: 'No Erasing', description: 'Every mark stays! No eraser, undo or clear.', icon: '🚫' },
  { id: 'speedDraw', name: 'Speed Draw', description: 'Half the usual drawing time. Make every second count!', icon: '⚡' },
];

export function chaosDrawTime(seconds: number, chaos: ChaosChallenge | null): number {
  return chaos?.id === 'speedDraw' ? Math.max(15, seconds / 2) : seconds;
}

/** Apply the same limits on both the server and any drawing client. */
export function constrainChaosOp(op: DrawOp, chaos: ChaosChallenge | null): DrawOp | null {
  if (chaos?.id === 'oneColour') return { ...op, c: op.c === 0 ? 0 : CHAOS_INK_COLOUR };
  if (chaos?.id === 'giantBrush') return op.k === 'line' ? { ...op, w: GIANT_BRUSH_SIZE } : null;
  if (chaos?.id === 'tinyBrush') return op.k === 'line' ? { ...op, w: TINY_BRUSH_SIZE } : null;
  if (chaos?.id === 'noErasing' && op.c === 0) return { ...op, c: CHAOS_INK_COLOUR };
  return op;
}
