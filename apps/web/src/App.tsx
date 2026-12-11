import { useState } from 'react';
import { browse, dismissRejoinOptions, reclaimSeat, reconnectNow, useNet } from './net.ts';
import { mountScene } from './scene.ts';
import { sfx } from './sfx.ts';
import { Title } from './screens/Title.tsx';
import { GameSelect } from './screens/GameSelect.tsx';
import { LobbyBrowser } from './screens/LobbyBrowser.tsx';
import { LobbyRoom } from './screens/LobbyRoom.tsx';
import { Leaderboard, MatchCard } from './screens/Leaderboard.tsx';
import { CLIENT_GAMES } from './games.tsx';
import { Avatar, Button, Panel } from './ui.tsx';

// Stable ref callback: mounts the 3D scene once and returns its cleanup.
const sceneRef = (el: HTMLDivElement | null) => (el ? mountScene(el) : undefined);

export function App() {
  const status = useNet((s) => s.status);
  const me = useNet((s) => s.me);
  const lobby = useNet((s) => s.lobby);
  const gameId = useNet((s) => s.browsing);
  const boardOpen = useNet((s) => s.boardOpen);
  const rejoinOptions = useNet((s) => s.rejoinOptions);
  const activeGame = lobby ? lobby.gameId : gameId;
  const theme = (activeGame && CLIENT_GAMES[activeGame]?.theme) || 'n64';

  let screen;
  if (!me) screen = <Title />;
  else if (lobby?.game) {
    const Game = CLIENT_GAMES[lobby.gameId]?.Game;
    screen = Game ? <Game lobby={lobby} /> : <p>Unknown game.</p>;
  } else if (lobby) {
    const Lobby = CLIENT_GAMES[lobby.gameId]?.Lobby ?? LobbyRoom;
    screen = <Lobby lobby={lobby} />;
  } else if (gameId) screen = <LobbyBrowser gameId={gameId} onBack={() => browse(null)} />;
  else screen = <GameSelect onPick={browse} />;

  // The leaderboard spans every game, so it keeps the console's own N64 look whatever game is themed.
  return (
    <>
      <div className={`theme-${theme}`}>
        <div className="scene" ref={sceneRef} />
        <div className="crt" aria-hidden />
        <main className="app">{screen}</main>
        {me && status === 'reconnecting' && (
          <div className="netbar" role="status">
            <span>Connection lost — reconnecting…</span>
            <button type="button" className="netbar-btn" onClick={reconnectNow}>
              Retry now
            </button>
          </div>
        )}
        <Toast />
        <MuteButton />
      </div>
      {me && <MatchCard />}
      {me && boardOpen && <Leaderboard />}
      {me && rejoinOptions && <RejoinModal />}
    </>
  );
}

function RejoinModal() {
  const opts = useNet((s) => s.rejoinOptions);
  const game = useNet((s) => s.games.find((g) => g.id === opts?.gameId));
  if (!opts) return null;
  return (
    <div className="lb-overlay" role="dialog" aria-modal="true" aria-label="Rejoin game" onClick={dismissRejoinOptions}>
      <Panel title="Rejoin Game" className="rejoin-modal" accent="c">
        <div onClick={(e) => e.stopPropagation()}>
          <p className="rejoin-modal-sub">
            <b>{opts.lobbyName}</b> ({game?.name ?? opts.gameId} · <code>{opts.code}</code>) has{' '}
            {opts.players.length === 1 ? 'a disconnected player' : 'disconnected players'}. Pick your seat to jump back in:
          </p>
          <ul className="rejoin-seats">
            {opts.players.map((p) => (
              <li key={p.id}>
                <button type="button" className="rejoin-seat-btn" onClick={() => reclaimSeat(opts.code, p.id)}>
                  <Avatar name={p.name} color={p.color} size="sm" />
                  <span>{p.name}</span>
                  <b>Rejoin ▶</b>
                </button>
              </li>
            ))}
          </ul>
          <div className="rejoin-modal-actions">
            <Button tone="z" size="sm" sound="back" onClick={dismissRejoinOptions}>
              Cancel
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  );
}

function Toast() {
  const toast = useNet((s) => s.toast);
  if (!toast) return null;
  return (
    <div key={toast.id} className={`toast toast-${toast.tone}`} role="status">
      {toast.text}
    </div>
  );
}

function MuteButton() {
  const [muted, setMuted] = useState(sfx.muted);
  return (
    <button type="button" className="mute" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(sfx.toggleMute())}>
      {muted ? '♪̸' : '♪'}
    </button>
  );
}
