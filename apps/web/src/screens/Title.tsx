import { useState } from 'react';
import { NAME_MAX } from '@friendslopped/shared';
import { clearSavedRejoin, connect, pendingInviteCode, savedName, useNet } from '../net.ts';
import { Button, ChunkyText } from '../ui.tsx';

export function Title() {
  const status = useNet((s) => s.status);
  const savedRejoin = useNet((s) => s.savedRejoin);
  const [name, setName] = useState(savedName);
  const inviteCode = pendingInviteCode();
  const busy = status === 'connecting' || status === 'reconnecting';
  const ready = name.trim().length > 0;

  return (
    <div className="title-screen">
      <h1 className="logo">
        <ChunkyText text="FRIEND" className="logo-top" />
        <ChunkyText text="SLOPPED" className="logo-bottom" />
      </h1>
      <p className="logo-sub">a party games cartridge</p>
      {savedRejoin && !inviteCode && (
        <div className="rejoin-banner">
          <div className="rejoin-banner-text">
            <b>Disconnected from {savedRejoin.lobbyName}?</b>
            <small>
              Code <code>{savedRejoin.code}</code> · playing as {savedRejoin.playerName}
            </small>
          </div>
          <div className="rejoin-banner-actions">
            <Button tone="b" size="sm" sound="join" disabled={busy} onClick={() => connect(savedRejoin.playerName)}>
              {busy ? 'Rejoining…' : 'Rejoin Game'}
            </Button>
            <button type="button" className="rejoin-dismiss" aria-label="Dismiss rejoin prompt" onClick={clearSavedRejoin}>
              ✕
            </button>
          </div>
        </div>
      )}
      {inviteCode && (
        <p className="hint">
          Joining lobby <code>{inviteCode}</code> — enter your name to jump in.
        </p>
      )}
      <form
        className="title-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) connect(name.trim());
        }}
      >
        <label className="field">
          <span>Your name</span>
          <input
            autoFocus
            value={name}
            maxLength={NAME_MAX}
            placeholder="Mario? Luigi?"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <Button tone="red" size="lg" type="submit" sound="fanfare" disabled={!ready || busy} className="press-start">
          {busy ? 'Connecting…' : inviteCode ? 'Join Lobby' : 'Press Start'}
        </Button>
      </form>
      <p className="title-foot">© 2026 FRIENDSLOPPED · Licensed by nobody</p>
    </div>
  );
}
