import { CANVAS_H, CANVAS_W, PALETTE, type DrawOp } from '@friendslopped/doodle';

/** How far (summed over RGB) a pixel can differ and still be flooded; soaks up antialiased edges. */
const FILL_TOLERANCE = 90;

export function paintAll(ctx: CanvasRenderingContext2D, ops: DrawOp[]) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  for (const op of ops) paintOp(ctx, op);
}

export function paintOp(ctx: CanvasRenderingContext2D, op: DrawOp) {
  const color = PALETTE[op.c] ?? '#000000';
  if (op.k === 'fill') return floodFill(ctx, op.x, op.y, color);
  const p = op.p;
  if (p.length === 2) return dot(ctx, p[0]!, p[1]!, op.w, color);
  ctx.strokeStyle = color;
  ctx.lineWidth = op.w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(p[0]!, p[1]!);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i]!, p[i + 1]!);
  ctx.stroke();
}

export function segment(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, w: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

export function dot(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, w / 2, 0, Math.PI * 2);
  ctx.fill();
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Scanline flood fill from (x, y). */
function floodFill(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  const w = CANVAS_W;
  const h = CANVAS_H;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const [r, g, b] = rgb(color);
  const start = (y * w + x) * 4;
  const [tr, tg, tb] = [d[start]!, d[start + 1]!, d[start + 2]!];
  if (tr === r && tg === g && tb === b) return;

  const done = new Uint8Array(w * h);
  const matches = (px: number) =>
    !done[px] && Math.abs(d[px * 4]! - tr) + Math.abs(d[px * 4 + 1]! - tg) + Math.abs(d[px * 4 + 2]! - tb) <= FILL_TOLERANCE;
  const paint = (px: number) => {
    done[px] = 1;
    d[px * 4] = r;
    d[px * 4 + 1] = g;
    d[px * 4 + 2] = b;
    d[px * 4 + 3] = 255;
  };

  const stack = [y * w + x];
  while (stack.length) {
    const seed = stack.pop()!;
    if (!matches(seed)) continue;
    const row = Math.floor(seed / w);
    let left = seed;
    while (left % w > 0 && matches(left - 1)) left--;
    let right = seed;
    while (right % w < w - 1 && matches(right + 1)) right++;
    // Seed the rows above and below once per run of matching pixels.
    let up = false;
    let down = false;
    for (let px = left; px <= right; px++) {
      paint(px);
      const upHit = row > 0 && matches(px - w);
      if (upHit && !up) stack.push(px - w);
      up = upHit;
      const downHit = row < h - 1 && matches(px + w);
      if (downHit && !down) stack.push(px + w);
      down = downHit;
    }
  }
  ctx.putImageData(img, 0, 0);
}
