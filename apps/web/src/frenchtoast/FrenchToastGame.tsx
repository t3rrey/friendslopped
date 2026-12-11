import { useState } from 'react';
import type { LobbyPlayer, LobbyState } from '@friendslopped/shared';
import type { EmoteId, GuessEntry, ToastView, Verdict } from '@friendslopped/frenchtoast';
import { gameAction, getState, send, useNet, useSecondsUntil } from '../net.ts';
import { Button, ChunkyText, HudCode } from '../ui.tsx';
import { playerColor } from '../colors.ts';
import { sfx } from '../sfx.ts';
import { AlienSprite, ToastSprite, UfoSprite, type AlienMood } from './sprites.tsx';
import { HintCard, HintTrack } from './HintTrack.tsx';

export const EMOTES: { id: EmoteId; label: string; line: string }[] = [
  { id: 'close', label: 'So close', line: 'SO CLOSE!!!' },
  { id: 'warm', label: 'Warmer', line: 'Warmer…' },
  { id: 'cold', label: 'Cold', line: 'Brrr. Cold.' },
  { id: 'hmm', label: 'Hmm', line: 'Hmm…' },
  { id: 'wow', label: 'Wow', line: 'WOW!' },
  { id: 'oops', label: 'Oops', line: 'Oops!' },
];
const TEAM_CLASS = ['team-syrup', 'team-butter'] as const;
/** Emotes and hint taps older than this aren't replayed when the screen remounts. */
const FRESH_MS = 2500;
const fresh = (at: number | undefined) => at !== undefined && Date.now() + getState().clockOffset - at < FRESH_MS;

interface Ctx {
  view: ToastView;
  code: string;
  isHost: boolean;
  nameOf: (id: string) => string;
  colorOf: (id: string) => string;
}

export function FrenchToastGame({ lobby }: { lobby: LobbyState }) {
  const view = lobby.game as ToastView;
  const me = useNet((s) => s.me)!;
  const lobbyPlayers = new Map(lobby.players.map((p) => [p.id, p]));
  const ctx: Ctx = {
    view,
    code: lobby.code,
    isHost: lobby.hostId === me.id,
    nameOf: (id) => view.players.find((p) => p.id === id)?.name ?? '?',
    colorOf: (id) => playerColor(lobbyPlayers.get(id)?.color ?? view.players.find((p) => p.id === id)?.seat ?? 0),
  };

  return (
    <div className={`ft phase-${view.phase}`}>
      <div className="phase-banner" key={`${view.wordIndex}-${view.phase}-${view.round}`} aria-hidden>
        <ChunkyText text={bannerText(view)} />
      </div>
      <Hud {...ctx} />
      <div className="ft-body">
        {/* Remount per round so card selections reset. */}
        <RoundView key={`${view.wordIndex}-${view.round}-${view.phase}`} {...ctx} />
        <aside className="ft-side">
          <Feed {...ctx} />
          <Crew {...ctx} lobbyPlayers={lobbyPlayers} />
        </aside>
      </div>
    </div>
  );
}

function bannerText(view: ToastView) {
  switch (view.phase) {
    case 'hint':
      return view.round === 1 ? `Word ${view.wordIndex}` : view.round === view.maxRounds ? 'Final Round' : `Round ${view.round}`;
    case 'guess':
      return 'French Toast!';
    case 'steal':
      return 'Steal!';
    case 'reveal':
      return view.result?.solved ? 'Cracked!' : 'Soggy!';
    case 'gameOver':
      return 'Game Over';
  }
}

// ---- HUD ----------------------------------------------------------------------

function Hud({ view, code, isHost }: Ctx) {
  const seconds = useSecondsUntil(view.phaseEndsAt);
  const timed = view.phase !== 'gameOver';
  return (
    <header className="hud ft-hud">
      <div className="ft-hud-left">
        <span className="px-label">
          WORD {Math.min(view.wordIndex, view.totalWords)}/{view.totalWords}
        </span>
        <span className="round-pips" aria-label={`Round ${view.round} of ${view.maxRounds}`}>
          {Array.from({ length: view.maxRounds }, (_, i) => (
            <i key={i} className={i < view.round ? 'pip-on' : ''} />
          ))}
        </span>
      </div>
      {timed && (
        <div className={`hud-timer ft-timer ${seconds <= 10 && view.phase === 'guess' ? 'hud-timer-low' : ''}`}>
          <span className="sand" aria-hidden />
          {seconds}
        </div>
      )}
      <div className="hud-right">
        <HudCode code={code} />
        {view.mode.id === 'teams' ? (
          view.teams.map((t, i) => (
            <span key={t.name} className={`team-chip ${TEAM_CLASS[i]} ${view.activeTeam === i ? 'team-chip-active' : ''}`}>
              {t.name.split(' ')[0]} {t.score}
            </span>
          ))
        ) : (
          <span className="crew-score" title="Crew toast points">
            <ToastSprite className="crew-score-icon" />
            {view.crewScore}
          </span>
        )}
        {isHost && view.phase !== 'gameOver' && (
          <Button tone="z" size="sm" title="Host: skip the rest of this phase" onClick={() => gameAction({ type: 'advance' })}>
            Skip ▶▶
          </Button>
        )}
      </div>
    </header>
  );
}

// ---- the Alien, its speech bubble and the hint track ----------------------------

type Picked = { from: 'hand'; index: number } | { from: 'track'; slot: number } | null;

interface Picker {
  picked: Picked;
  pick: (p: Picked) => void;
  onSlot: (slot: number, hint: unknown) => void;
}

function RoundView(ctx: Ctx) {
  const { view } = ctx;
  const choosing = view.phase === 'hint' && view.alienId === view.meId;
  const [picked, pick] = useState<Picked>(choosing && view.placedSlot === null ? { from: 'hand', index: 0 } : null);

  const onSlot = (slot: number, hint: unknown) => {
    if (picked?.from === 'hand') {
      if (hint && slot !== view.placedSlot) {
        sfx.buzz();
        return;
      }
      sfx.place();
      gameAction({ type: 'placeHint', card: picked.index, slot });
      pick(null);
    } else if (picked?.from === 'track') {
      if (picked.slot !== slot) {
        sfx.place();
        gameAction({ type: 'moveHint', from: picked.slot, to: slot });
      }
      pick(null);
    } else if (hint) {
      sfx.click();
      pick({ from: 'track', slot });
    }
  };
  const picker = choosing ? { picked, pick, onSlot } : null;

  return (
    <div className="ft-main">
      {view.phase !== 'gameOver' && <AlienStage {...ctx} picker={picker} />}
      <Controls {...ctx} picker={picker} />
    </div>
  );
}

function moodFor(view: ToastView): AlienMood {
  if (view.phase === 'reveal' || view.phase === 'gameOver') return view.result?.solved === false ? 'sad' : 'wow';
  if (view.phase === 'hint') return 'hmm';
  return 'talk';
}

function AlienStage({ view, nameOf, colorOf, picker }: Ctx & { picker: Picker | null }) {
  const isAlien = view.alienIds.includes(view.meId);
  const emote = fresh(view.emote?.at) ? EMOTES.find((e) => e.id === view.emote!.id) : undefined;
  const showBubble = view.phase === 'hint' || view.phase === 'guess' || view.phase === 'steal';
  const isActiveAlien = view.alienId === view.meId;
  const tapSlot = (slot: number) => gameAction({ type: 'tap', slot });

  return (
    <section className="alien-stage">
      <div className="alien-stage-row">
        <div className="alien-pad">
          <div className="alien-bob">
            <AlienSprite mood={moodFor(view)} color={colorOf(view.alienId)} className="alien-big" title={`${nameOf(view.alienId)}, the Alien`} />
            {emote && (
              <span key={view.emote!.seq} className="alien-emote-face" aria-hidden>
                <AlienSprite mood={emote.id} color={colorOf(view.alienId)} className="alien-big" />
              </span>
            )}
          </div>
          <span className="alien-name">
            <UfoSprite className="ufo-chip" />
            {nameOf(view.alienId)}
            {view.mode.id === 'teams' && view.activeTeam !== null && <small> · {view.teams[view.activeTeam]!.name}</small>}
          </span>
        </div>

        <div className="alien-talk">
          {showBubble && (
            <div className="echo-bubble" key={`${view.closest.text}-${view.closest.guessId}`}>
              <small>{view.closest.guessId === null ? 'Closest guess so far' : `Closest guess · from ${nameOf(view.closest.playerId ?? '')}`}</small>
              <span className="echo-text">{view.closest.text}!</span>
            </div>
          )}
          {emote && (
            <span key={`line-${view.emote!.seq}`} className="emote-pop">
              {emote.line}
            </span>
          )}
          {isAlien && view.secret && view.phase !== 'reveal' && view.phase !== 'gameOver' && <NounCard word={view.secret} label="Your secret word" />}
        </div>
      </div>
      <HintTrack
        view={{ ...view, tap: fresh(view.tap?.at) ? view.tap : null }}
        onSlot={picker ? picker.onSlot : isActiveAlien && view.phase === 'guess' ? (slot, hint) => hint && tapSlot(slot) : undefined}
        armed={!!picker?.picked}
        movingSlot={picker?.picked?.from === 'track' ? picker.picked.slot : null}
      />
      {isActiveAlien && view.phase === 'guess' && <p className="track-tip">Tap a hint to point the Earthlings at it.</p>}
      {picker && (
        <p className="track-tip">
          {picker.picked?.from === 'track'
            ? 'Now pick where to move it. Only one hint fits in each space.'
            : picker.picked
              ? 'Click a space on the track. Further right means it fits your word better.'
              : 'Click a hint on the track to move it, or pick a card below.'}
        </p>
      )}
    </section>
  );
}

export function NounCard({ word, label, flip }: { word: string; label: string; flip?: boolean }) {
  return (
    <div className={`noun-card ${flip ? 'noun-card-flip' : ''}`}>
      <span className="noun-card-label">{label}</span>
      <b className="noun-card-word">{word}</b>
    </div>
  );
}

// ---- per-phase controls ---------------------------------------------------------

function Controls({ picker, ...ctx }: Ctx & { picker: Picker | null }) {
  const { view } = ctx;
  const isActiveAlien = view.alienId === view.meId;
  switch (view.phase) {
    case 'hint':
      return picker ? <HintPicker view={view} picker={picker} /> : <WaitingForHint {...ctx} />;
    case 'guess':
      return isActiveAlien ? <JudgePanel {...ctx} /> : <GuessPanel {...ctx} />;
    case 'steal':
      return <GuessPanel {...ctx} />;
    case 'reveal':
      return <Reveal {...ctx} />;
    case 'gameOver':
      return <GameOver {...ctx} />;
  }
}

function HintPicker({ view, picker: { picked, pick } }: { view: ToastView; picker: Picker }) {
  const hand = view.hand ?? [];

  return (
    <div className="stage ft-stage">
      <h3 className="stage-title">{view.placedSlot === null ? 'Pick a hint card' : 'Ready when you are'}</h3>
      <p>Choose 1 of these 6 cards and place it on the track above. The other 5 get discarded.</p>
      {hand.length > 0 && (
        <ul className="hand" aria-label="Your hint cards">
          {hand.map((card, i) => (
            <li key={`${card}-${i}`} style={{ ['--i' as string]: i - (hand.length - 1) / 2 }}>
              <button
                type="button"
                className="hand-card"
                aria-pressed={picked?.from === 'hand' && picked.index === i}
                onClick={() => {
                  sfx.select();
                  pick({ from: 'hand', index: i });
                }}
              >
                <HintCard text={card} selected={picked?.from === 'hand' && picked.index === i} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="stage-actions">
        <Button
          tone="red"
          size="lg"
          sound={null}
          className="shout-btn"
          disabled={view.placedSlot === null}
          onClick={() => gameAction({ type: 'begin' })}
        >
          French Toast!
        </Button>
        {view.closest.guessId !== null && (
          <Button tone="z" size="sm" onClick={() => gameAction({ type: 'setClosest', guessId: null })}>
            ↺ Reset to French Toast
          </Button>
        )}
      </div>
      <p className="small">Shouting “French Toast!” starts the {view.config.roundSeconds}s timer. You can still change the closest guess from the log.</p>
    </div>
  );
}

function WaitingForHint({ view, nameOf }: Ctx) {
  return (
    <div className="stage ft-stage">
      <h3 className="stage-title">{nameOf(view.alienId)} is choosing a hint</h3>
      <ul className="hand hand-backs" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} style={{ ['--i' as string]: i - 2.5 }}>
            <span className="hint-card hint-card-back">
              <span className="hint-card-text">?</span>
            </span>
          </li>
        ))}
      </ul>
      <p>
        {view.round === 1
          ? 'Get ready to shout guesses. The Alien can only repeat things back to you.'
          : 'Study the track. Everything the Alien says is a comparison.'}
      </p>
    </div>
  );
}

const pendingGuesses = (view: ToastView) => view.feed.filter((e): e is GuessEntry => e.kind === 'guess' && e.verdict === null);

function JudgePanel({ view, nameOf }: Ctx) {
  const queue = pendingGuesses(view);
  const current = queue[0];
  const judge = (verdict: Verdict) => {
    if (!current) return;
    ({ closer: sfx.closer, farther: sfx.farther, same: sfx.same, correct: sfx.cracked })[verdict]();
    gameAction({ type: 'judge', guessId: current.id, verdict });
  };

  return (
    <div className="stage ft-stage judge">
      {current ? (
        <>
          <p className="judge-from">{nameOf(current.playerId)} asks…</p>
          <p className="judge-guess">{current.text}?</p>
          <p className="small">Is it closer to your word than “{view.closest.text}”?</p>
          <div className="judge-actions">
            <button type="button" className="say say-closer" onClick={() => judge('closer')}>
              <small>Closer! Repeat it</small>
              <b>{current.text}!</b>
            </button>
            <button type="button" className="say say-farther" onClick={() => judge('farther')}>
              <small>Not closer</small>
              <b>{view.closest.text}!</b>
            </button>
            <button type="button" className="say say-same" onClick={() => judge('same')}>
              <small>Just as close</small>
              <b>Same!</b>
            </button>
          </div>
          <Button tone="b" size="sm" sound={null} onClick={() => judge('correct')}>
            ✓ That's the word!
          </Button>
          {queue.length > 1 && (
            <ul className="queue" aria-label="Waiting guesses">
              {queue.slice(1).map((g) => (
                <li key={g.id}>{g.text}?</li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          <h3 className="stage-title">Listening…</h3>
          <p>Guesses pop up here. The word itself is spotted automatically.</p>
        </>
      )}
      <div className="emote-bar" role="group" aria-label="Reactions">
        {EMOTES.map((e) => (
          <button
            key={e.id}
            type="button"
            className="emote-btn"
            title={e.line}
            onClick={() => {
              sfx.warble();
              gameAction({ type: 'emote', emote: e.id });
            }}
          >
            <AlienSprite mood={e.id} className="emote-btn-face" />
            <span>{e.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function GuessPanel({ view, nameOf }: Ctx) {
  const [text, setText] = useState('');
  const steal = view.phase === 'steal';
  const isAlien = view.alienIds.includes(view.meId);
  const me = view.players.find((p) => p.id === view.meId)!;
  const full = !steal && view.myPending >= view.maxPending;

  if (!view.canGuess) {
    let title = 'Listen in…';
    let body = `${nameOf(view.alienId)}'s team is guessing. No helping!`;
    if (steal) {
      title = view.stealTeam === me.team ? 'Your team is stealing!' : 'They get one guess to steal…';
      body = isAlien ? 'You know the word, so stay quiet!' : 'Fingers crossed.';
    } else if (isAlien) {
      title = 'You know the word';
      body = `${nameOf(view.alienId)} is the Alien this round. Watch your rivals squirm.`;
    }
    return (
      <div className="stage ft-stage">
        <h3 className="stage-title">{title}</h3>
        <p>{body}</p>
      </div>
    );
  }

  return (
    <div className={`stage ft-stage ${steal ? 'steal' : ''}`}>
      <h3 className="stage-title">{steal ? 'One guess to steal it!' : 'Shout a guess!'}</h3>
      <p>
        {steal
          ? 'Make it count. Get it right and your team takes the word. Miss and nobody does.'
          : 'Anything goes: “a land mammal”, “my dog”, “something green and smelly”. Only the exact noun wins.'}
      </p>
      <form
        className="inline-form shout-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() || full) return;
          sfx.select();
          gameAction({ type: 'guess', text });
          setText('');
        }}
      >
        <input autoFocus value={text} maxLength={40} placeholder={steal ? 'Your final answer' : 'Frog?'} onChange={(e) => setText(e.target.value)} aria-label="Your guess" />
        <Button tone="red" type="submit" sound={null} disabled={!text.trim() || full}>
          {steal ? 'Steal!' : 'Shout!'}
        </Button>
      </form>
      {!steal && (
        <p className="small">
          {full ? 'The Alien is still thinking about your guesses…' : `Up to ${view.maxPending} guesses can wait for the Alien at once.`}
        </p>
      )}
    </div>
  );
}

function Trail({ view }: { view: ToastView }) {
  const steps = ['French Toast', ...view.feed.filter((e): e is GuessEntry => e.kind === 'guess' && (e.verdict === 'closer' || e.verdict === 'correct')).map((e) => e.text)];
  return (
    <ol className="trail" aria-label="How the crew got there">
      {steps.map((s, i) => (
        <li key={i}>{s}</li>
      ))}
    </ol>
  );
}

function Reveal({ view, nameOf }: Ctx) {
  const r = view.result;
  const me = view.players.find((p) => p.id === view.meId)!;
  const present = view.players.filter((p) => !p.gone);
  const ready = present.filter((p) => p.ready).length;
  return (
    <div className={`stage ft-stage reveal ${r?.solved ? 'reveal-win' : 'reveal-lose'}`}>
      {r && <NounCard word={r.word} label="The secret word was" flip />}
      {r && <p className="announce">{r.note}</p>}
      {r?.solved && view.mode.id === 'coop' && <p className="points-pop">+{r.points} toast</p>}
      <Trail view={view} />
      <Button tone="b" sound="select" disabled={me.ready} onClick={() => gameAction({ type: 'ready' })}>
        {me.ready ? `✓ Ready (${ready}/${present.length})` : view.wordIndex >= view.totalWords ? `Results (${ready}/${present.length})` : `Next word (${ready}/${present.length})`}
      </Button>
      {r?.solverId && <p className="small">Cracked by {nameOf(r.solverId)}.</p>}
    </div>
  );
}

function GameOver({ view, isHost, nameOf }: Ctx) {
  const teams = view.mode.id === 'teams';
  const title = teams ? (view.winnerTeam === null ? "It's a Draw!" : `${view.teams[view.winnerTeam]!.name} Wins!`) : view.rank ?? 'Game Over';
  const slices = view.maxCrewScore ? Math.round((view.crewScore / view.maxCrewScore) * 5) : 0;
  return (
    <div className="stage ft-stage stage-over">
      <ChunkyText text={title} className="winner-text" />
      {teams ? (
        <p>{view.teams.map((t) => `${t.name}: ${t.score}`).join(' · ')}</p>
      ) : (
        <>
          <div className="toast-meter" aria-label={`${view.crewScore} of ${view.maxCrewScore} toast points`}>
            {Array.from({ length: 5 }, (_, i) => (
              <ToastSprite key={i} className={i < slices ? 'meter-on' : 'meter-off'} />
            ))}
          </div>
          <p>
            Your crew scored <b>{view.crewScore}</b> of {view.maxCrewScore} toast points.
          </p>
        </>
      )}
      <ul className="history">
        {view.history.map((h, i) => (
          <li key={i} className={h.solved ? 'history-win' : 'history-lose'}>
            <b>{h.word}</b>
            <span>{h.solved ? `${teams && h.team !== null ? view.teams[h.team]!.name.split(' ')[0] + ' · ' : ''}round ${h.round} · ${nameOf(h.solverId ?? '')}` : 'not cracked'}</span>
          </li>
        ))}
      </ul>
      {isHost ? (
        <Button tone="red" size="lg" sound="join" onClick={() => send({ type: 'returnToLobby' })}>
          Back to Lobby
        </Button>
      ) : (
        <p className="waiting">Waiting for the host…</p>
      )}
    </div>
  );
}

// ---- side column ----------------------------------------------------------------

function Feed({ view, nameOf, colorOf }: Ctx) {
  const isActiveAlien = view.alienId === view.meId && (view.phase === 'guess' || view.phase === 'hint');
  return (
    <section className="ft-panel feed">
      <h2 className="ft-panel-title">Transmission Log</h2>
      <div className="feed-scroll">
        <ol className="feed-list">
          {view.feed.map((e) =>
            e.kind === 'note' ? (
              <li key={e.id} className={`feed-note feed-${e.tone}`}>
                {e.text}
              </li>
            ) : (
              <li key={e.id} className={`feed-guess verdict-${e.verdict ?? 'pending'}`}>
                <span className="feed-ask">
                  <i style={{ background: colorOf(e.playerId) }} />
                  <b>{nameOf(e.playerId)}</b> {e.text}?
                </span>
                <span className="feed-echo">
                  {e.verdict === null ? '…' : e.verdict === 'timeout' ? 'too late' : e.verdict === 'same' ? 'Same!' : `${e.echo}!`}
                </span>
                {isActiveAlien && e.verdict !== null && e.verdict !== 'timeout' && view.closest.guessId !== e.id && (
                  <button type="button" className="feed-star" title="Correction: make this the closest guess" onClick={() => gameAction({ type: 'setClosest', guessId: e.id })}>
                    ★
                  </button>
                )}
              </li>
            ),
          )}
        </ol>
      </div>
    </section>
  );
}

function Crew({ view, colorOf, lobbyPlayers }: Ctx & { lobbyPlayers: Map<string, LobbyPlayer> }) {
  const teams = view.mode.id === 'teams';
  const row = (p: ToastView['players'][number]) => {
    const away = p.gone || lobbyPlayers.get(p.id)?.connected === false;
    return (
      <li key={p.id} className={`crew-row ${away ? 'roster-away' : ''} ${p.id === view.meId ? 'crew-me' : ''}`}>
        <AlienSprite color={colorOf(p.id)} mood={view.alienIds.includes(p.id) ? 'hmm' : 'idle'} className="crew-face" />
        <span className="crew-name">{p.name}</span>
        {away && <span className="away">away</span>}
        {view.alienIds.includes(p.id) && <span className="alien-tag">ALIEN</span>}
        {view.phase === 'reveal' && p.ready && <span className="ready-tag">✓</span>}
        {p.cracked > 0 && <b className="crew-cracked" title="Words cracked">{p.cracked}</b>}
      </li>
    );
  };
  return (
    <section className="ft-panel crew">
      <h2 className="ft-panel-title">{teams ? 'Teams' : 'Earth Crew'}</h2>
      {teams ? (
        view.teams.map((t, i) => (
          <div key={t.name} className={`team-block ${TEAM_CLASS[i]} ${view.activeTeam === i ? 'team-block-active' : ''}`}>
            <h3>
              {t.name} <b>{t.score}</b>
            </h3>
            <ul className="crew-list">{view.players.filter((p) => p.team === i).map(row)}</ul>
          </div>
        ))
      ) : (
        <ul className="crew-list">{view.players.map(row)}</ul>
      )}
    </section>
  );
}
