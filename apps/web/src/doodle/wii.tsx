import { useEffect, useState, type ReactNode } from 'react';
import { sfx } from '../sfx.ts';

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
export function BarButton({ kind, label, onClick }: { kind: 'wii' | 'mail'; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`bar-btn bar-btn-${kind}`}
      aria-label={label}
      title={label}
      onMouseEnter={sfx.hover}
      onClick={() => {
        sfx.plink();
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
