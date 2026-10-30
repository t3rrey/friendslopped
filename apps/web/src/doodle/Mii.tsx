import { playerColor } from '../colors.ts';

const SKIN = ['#ffd9b8', '#f6c6a0', '#e9b089', '#c98c60', '#9c6842', '#6f4a2f'];
const HAIR = ['#2b1d14', '#4a3020', '#7a4a24', '#c48a3a', '#e8c46a', '#8d8d8d', '#b8442a', '#151515'];

// Hair drawn behind the head (long styles) and in front of it (fringes).
const HAIR_BACK = [
  null,
  null,
  'M21 48C19 20 34 11 50 11s31 9 29 37l2 30c-10 5-52 5-62 0Z',
  'M22 52C18 22 34 11 50 11s32 11 28 41c0 7-4 11-7 11V42H29v21c-3 0-7-4-7-11Z',
];
const HAIR_FRONT = [
  'M25 45C23 22 36 13 50 13c16 0 28 9 25 32-3-10-9-16-17-17-8 4-20 3-28 6-3 3-4 7-5 11Z',
  'M25 43l-1-16 8 4 2-16 8 10 8-14 7 13 9-9 2 15 8-4-1 17c-5-10-15-14-25-14S30 33 25 43Z',
  'M26 41c0-18 12-26 24-26s24 8 24 26c-8-10-16-14-24-14s-18 4-24 14Z',
  'M26 39c2-18 14-24 24-24s22 6 24 24Z',
];
const MOUTHS = ['M42 61q8 7 16 0', 'M42 60q8 11 16 0Z', 'M45 62q5 3 10 0'];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * A Mii-style head and shoulders, built deterministically from the player's id.
 * The shirt is their lobby colour, like a Mii's favourite colour.
 */
export function Mii({ seed, color, className = '' }: { seed: string; color: number; className?: string }) {
  const h = hash(seed);
  const skin = SKIN[h % SKIN.length]!;
  const hair = HAIR[(h >>> 3) % HAIR.length]!;
  const style = (h >>> 7) % HAIR_FRONT.length;
  const mouth = (h >>> 10) % MOUTHS.length;
  const blush = (h >>> 12) % 3 === 0;
  const eyeY = 46 + ((h >>> 14) % 3) - 1;
  const back = HAIR_BACK[style];
  const shirt = playerColor(color);

  return (
    <svg className={`mii ${className}`} viewBox="0 0 100 100" aria-hidden>
      {back && <path d={back} fill={hair} />}
      <path d="M12 100c0-20 17-29 38-29s38 9 38 29Z" fill={shirt} />
      <path d="M12 100c0-20 17-29 38-29s38 9 38 29" fill="none" stroke="rgba(0,0,0,.18)" strokeWidth="2" />
      <rect x="43" y="64" width="14" height="11" rx="4" fill={skin} />
      <ellipse cx="26" cy="47" rx="4.5" ry="6" fill={skin} />
      <ellipse cx="74" cy="47" rx="4.5" ry="6" fill={skin} />
      <ellipse cx="50" cy="44" rx="24" ry="27" fill={skin} />
      <path d={HAIR_FRONT[style]} fill={hair} />
      <path d={`M36 ${eyeY - 8}q5-3 10 0M54 ${eyeY - 8}q5-3 10 0`} fill="none" stroke={hair} strokeWidth="2.6" strokeLinecap="round" />
      <ellipse cx="41" cy={eyeY} rx="3.2" ry="4.6" fill="#222" />
      <ellipse cx="59" cy={eyeY} rx="3.2" ry="4.6" fill="#222" />
      <circle cx="42.2" cy={eyeY - 1.6} r="1.1" fill="#fff" />
      <circle cx="60.2" cy={eyeY - 1.6} r="1.1" fill="#fff" />
      <path d="M48 53q2 3 4 0" fill="none" stroke="rgba(0,0,0,.35)" strokeWidth="1.8" strokeLinecap="round" />
      {blush && (
        <>
          <ellipse cx="34" cy="56" rx="4" ry="2.4" fill="#ff8a8a" opacity=".45" />
          <ellipse cx="66" cy="56" rx="4" ry="2.4" fill="#ff8a8a" opacity=".45" />
        </>
      )}
      <path
        d={MOUTHS[mouth]}
        fill={mouth === 1 ? '#c23a3a' : 'none'}
        stroke="#7a2a2a"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
