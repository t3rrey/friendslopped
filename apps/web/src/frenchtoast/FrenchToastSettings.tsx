import type { LobbyState } from '@friendslopped/shared';
import { MIN_PLAYERS, ROUND_SECONDS, type DeckId, type ToastConfig } from '@friendslopped/frenchtoast';
import { send } from '../net.ts';
import { Button, Stepper } from '../ui.tsx';

const DECKS: { id: DeckId; name: string }[] = [
  { id: 'basic', name: 'Basic' },
  { id: 'advanced', name: 'Advanced' },
  { id: 'mixed', name: 'Mixed' },
];

export function FrenchToastSettings({ lobby, editable }: { lobby: LobbyState; editable: boolean }) {
  const config = lobby.config as ToastConfig;
  const update = (patch: Partial<ToastConfig>) => send({ type: 'updateLobby', config: { ...config, ...patch } });

  return (
    <div className="role-config">
      <Stepper label="Secret words" hint="the Alien role rotates" value={config.words} min={1} max={10} disabled={!editable} onChange={(words) => update({ words })} />
      <div className="stepper">
        <div className="stepper-label">
          Round timer
          <small>six rounds per word</small>
        </div>
        <div className="stepper-controls">
          <Button
            tone="c"
            size="sm"
            sound="back"
            aria-label="Shorter rounds"
            disabled={!editable || config.roundSeconds <= ROUND_SECONDS.min}
            onClick={() => update({ roundSeconds: config.roundSeconds - ROUND_SECONDS.step })}
          >
            −
          </Button>
          <span className="stepper-value">{config.roundSeconds}s</span>
          <Button
            tone="c"
            size="sm"
            sound="select"
            aria-label="Longer rounds"
            disabled={!editable || config.roundSeconds >= ROUND_SECONDS.max}
            onClick={() => update({ roundSeconds: config.roundSeconds + ROUND_SECONDS.step })}
          >
            +
          </Button>
        </div>
      </div>
      <div className="stepper">
        <div className="stepper-label">
          Noun deck
          <small>{config.deck === 'basic' ? 'everyday things' : config.deck === 'advanced' ? 'trickier words' : 'a bit of both'}</small>
        </div>
        <div className="deck-pick" role="radiogroup" aria-label="Noun deck">
          {DECKS.map((d) => (
            <button
              key={d.id}
              type="button"
              role="radio"
              aria-checked={config.deck === d.id}
              disabled={!editable}
              className={`deck-btn deck-${d.id}`}
              onClick={() => update({ deck: d.id })}
            >
              {d.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FrenchToastRules({ lobby }: { lobby: LobbyState }) {
  const teams = lobby.modeId === 'teams';
  return (
    <div className="rules">
      <ol>
        <li>
          <b>The Alien</b> secretly sees a noun, like <em>Airplane</em>. Aliens can only talk by comparing things to the first thing they saw on Earth: French Toast.
        </li>
        <li>
          <b>Hints.</b> Each round the Alien draws 6 hint cards, keeps 1 and places it on the track, from <em>IS NOT</em> to <em>IS</em>. “Fragile” in the second space means the word is pretty tough, but not unbreakable.
        </li>
        <li>
          <b>Guess!</b> When the Alien shouts “French Toast!”, the timer starts. Throw out any idea: “a land mammal”, “my dog”, “something green and smelly”.
        </li>
        <li>
          <b>The Alien repeats</b> either your guess, if it's closer to the word than the closest guess so far, or the closest guess. “French Toast” starts as the closest. They can also say “Same!”, react, and tap their hints.
        </li>
        {teams ? (
          <li>
            <b>Teams.</b> Each team has an Alien and both see the same word. Teams take turns: only the active team guesses, and its Alien gives that round's hint. If the word survives round 6, the other team gets <em>one</em> guess to steal it. Miss, and nobody scores.
          </li>
        ) : (
          <li>
            <b>Win together.</b> Say the exact word within 6 rounds. Faster is toastier: round 1 earns 6 toast points, round 6 earns 1.
          </li>
        )}
      </ol>
      <p className="small">
        Needs at least {MIN_PLAYERS[teams ? 'teams' : 'coop']} players. Based on <em>French Toast</em> by Peter C. Hayward (Allplay).
      </p>
    </div>
  );
}
