import { useState } from 'react';
import { NAME_MAX, playerKey } from '@friendslopped/shared';
import { clearSavedRejoin, connect, openLeaderboard, send, useNet } from '../net.ts';
import { Button, ChunkyText } from '../ui.tsx';
import { CLIENT_GAMES } from '../games.tsx';
import { AlienSprite, ToastSprite } from '../frenchtoast/sprites.tsx';

const LOCKED: string[] = [];

export function GameSelect({ onPick }: { onPick: (gameId: string) => void }) {
  const games = useNet((s) => s.games);
  const lobbies = useNet((s) => s.lobbies);
  const savedRejoin = useNet((s) => s.savedRejoin);
  const me = useNet((s) => s.me)!;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me.name);
  const [code, setCode] = useState('');

  const matchingLobby = lobbies.find((l) => l.rejoinableNames?.some((n) => playerKey(n) === playerKey(me.name)));
  const rejoinTarget = matchingLobby
    ? { code: matchingLobby.code, lobbyName: matchingLobby.name, gameName: games.find((g) => g.id === matchingLobby.gameId)?.name ?? matchingLobby.gameId, dismissable: false }
    : savedRejoin
      ? { code: savedRejoin.code, lobbyName: savedRejoin.lobbyName, gameName: games.find((g) => g.id === savedRejoin.gameId)?.name ?? savedRejoin.gameId, dismissable: true }
      : null;

  return (
    <div className="screen">
      <header className="screen-head">
        <Button tone="c" size="sm" sound="select" onClick={openLeaderboard}>
          🏆 Leaderboard
        </Button>
        <h1 className="heading">
          <ChunkyText text="Select Game" />
        </h1>
        {editing ? (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) connect(name.trim());
              setEditing(false);
            }}
          >
            <input autoFocus value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} />
            <Button tone="b" size="sm" type="submit">
              Save
            </Button>
          </form>
        ) : (
          <button type="button" className="player-tag" onClick={() => setEditing(true)}>
            Playing as <b>{me.name}</b> ✎
          </button>
        )}
      </header>
      {rejoinTarget && (
        <div className="rejoin-banner">
          <div className="rejoin-banner-text">
            <b>Rejoin {rejoinTarget.lobbyName}</b>
            <small>
              {rejoinTarget.gameName} · code <code>{rejoinTarget.code}</code>
            </small>
          </div>
          <div className="rejoin-banner-actions">
            <Button tone="b" size="sm" sound="join" onClick={() => send({ type: 'joinLobby', code: rejoinTarget.code })}>
              Rejoin Game
            </Button>
            {rejoinTarget.dismissable && (
              <button type="button" className="rejoin-dismiss" aria-label="Dismiss rejoin banner" onClick={clearSavedRejoin}>
                ✕
              </button>
            )}
          </div>
        </div>
      )}
      <div className="carts">
        {games.map((g) => {
          const client = CLIENT_GAMES[g.id];
          if (client?.theme === 'wii') {
            return (
              <button key={g.id} type="button" className="channel-case" onClick={() => onPick(g.id)}>
                <span className="channel-tile" style={{ background: client.labelArt }}>
                  <span className="channel-tile-art">{client.icon}</span>
                  <span className="channel-tile-name">{g.name}</span>
                </span>
                <span className="cart-meta">
                  {g.tagline}
                  <small>
                    {g.minPlayers}–{g.maxPlayers} players · {g.modes.length} modes
                  </small>
                </span>
              </button>
            );
          }
          if (client?.theme === 'toast') {
            return (
              <button key={g.id} type="button" className="gb-cart" onClick={() => onPick(g.id)}>
                <span className="gb-cart-shell">
                  <span className="gb-cart-ridges" aria-hidden />
                  <span className="gb-cart-label" style={{ background: client.labelArt }}>
                    <span className="gb-cart-art" aria-hidden>
                      <AlienSprite mood="close" className="gb-cart-alien" />
                      <ToastSprite className="gb-cart-toast" />
                    </span>
                    <span className="gb-cart-name">{g.name}</span>
                  </span>
                  <span className="cart-meta">
                    {g.tagline}
                    <small>
                      {g.minPlayers}–{g.maxPlayers} players · {g.modes.length} modes
                    </small>
                  </span>
                </span>
              </button>
            );
          }
          if (client?.theme === 'cube') {
            return (
              <button key={g.id} type="button" className="disc-case" onClick={() => onPick(g.id)}>
                <span className="disc">
                  <span className="disc-art" style={{ background: client.labelArt }} />
                  <span className="disc-name">{g.name}</span>
                  <span className="disc-hole" />
                </span>
                <span className="cart-meta">
                  {g.tagline}
                  <small>
                    {g.minPlayers}–{g.maxPlayers} players · {g.modes.length} modes
                  </small>
                </span>
              </button>
            );
          }
          return (
            <button key={g.id} type="button" className="cart" onClick={() => onPick(g.id)}>
              <span className="cart-grip" />
              <span className="cart-label" style={{ background: client?.labelArt }}>
                <span className="cart-art">{client?.icon}</span>
                <span className="cart-name">{g.name}</span>
              </span>
              <span className="cart-meta">
                {g.tagline}
                <small>
                  {g.minPlayers}–{g.maxPlayers} players · {g.modes.length} modes
                </small>
              </span>
            </button>
          );
        })}
        {LOCKED.map((label, i) => (
          <div key={i} className="cart cart-locked" aria-disabled>
            <span className="cart-grip" />
            <span className="cart-label">
              <span className="cart-art">?</span>
              <span className="cart-name">{label}</span>
            </span>
            <span className="cart-meta">Another game for the slop pile.</span>
          </div>
        ))}
      </div>
      <form
        className="inline-form quick-code"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) send({ type: 'joinLobby', code: code.trim() });
        }}
      >
        <span>Have a room code?</span>
        <input
          value={code}
          maxLength={4}
          placeholder="CODE"
          aria-label="Lobby code to join or rejoin"
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        <Button tone="a" size="sm" type="submit" sound="select" disabled={code.trim().length !== 4}>
          Join / Rejoin
        </Button>
      </form>
    </div>
  );
}
