import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { CANVAS_H, CANVAS_W, PALETTE, type DrawOp } from '@friendslopped/doodle';
import type { BoardSource } from './board.ts';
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

interface Stroke {
  s: number;
  c: number;
  w: number;
  last: [number, number];
  /** Unsent points; starts with the last sent point so batches join up. */
  buf: number[];
  sent: boolean;
}

/** The drawing board. Renders `source`; with a `brush`, the player can draw on it too. */
export function Sketchpad({ source, brush, className = '' }: { source: BoardSource; brush: Brush | null; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const stroke = useRef<Stroke | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  /** The op this board just drew itself, so the echo from `source` isn't painted twice. */
  const own = useRef<DrawOp | null>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctxRef.current = ctx;
    paintAll(ctx, source.ops());
    const unsubscribe = source.subscribe((op) => {
      if (op && op === own.current) return;
      if (op) paintOp(ctx, op);
      else paintAll(ctx, source.ops());
    });
    const observer = new ResizeObserver(() => setScale(canvas.clientWidth / CANVAS_W || 1));
    observer.observe(canvas);
    return () => {
      unsubscribe();
      observer.disconnect();
    };
  }, [source]);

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
    flush();
    dropStroke();
  };

  // Losing the brush means the turn ended; the server won't take any more of this stroke.
  useEffect(() => {
    if (!brush) dropStroke();
  });
  useEffect(() => dropStroke, []);

  const toBoard = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvasRef.current!.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) * CANVAS_W) / r.width);
    const y = Math.round(((e.clientY - r.top) * CANVAS_H) / r.height);
    return [Math.min(CANVAS_W, Math.max(0, x)), Math.min(CANVAS_H, Math.max(0, y))];
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!brush || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const [x, y] = toBoard(e);
    const s = (source.ops().at(-1)?.s ?? 0) + 1;
    const c = brush.tool === 'eraser' ? 0 : brush.color;
    if (brush.tool === 'fill') {
      if (x < CANVAS_W && y < CANVAS_H) source.add({ k: 'fill', s, c, x, y });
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
      className={`sketchpad ${brush ? 'sketchpad-live' : ''} ${className}`}
      width={CANVAS_W}
      height={CANVAS_H}
      style={{ cursor: brush ? cursorFor(brush, scale) : undefined }}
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
