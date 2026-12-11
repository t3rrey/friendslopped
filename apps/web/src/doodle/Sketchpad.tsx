import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react';
import { CANVAS_H, CANVAS_W, PALETTE, rainbowColour, type DrawOp } from '@friendslopped/doodle';
import type { BoardSource } from './board.ts';
import { tremor, type BoardEffects } from './chaos.ts';
import { dot, paintAll, paintOp, segment } from './paint.ts';

export type Tool = 'pen' | 'fill' | 'eraser';
export interface Brush {
  tool: Tool;
  color: number;
  size: number;
}

/**
 * Points are sent in small batches so others watch the line grow without a message per mouse move.
 * Each batch is a locked write to the shared store, so don't go much faster.
 */
const FLUSH_MS = 120;
const BATCH_POINTS = 120;
/** Blindfold: frames over which a finished stroke washes out on the drawer's screen. */
const BLIND_FADE_FRAMES = 16;
const NO_EFFECTS: BoardEffects = {};

interface Stroke {
  s: number;
  c: number;
  w: number;
  last: [number, number];
  /** Unsent points; starts with the last sent point so batches join up. */
  buf: number[];
  sent: boolean;
}

/**
 * The drawing board. Renders `source`; with a `brush`, the player can draw on it too.
 * `effects` warp only this player's view and input; `onStroke` fires as each stroke finishes.
 */
export function Sketchpad({
  source,
  brush,
  className = '',
  effects = NO_EFFECTS,
  onStroke,
}: {
  source: BoardSource;
  brush: Brush | null;
  className?: string;
  effects?: BoardEffects;
  onStroke?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const stroke = useRef<Stroke | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  /** The op this board just drew itself, so the echo from `source` isn't painted twice. */
  const own = useRef<DrawOp | null>(null);
  const wipe = useRef<number | null>(null);
  const [scale, setScale] = useState(1);
  const blind = Boolean(effects.blind && brush);
  /** The id the next stroke will take, so Rainbow Brush can preview its colour. */
  const nextStroke = useSyncExternalStore(source.subscribe, () => (source.ops().at(-1)?.s ?? 0) + 1);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctxRef.current = ctx;
    // Blindfolded, the drawer's board stays blank apart from the stroke in hand.
    const ops = () => (blind ? [] : source.ops());
    paintAll(ctx, ops());
    const unsubscribe = source.subscribe((op) => {
      if (op && (op === own.current || blind)) return;
      if (op) paintOp(ctx, op);
      else paintAll(ctx, ops());
    });
    const observer = new ResizeObserver(() => setScale(canvas.clientWidth / CANVAS_W || 1));
    observer.observe(canvas);
    return () => {
      unsubscribe();
      observer.disconnect();
      if (wipe.current !== null) cancelAnimationFrame(wipe.current);
      wipe.current = null;
    };
  }, [source, blind]);

  /** Blindfold: wash the board back to white a little each frame, so lines fade instead of blinking out. */
  const fadeOut = () => {
    const ctx = ctxRef.current!;
    let frame = 0;
    const step = () => {
      if (++frame >= BLIND_FADE_FRAMES) {
        wipe.current = null;
        return paintAll(ctx, []);
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      wipe.current = requestAnimationFrame(step);
    };
    wipe.current = requestAnimationFrame(step);
  };
  const stopFade = () => {
    if (wipe.current === null) return;
    cancelAnimationFrame(wipe.current);
    wipe.current = null;
    paintAll(ctxRef.current!, []);
  };

  const flush = () => {
    const st = stroke.current;
    if (!st || st.buf.length < 2 || (st.sent && st.buf.length === 2)) return;
    const op: DrawOp = { k: 'line', s: st.s, c: st.c, w: st.w, p: st.buf };
    own.current = op;
    source.add(op);
    own.current = null;
    st.sent = true;
    st.buf = [...st.last];
  };

  const dropStroke = () => {
    stroke.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  const endStroke = () => {
    if (!stroke.current) return;
    flush();
    dropStroke();
    onStroke?.();
    if (blind) fadeOut();
  };

  // Losing the brush means the turn ended; the server won't take any more of this stroke.
  useEffect(() => {
    if (!brush) dropStroke();
  });
  useEffect(() => dropStroke, []);

  const toBoard = (e: { clientX: number; clientY: number; timeStamp: number }): [number, number] => {
    const r = canvasRef.current!.getBoundingClientRect();
    let x = ((e.clientX - r.left) * CANVAS_W) / r.width;
    let y = ((e.clientY - r.top) * CANVAS_H) / r.height;
    if (effects.shaky) {
      const [dx, dy] = tremor(e.timeStamp);
      x += dx;
      y += dy;
    }
    // The rotated board still reports its unrotated box, so turn the point around to match.
    if (effects.flipped) {
      x = CANVAS_W - x;
      y = CANVAS_H - y;
    }
    return [Math.min(CANVAS_W, Math.max(0, Math.round(x))), Math.min(CANVAS_H, Math.max(0, Math.round(y)))];
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!brush || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const [x, y] = toBoard(e);
    const s = (source.ops().at(-1)?.s ?? 0) + 1;
    const c = brush.tool === 'eraser' ? 0 : effects.rainbow ? rainbowColour(s) : brush.color;
    stopFade();
    if (brush.tool === 'fill') {
      if (x < CANVAS_W && y < CANVAS_H) {
        source.add({ k: 'fill', s, c, x, y });
        onStroke?.();
      }
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    stroke.current = { s, c, w: brush.size, last: [x, y], buf: [x, y], sent: false };
    dot(ctxRef.current!, x, y, brush.size, PALETTE[c]!);
    timer.current = setInterval(flush, FLUSH_MS);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const st = stroke.current;
    if (!st) return;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const [x, y] = toBoard(ev);
      if (x === st.last[0] && y === st.last[1]) continue;
      segment(ctxRef.current!, st.last[0], st.last[1], x, y, st.w, PALETTE[st.c]!);
      st.last = [x, y];
      st.buf.push(x, y);
      if (st.buf.length >= BATCH_POINTS * 2) flush();
    }
  };

  return (
    <canvas
      ref={canvasRef}
      className={`sketchpad ${brush ? 'sketchpad-live' : ''} ${effects.flipped && brush ? 'sketchpad-flipped' : ''} ${className}`}
      width={CANVAS_W}
      height={CANVAS_H}
      style={{ cursor: brush ? cursorFor(effects.rainbow && brush.tool === 'pen' ? { ...brush, color: rainbowColour(nextStroke) } : brush, scale) : undefined }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endStroke}
      onPointerCancel={endStroke}
    />
  );
}

/** A circle the size and colour of the brush (or a crosshair for the bucket). */
function cursorFor(brush: Brush, scale: number) {
  if (brush.tool === 'fill') return 'crosshair';
  const r = Math.max(2, Math.min(60, (brush.size * scale) / 2));
  const box = Math.ceil(r * 2 + 4);
  const fill = brush.tool === 'eraser' ? '#ffffff' : PALETTE[brush.color]!;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}"><circle cx="${box / 2}" cy="${box / 2}" r="${r}" fill="${fill}" fill-opacity=".5" stroke="#333" stroke-width="1.5"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${box / 2} ${box / 2}, crosshair`;
}
