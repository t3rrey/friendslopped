import type { LobbyState } from '@friendslopped/shared';
import { MIN_PLAYERS, type ToastModeId } from '@friendslopped/frenchtoast';
import { inviteLink, send, toast, useNet } from '../net.ts';
import { Button } from '../ui.tsx';
import { playerColor } from '../colors.ts';
import { AlienSprite, ToastSprite, UfoSprite } from './sprites.tsx';
import { FrenchToastRules, FrenchToastSettings } from './FrenchToastSettings.tsx';

const SHOWN_SEATS = 6;
const MODE_ART: Record<ToastModeId, string> = { coop: 'Everyone vs. the clock', teams: 'Syrup vs. Butter' };

export function FrenchToastLobby({ lobby }: { lobby: LobbyState }) {
  const me = useNet((s) => s.me)!;
  const game = useNet((s) => s.games.find((g) => g.id === lobby.gameId));
  const isHost = lobby.hostId === me.id;
  const min = MIN_PLAYERS[lobby.modeId as ToastModeId] ?? 2;
  const empty = Math.max(0, Math.max(SHOWN_SEATS, min) - lobby.players.length);

  return (
    <div className="ft-lobby">
      <header className="ft-head">
        <Button tone="z" size="sm" sound="back" onClick={() => send({ type: 'leaveLobby' })}>
          ◀ Leave
        </Button>
        <div className="ft-logo">
          <ToastSprite className="ft-logo-toast" />
          <div>
            <h1 className="ft-wordmark" aria-label="French Toast">
              <span>French</span>
              <span>Toast</span>
            </h1>
            <p className="ft-subtitle">{lobby.name}</p>
          </div>
          <UfoSprite className="ft-logo-ufo" />
        </div>
        <button
          type="button"
          className="gb-code"
          title="Copy invite link"
          onClick={() => {
            void navigator.clipboard?.writeText(inviteLink(lobby.code));
            toast('Invite link copied!');
          }}
        >
          <span className="px-label">LOBBY CODE</span>
          <b>{lobby.code}</b>
          <small>tap to copy invite</small>
        </button>
      </header>

      <div className="ft-lobby-grid">
        <section className="ft-panel ft-landing">
          <h2 className="ft-panel-title">
            Landing Party <span>{lobby.players.length}/{lobby.maxPlayers}</span>
          </h2>
          <ul className="landing">
            {lobby.players.map((p, i) => (
              <li key={p.id} className={`lander ${p.connected ? '' : 'lander-away'} ${p.id === me.id ? 'lander-me' : ''}`} style={{ ['--d' as string]: `${i * 0.17}s` }}>
                <AlienSprite color={playerColor(p.color)} mood={p.id === me.id ? 'close' : 'idle'} className="lander-sprite" />
                <span className="lander-name">{p.name}</span>
                {p.isHost && <span className="lander-host">HOST</span>}
                {isHost && p.id !== me.id && (
                  <button type="button" className="lander-kick" aria-label={`Kick ${p.name}`} onClick={() => send({ type: 'kick', playerId: p.id })}>
                    ✕
                  </button>
                )}
              </li>
            ))}
            {Array.from({ length: empty }, (_, i) => (
              <li key={`empty-${i}`} className="lander lander-empty" aria-hidden>
                <span className="lander-pad" />
                <span className="lander-name">…</span>
              </li>
            ))}
          </ul>
          {lobby.players.length < min && (
            <p className="hint">
              Need {min - lobby.players.length} more for {lobby.modeId === 'teams' ? 'Teams' : 'Co-op'}. Share code <b>{lobby.code}</b>.
            </p>
          )}
        </section>

        <section className="ft-panel ft-setup">
          <h2 className="ft-panel-title">{isHost ? 'Game Setup' : 'Game Setup (host picks)'}</h2>
          <div className="mode-boxes" role="radiogroup" aria-label="Game mode">
            {game?.modes.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={m.id === lobby.modeId}
                disabled={!isHost}
                className={`mode-box mode-box-${m.id}`}
                onClick={() => send({ type: 'updateLobby', modeId: m.id })}
              >
                <span className="px-label">{MODE_ART[m.id as ToastModeId]}</span>
                <b>{m.name}</b>
                <small>{m.description}</small>
              </button>
            ))}
          </div>
          <FrenchToastSettings lobby={lobby} editable={isHost} />
          <label className="toggle">
            <input type="checkbox" disabled={!isHost} checked={lobby.isPrivate} onChange={(e) => send({ type: 'updateLobby', isPrivate: e.target.checked })} />
            <span>Private lobby</span>
          </label>
          {isHost ? (
            <div className="start-box">
              <Button tone="red" size="lg" sound="frenchToast" className="start-btn" disabled={!!lobby.startError} onClick={() => send({ type: 'startGame' })}>
                ▶ PRESS START
              </Button>
              {lobby.startError && <p className="hint">{lobby.startError}</p>}
            </div>
          ) : (
            <p className="waiting">
              Waiting for the host<span className="dots" />
            </p>
          )}
        </section>

        <ComicStrip />
      </div>

      <details className="ft-panel booklet">
        <summary className="ft-panel-title">Instruction Booklet</summary>
        <FrenchToastRules lobby={lobby} />
      </details>
    </div>
  );
}

/** The rulebook's Frog / Scissors / Wrench example, as a looping three-panel comic. */
function ComicStrip() {
  const panels = [
    { ask: 'Frog?', say: 'French Toast!', note: 'Not closer than French Toast.' },
    { ask: 'Scissors?', say: 'Scissors!', note: 'Closer! Scissors is the new closest.' },
    { ask: 'Wrench?', say: 'Scissors!', note: 'Not closer than scissors.' },
  ];
  return (
    <section className="ft-panel ft-comic" aria-label="How the Alien talks">
      <h2 className="ft-panel-title">How Aliens Talk</h2>
      <ol className="comic">
        {panels.map((p, i) => (
          <li key={i} className="comic-panel" style={{ ['--n' as string]: i }}>
            <span className="comic-ask">{p.ask}</span>
            <span className="comic-say">{p.say}</span>
            <AlienSprite mood={i === 1 ? 'close' : 'talk'} className="comic-alien" />
            <small>{p.note}</small>
          </li>
        ))}
      </ol>
      <p className="small">The Alien can only repeat your guess or the closest guess so far. Follow the trail to the secret word.</p>
    </section>
  );
}
