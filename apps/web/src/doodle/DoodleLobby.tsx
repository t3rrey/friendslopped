import { useState, type CSSProperties } from 'react';
import type { LobbyPlayer, LobbyState } from '@friendslopped/shared';
import { MIN_PLAYERS, PALETTE } from '@friendslopped/doodle';
import { inviteLink, send, toast, useNet } from '../net.ts';
import { sfx } from '../sfx.ts';
import { Button } from '../ui.tsx';
import { localBoard } from './board.ts';
import { DoodleRules, DoodleSettings } from './DoodleSettings.tsx';
import { Mii } from './Mii.tsx';
import { Sketchpad } from './Sketchpad.tsx';
import { BarButton, HomeMenu, WiiBar, WiiDialog } from './wii.tsx';

/** Colours for the warm-up pad (palette indices). */
const PAD_COLORS = [13, 2, 3, 5, 7, 9];

export function DoodleLobby({ lobby }: { lobby: LobbyState }) {
  const me = useNet((s) => s.me)!;
  const game = useNet((s) => s.games.find((g) => g.id === lobby.gameId));
  const isHost = lobby.hostId === me.id;
  const [dialog, setDialog] = useState<'rules' | 'home' | null>(null);
  const slots = Array.from({ length: lobby.maxPlayers }, (_, i) => lobby.players[i] ?? null);

  return (
    <div className="wii-lobby">
      <div className="wii-menu">
        <div className="wii-left">
          <section className="wii-grid" aria-label={`Players ${lobby.players.length} of ${lobby.maxPlayers}`}>
            {slots.map((p, i) =>
              p ? (
                <PlayerChannel key={p.id} player={p} isMe={p.id === me.id} canKick={isHost && p.id !== me.id} />
              ) : (
                <EmptyChannel key={`empty-${i}`} slot={i} />
              ),
            )}
          </section>
          <WarmUpPad />
        </div>

        <aside className="wii-preview">
          <div className="channel-banner">
            <BannerArt />
            <h1 className="banner-title">Doodle Channel</h1>
            <p className="banner-sub">{lobby.name}</p>
          </div>

          <div className="wii-modes" role="radiogroup" aria-label="Game mode">
            {game?.modes.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={m.id === lobby.modeId}
                disabled={!isHost}
                className={`wii-mode ${m.id === lobby.modeId ? 'wii-mode-on' : ''}`}
                onMouseEnter={sfx.hover}
                onClick={() => {
                  sfx.plink();
                  send({ type: 'updateLobby', modeId: m.id });
                }}
              >
                <b>{m.name}</b>
                <small>{m.description}</small>
              </button>
            ))}
          </div>

          <DoodleSettings lobby={lobby} editable={isHost} />
          <label className="toggle">
            <input
              type="checkbox"
              disabled={!isHost}
              checked={lobby.isPrivate}
              onChange={(e) => send({ type: 'updateLobby', isPrivate: e.target.checked })}
            />
            <span>Private lobby</span>
          </label>

          {/* The bar already counts missing players; only other problems need saying here. */}
          {isHost && lobby.startError && lobby.players.length >= MIN_PLAYERS && <p className="hint">{lobby.startError}</p>}
        </aside>
      </div>

      <WiiBar
        left={<BarButton kind="wii" label="HOME Menu" sound={sfx.homeOpen} onClick={() => setDialog('home')} />}
        right={
          <div className="bar-right">
            {/* Like a channel's preview screen: Start sits in the bar, always in reach. */}
            {isHost ? (
              <Button
                tone="red"
                size="lg"
                sound="channelOpen"
                className="wii-start"
                disabled={!!lobby.startError}
                title={lobby.startError ?? 'Start the game'}
                onClick={() => send({ type: 'startGame' })}
              >
                Start
              </Button>
            ) : (
              <p className="bar-waiting">
                Waiting for host<span className="dots" />
              </p>
            )}
            <BarButton kind="mail" label="How to play" onClick={() => setDialog('rules')} />
          </div>
        }
      >
        <button
          type="button"
          className="sd-card"
          title="Copy invite link"
          onClick={() => {
            sfx.plink();
            void navigator.clipboard?.writeText(inviteLink(lobby.code));
            toast('Invite link copied!');
          }}
        >
          <span className="sd-notch" aria-hidden />
          <span>
            Code <b>{lobby.code}</b>
          </span>
        </button>
        <span className="wii-count">
          {lobby.players.length < MIN_PLAYERS ? `Need ${MIN_PLAYERS - lobby.players.length} more` : `${lobby.players.length} Miis here`}
        </span>
      </WiiBar>

      {dialog === 'rules' && (
        <WiiDialog
          title="How to Play"
          onClose={() => setDialog(null)}
          actions={
            <Button tone="a" sound="plink" onClick={() => setDialog(null)}>
              OK
            </Button>
          }
        >
          <DoodleRules lobby={lobby} />
        </WiiDialog>
      )}
      {dialog === 'home' && <HomeMenu players={lobby.players} inGame={false} onClose={() => setDialog(null)} onRules={() => setDialog('rules')} />}
    </div>
  );
}

function PlayerChannel({ player, isMe, canKick }: { player: LobbyPlayer; isMe: boolean; canKick: boolean }) {
  return (
    <div
      className={`channel channel-mii ${isMe ? 'channel-me' : ''} ${player.connected ? '' : 'channel-away'}`}
      onMouseEnter={sfx.hover}
    >
      <Mii seed={player.id} color={player.color} />
      <span className="channel-name">
        {player.name}
        {isMe && <em> (you)</em>}
      </span>
      {player.isHost && <span className="channel-host">Host</span>}
      {!player.connected && <span className="channel-tag">away</span>}
      {canKick && (
        <button type="button" className="channel-kick" aria-label={`Kick ${player.name}`} onClick={() => send({ type: 'kick', playerId: player.id })}>
          ✕
        </button>
      )}
    </div>
  );
}

/**
 * An empty slot. Every other one is now and then visited by a passer-by Mii who wanders
 * in, stops to look around, then carries on. Timing comes from the slot number, so each
 * keeps its own rhythm and only a couple are on screen at once. Purely decorative: these
 * aren't players, so they're pale and nameless.
 */
function EmptyChannel({ slot }: { slot: number }) {
  if (slot % 2) return <div className="channel channel-empty" aria-hidden />;
  const duration = 22 + ((slot * 7) % 13);
  const style = {
    '--wander-time': `${duration}s`,
    '--wander-delay': `${-((slot * 9.7) % duration).toFixed(1)}s`,
    '--wander-dir': (slot / 2) % 2 ? 'reverse' : 'normal',
  } as CSSProperties;
  return (
    <div className="channel channel-empty" aria-hidden>
      <span className="wander" style={style}>
        <Mii seed={`passer-by-${slot}`} color={(slot * 5) % 12} />
      </span>
    </div>
  );
}

/** A pencil scribbling a little house, drawn on a loop. */
function BannerArt() {
  return (
    <svg className="banner-art" viewBox="0 0 220 120" aria-hidden>
      <path className="scribble scribble-1" d="M30 92h80M44 92V58l26-22 26 22v34M62 92V72h16v20" />
      <path className="scribble scribble-2" d="M150 34a14 14 0 1 1 0 .1M150 10v8M150 50v8M126 34h8M166 34h8" />
      <path className="scribble scribble-3" d="M120 100c12-10 24 8 36-2s24 8 36-2" />
      <g className="banner-pencil">
        <path d="M0 0l8-8 38 38-8 8Z" fill="#ffc94a" stroke="#7a5a10" strokeWidth="2" />
        <path d="M0 0l-6 14 14-6Z" fill="#f2d2a0" stroke="#7a5a10" strokeWidth="2" />
        <path d="M38 38l8-8 6 6-8 8Z" fill="#ff8aa0" stroke="#7a5a10" strokeWidth="2" />
      </g>
    </svg>
  );
}

function WarmUpPad() {
  const [pad] = useState(localBoard);
  const [color, setColor] = useState(13);
  return (
    <section className="warmup-pad">
      <Sketchpad source={pad} brush={{ tool: 'pen', color, size: 10 }} />
      <div className="warmup-side">
        <h2>Doodle Pad</h2>
        <p>Warm up while you wait. Only you can see this one.</p>
        <div className="mini-palette">
          {PAD_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`swatch ${c === color ? 'swatch-on' : ''}`}
              style={{ ['--swatch' as string]: PALETTE[c] }}
              aria-label={`Colour ${c}`}
              onClick={() => {
                sfx.pop();
                setColor(c);
              }}
            />
          ))}
        </div>
        <Button tone="z" size="sm" sound="back" onClick={() => pad.clear()}>
          Clear
        </Button>
      </div>
    </section>
  );
}
