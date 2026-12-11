import { useEffect, useState, type ReactNode } from 'react';
import type { LobbyPlayer } from '@friendslopped/shared';
import { send } from '../net.ts';
import { sfx } from '../sfx.ts';
import { Button } from '../ui.tsx';
import { Mii } from './Mii.tsx';

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** The big grey clock and date that sit in the middle of the Wii Menu bar. */
export function WiiClock() {
  const now = useNow();
  const hours = now.getHours() % 12 || 12;
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return (
    <div className="wii-clock" aria-label={now.toLocaleTimeString()}>
      <span className="wii-time">
        {hours}
        <span className={`wii-colon ${now.getSeconds() % 2 ? 'wii-colon-off' : ''}`}>:</span>
        {minutes}
      </span>
      <span className="wii-date">{now.toLocaleDateString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric' })}</span>
    </div>
  );
}

/** Round bar button: the Wii button on the left, the Message Board envelope on the right. */
export function BarButton({ kind, label, onClick, sound = sfx.plink }: { kind: 'wii' | 'mail'; label: string; onClick: () => void; sound?: () => void }) {
  return (
    <button
      type="button"
      className={`bar-btn bar-btn-${kind}`}
      aria-label={label}
      title={label}
      onMouseEnter={sfx.hover}
      onClick={() => {
        sound();
        onClick();
      }}
    >
      {kind === 'wii' ? (
        <span className="bar-wii">Wii</span>
      ) : (
        <svg viewBox="0 0 40 28" aria-hidden>
          <rect x="2" y="2" width="36" height="24" rx="3" />
          <path d="M3 4l17 13L37 4" />
        </svg>
      )}
    </button>
  );
}

/** The curved Wii Menu bar along the bottom of the screen. */
export function WiiBar({ left, right, children }: { left: ReactNode; right: ReactNode; children?: ReactNode }) {
  return (
    <footer className="wii-bar">
      <svg className="wii-bar-shape" viewBox="0 0 1000 130" preserveAspectRatio="none" aria-hidden>
        <path className="wii-bar-fill" d="M0 18H130C185 18 190 46 245 46H755C810 46 815 18 870 18H1000V130H0Z" />
        <path className="wii-bar-edge" d="M0 18H130C185 18 190 46 245 46H755C810 46 815 18 870 18H1000" />
      </svg>
      <div className="wii-bar-side">{left}</div>
      <div className="wii-bar-middle">
        <WiiClock />
        {children && <div className="wii-bar-extras">{children}</div>}
      </div>
      <div className="wii-bar-side wii-bar-side-right">{right}</div>
    </footer>
  );
}

/** A Wii system prompt: a white card over a dimmed screen. */
export function WiiDialog({ title, children, actions, onClose }: { title?: string; children: ReactNode; actions: ReactNode; onClose?: () => void }) {
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="wii-dim" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="wii-dialog" role="dialog" aria-modal aria-label={title}>
        {title && <h2 className="wii-dialog-title">{title}</h2>}
        <div className="wii-dialog-body">{children}</div>
        <div className="wii-dialog-actions">{actions}</div>
      </div>
    </div>
  );
}

/**
 * The HOME Menu: dark glass over the whole screen, a title band with Close, two big
 * buttons in the middle and everyone's "remote" along the bottom.
 */
export function HomeMenu({ players, inGame, onClose, onRules }: { players: LobbyPlayer[]; inGame: boolean; onClose: () => void; onRules: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const close = () => {
    sfx.homeClose();
    onClose();
  };

  return (
    <div
      className="home-menu"
      role="dialog"
      aria-modal
      aria-label="HOME Menu"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (confirming) setConfirming(false);
        else close();
      }}
    >
      <header className="home-top">
        <h2>HOME Menu</h2>
        <button type="button" className="home-close" autoFocus onMouseEnter={sfx.hover} onClick={close}>
          <span aria-hidden>✕</span> Close
        </button>
      </header>

      <div className="home-middle">
        {confirming ? (
          <div className="home-confirm" role="alertdialog" aria-label="Return to the Wii Menu">
            <p>{inGame ? 'Leave the game and return to the Wii Menu?' : 'Return to the Wii Menu?'}</p>
            {inGame && <small>Leaving mid-game counts as a loss on the leaderboard.</small>}
            <div className="home-confirm-actions">
              <Button tone="a" sound="back" autoFocus onClick={() => setConfirming(false)}>
                No
              </Button>
              <Button tone="a" sound="back" onClick={() => send({ type: 'leaveLobby' })}>
                Yes
              </Button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="home-big"
              onMouseEnter={sfx.hover}
              onClick={() => {
                sfx.plink();
                setConfirming(true);
              }}
            >
              Wii Menu
            </button>
            <button
              type="button"
              className="home-big"
              onMouseEnter={sfx.hover}
              onClick={() => {
                sfx.plink();
                onRules();
              }}
            >
              How to Play
            </button>
          </>
        )}
      </div>

      <footer className="home-bottom">
        <ul className="home-remotes" aria-label="Players">
          {players.map((p) => (
            <li key={p.id} className={p.connected ? '' : 'home-remote-away'}>
              <Mii seed={p.id} color={p.color} />
              <span className="home-remote-name">{p.name}</span>
              <span className="home-battery" role="img" aria-label={p.connected ? 'Connected' : 'Away'}>
                {[0, 1, 2, 3].map((i) => (
                  <i key={i} className={p.connected || i === 0 ? 'on' : ''} />
                ))}
              </span>
            </li>
          ))}
        </ul>
      </footer>
    </div>
  );
}
