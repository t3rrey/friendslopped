import { useEffect, useState } from 'react';
import type { LobbyState } from '@friendslopped/shared';
import { CUSTOM_WORDS_MAX, MIN_PLAYERS, parseWords, type DoodleConfig } from '@friendslopped/doodle';
import { send } from '../net.ts';
import { sfx } from '../sfx.ts';

/** A Wii Settings-style row: label on the left, blue arrows either side of the value. */
function Setting({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  format = String,
  editable,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  editable: boolean;
  onChange: (v: number) => void;
}) {
  const nudge = (dir: number) => {
    sfx.plink();
    onChange(Math.min(max, Math.max(min, value + dir * step)));
  };
  return (
    <div className="wii-setting">
      <span className="wii-setting-label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span className="wii-setting-ctrl">
        {editable && (
          <button type="button" className="wii-arrow wii-arrow-left" aria-label={`Less ${label}`} disabled={value <= min} onClick={() => nudge(-1)} />
        )}
        <span className="wii-setting-value">{format(value)}</span>
        {editable && (
          <button type="button" className="wii-arrow" aria-label={`More ${label}`} disabled={value >= max} onClick={() => nudge(1)} />
        )}
      </span>
    </div>
  );
}

export function DoodleSettings({ lobby, editable }: { lobby: LobbyState; editable: boolean }) {
  const config = lobby.config as DoodleConfig;
  const update = (patch: Partial<DoodleConfig>) => send({ type: 'updateLobby', config: { ...config, ...patch } });
  const [draft, setDraft] = useState(config.customWords);
  const [focused, setFocused] = useState(false);
  // Follow the host's saved list unless this player is mid-edit.
  useEffect(() => {
    if (!focused) setDraft(config.customWords);
  }, [config.customWords, focused]);
  const words = parseWords(focused ? draft : config.customWords).length;

  return (
    <div className="wii-settings">
      <Setting label="Rounds" value={config.rounds} min={1} max={10} editable={editable} onChange={(rounds) => update({ rounds })} />
      <Setting
        label="Chaos mode"
        hint="50% of players each round"
        value={config.chaosRounds ? 1 : 0}
        min={0}
        max={1}
        format={(v) => v ? 'On' : 'Off'}
        editable={editable}
        onChange={(value) => update({ chaosRounds: value === 1 })}
      />
      <Setting
        label="Draw time"
        value={config.drawTime}
        min={30}
        max={180}
        step={10}
        format={(v) => `${v}s`}
        editable={editable}
        onChange={(drawTime) => update({ drawTime })}
      />
      <Setting
        label="Word choices"
        hint="the drawer picks one"
        value={config.wordChoices}
        min={1}
        max={5}
        editable={editable}
        onChange={(wordChoices) => update({ wordChoices })}
      />
      <Setting
        label="Hints"
        hint="letters revealed"
        value={config.hints}
        min={0}
        max={5}
        format={(v) => (v ? String(v) : 'Off')}
        editable={editable}
        onChange={(hints) => update({ hints })}
      />
      <label className="wii-words">
        <span className="wii-setting-label">
          Custom words <small>{words ? `${words} word${words === 1 ? '' : 's'}` : 'comma separated'}</small>
        </span>
        {editable ? (
          <textarea
            value={draft}
            maxLength={CUSTOM_WORDS_MAX}
            rows={2}
            placeholder="inside jokes, coworkers, snacks…"
            onFocus={() => setFocused(true)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              setFocused(false);
              if (draft !== config.customWords) update({ customWords: draft });
            }}
          />
        ) : (
          config.customWords.trim() && <span className="wii-words-list">{parseWords(config.customWords).join(', ')}</span>
        )}
      </label>
      <label className="toggle">
        <input type="checkbox" disabled={!editable} checked={config.customOnly} onChange={(e) => update({ customOnly: e.target.checked })} />
        <span>Use custom words only</span>
      </label>
    </div>
  );
}

export function DoodleRules({ lobby }: { lobby: LobbyState }) {
  const config = lobby.config as DoodleConfig;
  return (
    <div className="rules">
      <ol>
        <li>
          <b>Take turns drawing.</b> Each round, everyone draws once. The drawer picks one of {config.wordChoices} word
          {config.wordChoices === 1 ? '' : 's'} and has {config.drawTime} seconds to draw it. No letters or numbers!
        </li>
        <li>
          <b>Guess in the chat.</b> Everyone else types guesses. A correct guess is hidden from the others. If you're one letter off, you'll be told you're close.
        </li>
        <li>
          <b>Score.</b> The faster you guess, the more you score (up to 500). The drawer earns the average of what the guessers scored, so draw clearly!
        </li>
        <li>
          <b>Hints.</b> {config.hints ? `Up to ${config.hints} letters are revealed as the clock runs down.` : 'Hints are off. Good luck.'}
        </li>
        {lobby.modeId === 'blitz' && (
          <li>
            <b>Blitz.</b> Once the first player guesses, the clock drops to 15 seconds.
          </li>
        )}
        <li>
          <b>Rate drawings.</b> Like or dislike another player's drawing during their turn or the reveal. Click again to remove your rating. Ratings do not affect scores.
        </li>
        {config.chaosRounds && (
          <li>
            <b>Chaos mode.</b> Half the players get a challenge each round: One Colour, Giant Brush, Memory Test, Tiny Brush, No Erasing, Speed Draw, Upside Down, Rainbow Brush, Blindfold, Too Much Coffee, or Ten Strokes. Selection rotates fairly. Odd-sized groups alternate rounding up and down.
          </li>
        )}
        <li>
          <b>Win.</b> After {config.rounds} round{config.rounds === 1 ? '' : 's'}, the highest score takes the gold.
        </li>
      </ol>
      <p className="small">Needs at least {MIN_PLAYERS} players. Players who already guessed can chat with the drawer privately.</p>
    </div>
  );
}
