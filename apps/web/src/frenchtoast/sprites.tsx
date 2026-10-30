import type { CSSProperties } from 'react';
import type { EmoteId } from '@friendslopped/frenchtoast';

/**
 * 16×16 pixel-art sprites drawn as SVG rects. Each letter is a palette
 * entry; body colours come from CSS variables so one alien sprite can be
 * tinted per player.
 */

const PALETTE: Record<string, string> = {
  k: 'var(--sprite-ink, #2b1408)',
  g: 'var(--alien, #5fd3a0)',
  G: 'var(--alien-lo, #2fa37a)',
  h: 'var(--alien-hi, #b8f5d6)',
  w: '#ffffff',
  r: '#ff5d8f',
  R: '#c2245a',
  m: '#7a1f3d',
  b: '#9be7ff',
  s: '#c9cfe0',
  S: '#6d7590',
  y: '#ffe27a',
  Y: '#e0a81e',
  c: '#8a3d12',
  t: '#f0a640',
  T: '#c9731f',
  u: '#4ab4ff',
};

function Pixels({ rows, className, style, title }: { rows: string[]; className?: string; style?: CSSProperties; title?: string }) {
  const rects = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]!;
    let x = 0;
    while (x < row.length) {
      const ch = row[x]!;
      let run = 1;
      while (row[x + run] === ch) run++;
      if (ch !== '.' && PALETTE[ch]) rects.push(<rect key={`${x}-${y}`} x={x} y={y} width={run} height={1} fill={PALETTE[ch]} />);
      x += run;
    }
  }
  const w = Math.max(...rows.map((r) => r.length));
  return (
    <svg
      className={`sprite ${className ?? ''}`}
      style={style}
      viewBox={`0 0 ${w} ${rows.length}`}
      shapeRendering="crispEdges"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {rects}
    </svg>
  );
}

// Antenna, head top and body edges are shared; eyes and mouth (rows 8–12) change.
const ALIEN_TOP = [
  '.......kkk......',
  '......krrrk.....',
  '......krRrk.....',
  '.......kkk......',
  '........k.......',
  '.....kkkkkkk....',
  '...kkgggggggkk..',
  '..kghhgggggggGk.',
];
const ALIEN_BOTTOM = ['.kGgggggggggggGk', '..kGGgggggggGGk.', '...kkkkkkkkkkk..'];

export type AlienMood = 'idle' | EmoteId | 'talk' | 'sad';

const FACES: Record<AlienMood, string[]> = {
  idle: [
    '.kghggwwggwwggGk',
    '.kgggwwkggwwkgGk',
    '.kgggwwkggwwkgGk',
    '.kggggggggggggGk',
    '.kgggggmmmmgggGk',
  ],
  talk: [
    '.kghggwwggwwggGk',
    '.kgggwwkggwwkgGk',
    '.kgggwwkggwwkgGk',
    '.kggggggmmmgggGk',
    '.kgggggmrrmgggGk',
  ],
  close: [
    '.kghgggggggggggk',
    '.kgggkkgggkkggGk',
    '.kggkggkgkggkgGk',
    '.kggrgmmmmmgrgGk',
    '.kgggggmrrmgggGk',
  ],
  warm: [
    '.kghggwwggwwggGk',
    '.kgggwkkggwkkgGk',
    '.kgggwwwggwwwgGk',
    '.kggrrgggggrrgGk',
    '.kggggmmmmmggGGk',
  ],
  cold: [
    '.kghgggggggggggk',
    '.kgggkkkggkkkgGk',
    '.kggggggggggggGk',
    '.kgggggmgmgmggGk',
    '.kggggmgmgmgggGk',
  ],
  hmm: [
    '.kghggggggwwggGk',
    '.kgggkkkggwwkgGk',
    '.kggggggggwwkgGk',
    '.kggggggggggggGk',
    '.kgggggggmmmggGk',
  ],
  wow: [
    '.kghgwwwggwwwgGk',
    '.kgggwkwggwkwgGk',
    '.kgggwwwggwwwgGk',
    '.kggggggmmgggggk',
    '.kgggggmrrmgggGk',
  ],
  oops: [
    '.kghgkgkggkgkgGk',
    '.kggggkgggkggGGk',
    '.kgggkgkggkgkgGk',
    '.kggggggmmggggGk',
    '.kgggggmmmmgggGk',
  ],
  sad: [
    '.kghggggggggggGk',
    '.kgggwwkggwwkgGk',
    '.kgggukkggukkgGk',
    '.kgggggmmmmgggGk',
    '.kggggmggggmggGk',
  ],
};

/** The French Toast alien. `color` tints the body. */
export function AlienSprite({ mood = 'idle', color, className, title }: { mood?: AlienMood; color?: string; className?: string; title?: string }) {
  const style = color
    ? ({ '--alien': color, '--alien-lo': `color-mix(in srgb, ${color} 62%, #000)`, '--alien-hi': `color-mix(in srgb, ${color} 45%, #fff)` } as CSSProperties)
    : undefined;
  return <Pixels rows={[...ALIEN_TOP, ...FACES[mood], ...ALIEN_BOTTOM]} className={`alien-sprite ${className ?? ''}`} style={style} title={title} />;
}

const TOAST = [
  '....kkkkkkkk....',
  '..kkcccccccckk..',
  '.kccttttttttcck.',
  'kcttttTttttTttck',
  'kcttyyyyyyttttck',
  'kcttyhyyyyYtttck',
  '.kctyyyyyyYttck.',
  '.kcttYYYYYYTtck.',
  '.kcttttttttttck.',
  '.kcTtttttTttttk.',
  '.kcttttttttttck.',
  '.kcttTtttttttck.',
  '.kccttttttTtcck.',
  '.kcccccccccccck.',
  '..kkkkkkkkkkkk..',
];

export function ToastSprite({ className, title }: { className?: string; title?: string }) {
  return <Pixels rows={TOAST} className={className} title={title} style={{ '--alien-hi': '#fff8d0' } as CSSProperties} />;
}

const UFO = [
  '......kkkk......',
  '.....kbbwbk.....',
  '....kbbbbwbk....',
  '..kkkkkkkkkkkk..',
  '.kssssssssssssk.',
  'ksyssrssyssrssyk',
  '.kSSSSSSSSSSSSk.',
  '...kkkkkkkkkk...',
];

export function UfoSprite({ className }: { className?: string }) {
  return <Pixels rows={UFO} className={className} />;
}

/** Validates sprite rows in dev so a typo doesn't skew a row. */
if (import.meta.env.DEV) {
  const all = { ...Object.fromEntries(Object.entries(FACES).map(([k, f]) => [`face:${k}`, [...ALIEN_TOP, ...f, ...ALIEN_BOTTOM]])), TOAST, UFO };
  for (const [name, rows] of Object.entries(all)) {
    const bad = rows.findIndex((r) => r.length !== 16);
    if (bad >= 0) console.warn(`sprite ${name} row ${bad} is ${rows[bad]!.length} wide`);
  }
}
