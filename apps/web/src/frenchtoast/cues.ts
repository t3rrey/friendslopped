import type { GuessEntry, ToastView } from '@friendslopped/frenchtoast';
import { sfx } from '../sfx.ts';

/** Sound cues between two French Toast snapshots. The Alien plays their own judge sounds locally. */
export function toastCues(a: ToastView | null | undefined, b: ToastView) {
  if (a?.phase !== b.phase) {
    if (b.phase === 'guess') sfx.frenchToast();
    else if (b.phase === 'reveal') (b.result?.solved ? sfx.cracked : sfx.soggy)();
    else if (b.phase === 'gameOver') sfx.fanfare();
    else if (b.phase === 'steal') sfx.night();
    else sfx.phase();
    return;
  }
  if (b.emote && b.emote.seq !== a.emote?.seq && b.alienId !== b.meId) sfx.warble();
  if (b.tap && b.tap.seq !== a.tap?.seq) sfx.place();
  if (b.alienId === b.meId) return;
  const before = new Map(a.feed.filter((e): e is GuessEntry => e.kind === 'guess').map((e) => [e.id, e.verdict]));
  for (const e of b.feed) {
    if (e.kind !== 'guess' || !e.verdict || before.get(e.id) === e.verdict) continue;
    if (e.verdict === 'closer') sfx.closer();
    else if (e.verdict === 'same') sfx.same();
    else if (e.verdict === 'farther') sfx.farther();
    return;
  }
}
