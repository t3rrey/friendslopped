import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { LobbyPlayer, LobbyState } from '@friendslopped/shared';
import { BRUSH_SIZES, PALETTE, CHAOS_INK_COLOUR, GIANT_BRUSH_SIZE, RAINBOW_COLOURS, STROKE_LIMIT, TINY_BRUSH_SIZE, rainbowColour, type ChaosChallenge, type DoodlePlayerView, type DoodleView, type TurnEndReason } from '@friendslopped/doodle';
import { gameAction, send, useNet, useSecondsUntil } from '../net.ts';
import { sfx } from '../sfx.ts';
import { Button, HudCode } from '../ui.tsx';
import { DoodleRules } from './DoodleSettings.tsx';
import { liveBoard } from './board.ts';
import { Mii } from './Mii.tsx';
import { Sketchpad, type Brush, type Tool } from './Sketchpad.tsx';
import { BarButton, HomeMenu, WiiDialog } from './wii.tsx';
import { DrawingReactions } from './DrawingReactions.tsx';
import { PlayerReaction } from './PlayerReaction.tsx';
import { ChaosBanner, ChaosReveal } from './ChaosBanner.tsx';
import { chaosBrush, chaosEffects } from './chaos.ts';

const REASONS: Record<TurnEndReason, string> = {
  allGuessed: 'Everyone guessed it!',
  timeUp: "Time's up!",
  drawerLeft: 'The drawer left.',
  skipped: 'The host skipped ahead.',
};

interface Ctx {
  view: DoodleView;
  nameOf: (id: string) => string;
  colorOf: (id: string) => number;
}

export function DoodleGame({ lobby }: { lobby: LobbyState }) {
  const view = lobby.game as DoodleView;
  const me = useNet((s) => s.me)!;
  const isHost = lobby.hostId === me.id;
  const lobbyPlayers = new Map(lobby.players.map((p) => [p.id, p]));
  const ctx: Ctx = {
    view,
    nameOf: (id) => view.players.find((p) => p.id === id)?.name ?? '?',
    colorOf: (id) => lobbyPlayers.get(id)?.color ?? view.players.find((p) => p.id === id)?.seat ?? 0,
  };
  const drawing = view.phase === 'draw' && view.drawerId === view.meId;
  const [selectedBrush, setBrush] = useState<Brush>({ tool: 'pen', color: 13, size: 10 });
  const brush = chaosBrush(selectedBrush, view.chaos);
  const strokes = useStrokeBudget(view);
  const [menu, setMenu] = useState<'home' | 'rules' | null>(null);
  useGuessChime(view);
  useChaosSting(view);

  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        liveBoard.undo();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [drawing]);

  const chaosOn = view.chaos !== null && view.phase !== 'gameOver';
  const outOfStrokes = drawing && strokes.left === 0;
  const frameClass = [
    'board-frame',
    chaosOn && view.phase === 'draw' ? 'board-frame-chaos' : '',
    drawing && view.chaos?.id === 'blindfold' && !outOfStrokes ? 'fx-blind' : '',
  ].join(' ');

  return (
    <div className={`doodle phase-${view.phase} ${chaosOn ? 'is-chaos' : ''}`}>
      <header className="doodle-hud">
        <BarButton kind="wii" label="HOME Menu" sound={sfx.homeOpen} onClick={() => setMenu('home')} />
        <div className="hud-round">
          Round <b>{view.round}</b> of {view.totalRounds}
        </div>
        <WordHint view={view} />
        <Countdown view={view} />
        <div className="doodle-hud-right">
          <HudCode code={lobby.code} />
          {isHost && view.phase !== 'gameOver' && (
            <Button tone="z" size="sm" title="Host: skip the rest of this phase" onClick={() => gameAction({ type: 'advance' })}>
              Skip ▶▶
            </Button>
          )}
        </div>
      </header>

      <div className="doodle-body">
        <PlayerList {...ctx} lobbyPlayers={lobbyPlayers} />
        <main className="doodle-stage">
          <ChaosBanner view={view} />
          <div className={frameClass}>
            <Sketchpad
              source={liveBoard}
              brush={drawing && !outOfStrokes ? brush : null}
              effects={drawing ? chaosEffects(view.chaos) : undefined}
              onStroke={drawing ? strokes.spend : undefined}
            />
            <Overlay {...ctx} isHost={isHost} />
            {outOfStrokes && (
              <p className="board-toast" role="status">
                <span aria-hidden="true">🔟</span> Out of strokes! Hope they guess it.
              </p>
            )}
          </div>
          {drawing ? (
            <Toolbar brush={brush} setBrush={setBrush} chaos={view.chaos} strokesLeft={strokes.left} />
          ) : (
            <p className="stage-caption">{caption(ctx)}</p>
          )}
          <DrawingReactions view={view} />
        </main>
        <Chat {...ctx} />
      </div>

      {menu === 'home' && <HomeMenu players={lobby.players} inGame onClose={() => setMenu(null)} onRules={() => setMenu('rules')} />}
      {menu === 'rules' && (
        <WiiDialog
          title="How to Play"
          onClose={() => setMenu(null)}
          actions={
            <Button tone="a" sound="plink" onClick={() => setMenu(null)}>
              OK
            </Button>
          }
        >
          <DoodleRules lobby={lobby} />
        </WiiDialog>
      )}
    </div>
  );
}

function useGuessChime(view: DoodleView) {
  const guessed = view.players.filter((p) => p.guessed).length;
  const prev = useRef(guessed);
  useEffect(() => {
    if (guessed > prev.current) sfx.chime();
    prev.current = guessed;
  }, [guessed]);
}

/** The reel ticks and lands as a chaos turn is revealed. */
function useChaosSting(view: DoodleView) {
  const turn = view.chaos && view.phase !== 'gameOver' ? view.turnId : null;
  const prev = useRef<number | null>(null);
  useEffect(() => {
    if (turn !== null && turn !== prev.current) sfx.chaosReel();
    prev.current = turn;
  }, [turn]);
}

/**
 * Ten Strokes: the drawer's own count runs ahead of the server's, which only
 * arrives with lobby updates. Take whichever is lower; a reload falls back to the server's.
 */
function useStrokeBudget(view: DoodleView) {
  const [spent, setSpent] = useState({ turn: -1, used: 0 });
  const used = spent.turn === view.turnId ? spent.used : 0;
  const left = view.strokesLeft === null ? null : Math.max(0, Math.min(view.strokesLeft, STROKE_LIMIT - used));
  const spend = () => {
    if (left === null) return;
    setSpent((s) => ({ turn: view.turnId, used: (s.turn === view.turnId ? s.used : 0) + 1 }));
  };
  return { left, spend };
}

function caption({ view, nameOf }: Ctx) {
  const me = view.players.find((p) => p.id === view.meId)!;
  const drawer = nameOf(view.drawerId);
  if (view.phase !== 'draw') return ' ';
  if (me.guessed) return 'You got it! Chat with the others who know the word.';
  return `${drawer} is drawing. Type your guesses in the chat!`;
}

/** The word as letter tiles: blanks for guessers, the real thing once you know it. */
function WordHint({ view }: { view: DoodleView }) {
  const isDrawer = view.drawerId === view.meId;
  if (view.phase === 'choose') {
    return <div className="word-hint word-hint-wait">{isDrawer ? 'Pick a word!' : 'Waiting for a word…'}</div>;
  }
  if (view.phase === 'draw' && isDrawer && view.chaos?.id === 'memory' && !view.word) {
    return <div className="word-hint word-hint-wait">Draw from memory!</div>;
  }
  const shown = view.word ?? view.hint;
  if (!shown) return <div className="word-hint" />;
  const counts = view.hint.split(' ').map((w) => w.length).join(' ');
  const label =
    view.phase === 'draw' && view.word ? (isDrawer ? 'Draw this' : 'You got it') : view.phase === 'draw' ? 'Guess this' : 'The word';
  return (
    <div className={`word-hint ${view.word ? 'word-hint-known' : ''}`} aria-label={view.word ?? `${counts} letters`}>
      <small>{label}</small>
      <span className="word-letters">
        {[...shown].map((ch, i) =>
          ch === ' ' ? (
            <span key={i} className="hint-gap" />
          ) : (
            <span key={i} className={`hint-letter ${ch === '_' ? 'hint-blank' : ''}`}>
              {ch === '_' ? '' : ch}
            </span>
          ),
        )}
        <sup>{counts}</sup>
      </span>
    </div>
  );
}

function Countdown({ view }: { view: DoodleView }) {
  const seconds = useSecondsUntil(view.phaseEndsAt);
  if (view.phase === 'gameOver') return <span />;
  const total = view.phase === 'draw' ? view.drawTime : Math.max(seconds, 1);
  const frac = Math.min(1, seconds / total);
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <div className={`doodle-timer ${seconds <= 10 && view.phase === 'draw' ? 'doodle-timer-low' : ''}`} aria-label={`${seconds} seconds left`}>
      <svg viewBox="0 0 64 64" aria-hidden>
        <circle cx="32" cy="32" r={r} className="timer-track" />
        <circle cx="32" cy="32" r={r} className="timer-ring" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} />
      </svg>
      <span>{seconds}</span>
    </div>
  );
}

function PlayerList({ view, colorOf, lobbyPlayers }: Ctx & { lobbyPlayers: Map<string, LobbyPlayer> }) {
  const ranked = [...view.players].sort((a, b) => b.score - a.score || a.seat - b.seat);
  const rank = (p: DoodlePlayerView) => ranked.findIndex((q) => q.score === p.score) + 1;
  return (
    <aside className="doodle-players">
      <ol>
        {view.players.map((p) => {
          const away = p.gone || lobbyPlayers.get(p.id)?.connected === false;
          return (
            <li
              key={p.id}
              className={`mii-row ${p.guessed ? 'mii-row-guessed' : ''} ${p.id === view.meId ? 'mii-row-me' : ''} ${away ? 'mii-row-gone' : ''} ${
                p.id === view.drawerId && view.phase !== 'gameOver' ? 'mii-row-drawing' : ''
              }`}
            >
              <span className="mii-rank">#{rank(p)}</span>
              <Mii seed={p.id} color={colorOf(p.id)} />
              <span className="mii-info">
                <b>{p.name}</b>
                <small>
                  {p.score} pts{p.id === view.meId && <em> · you</em>}
                  {away && <span className="mii-away"> · away</span>}
                </small>
              </span>
              {p.id === view.drawerId && view.phase !== 'gameOver' && (
                <span className="mii-drawing">
                  {view.chaos && (
                    <span className="mii-chaos" title={`Chaos: ${view.chaos.name}`} key={view.turnId}>
                      {view.chaos.icon}
                    </span>
                  )}
                  <PencilIcon />
                </span>
              )}
              {p.reaction && view.phase !== 'gameOver' && (
                <PlayerReaction key={p.reaction.id} reaction={p.reaction} name={p.name} />
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

function Overlay({ view, nameOf, colorOf, isHost }: Ctx & { isHost: boolean }) {
  const isDrawer = view.drawerId === view.meId;
  let body: ReactNode = null;
  const reveal = view.chaos && view.phase === 'choose' && (
    <ChaosReveal challenge={view.chaos} turnId={view.turnId} isDrawer={isDrawer} />
  );
  if (view.phase === 'choose') {
    body = isDrawer ? (
      <>
        {reveal}
        <h2 className={reveal ? 'after-reveal' : ''}>Choose a word</h2>
        <div className={`word-choices ${reveal ? 'after-reveal' : ''}`}>
          {view.choices?.map((w, i) => (
            <Button key={w} tone="a" size="lg" sound="plink" onClick={() => gameAction({ type: 'choose', index: i })}>
              {w}
            </Button>
          ))}
        </div>
      </>
    ) : reveal ? (
      <>
        {reveal}
        <h2 className="after-reveal">{nameOf(view.drawerId)} is choosing a word…</h2>
      </>
    ) : (
      <>
        <Mii seed={view.drawerId} color={colorOf(view.drawerId)} className="mii-big" />
        <h2>{nameOf(view.drawerId)} is choosing a word…</h2>
      </>
    );
  } else if (view.phase === 'turnEnd' && view.turnResult) {
    const scored = [...view.players].filter((p) => !p.gone).sort((a, b) => (b.turnPoints ?? 0) - (a.turnPoints ?? 0));
    body = (
      <>
        <p className="overlay-kicker">{REASONS[view.turnResult.reason]}</p>
        {view.chaos && (
          <p className={`chaos-tag chaos-${view.chaos.id}`}>
            <span aria-hidden="true">{view.chaos.icon}</span> {view.chaos.name} challenge
          </p>
        )}
        {view.turnResult.word ? (
          <h2>
            The word was <span className="reveal-word">{view.turnResult.word}</span>
          </h2>
        ) : (
          <h2>{nameOf(view.drawerId)} left before drawing.</h2>
        )}
        <ul className="turn-scores">
          {scored.map((p) => (
            <li key={p.id} className={p.turnPoints ? 'turn-scored' : ''}>
              <Mii seed={p.id} color={colorOf(p.id)} />
              <span>{p.name}</span>
              <b>{p.turnPoints ? `+${p.turnPoints}` : '0'}</b>
            </li>
          ))}
        </ul>
      </>
    );
  } else if (view.phase === 'gameOver') {
    body = <Podium view={view} nameOf={nameOf} colorOf={colorOf} isHost={isHost} />;
  }
  if (!body) return null;
  return (
    <div className={`board-overlay overlay-${view.phase}`} key={`${view.phase}-${view.round}-${view.drawerId}`}>
      {body}
    </div>
  );
}

const MEDALS = ['gold', 'silver', 'bronze'] as const;

function Podium({ view, colorOf, isHost }: Ctx & { isHost: boolean }) {
  const ranked = [...view.players].filter((p) => !p.gone).sort((a, b) => b.score - a.score || a.seat - b.seat);
  const top = ranked.slice(0, 3);
  // 2nd, 1st, 3rd from left to right, like a real podium.
  const stands = [top[1], top[0], top[2]].map((p, i) => ({ p, place: [1, 0, 2][i]! })).filter((s) => s.p);
  const iWon = view.winnerIds.includes(view.meId);
  return (
    <div className="podium-wrap">
      <h2>{view.winnerIds.length > 1 ? "It's a tie!" : iWon ? 'You win!' : 'Results'}</h2>
      <div className="podium">
        {stands.map(({ p, place }) => (
          <div key={p!.id} className={`stand stand-${place + 1}`}>
            <Mii seed={p!.id} color={colorOf(p!.id)} />
            <span className={`medal medal-${MEDALS[place]}`}>{place + 1}</span>
            <b>{p!.name}</b>
            <small>{p!.score} pts</small>
            <span className="stand-block" />
          </div>
        ))}
      </div>
      {ranked.length > 3 && (
        <ol className="podium-rest" start={4}>
          {ranked.slice(3).map((p) => (
            <li key={p.id}>
              {p.name} <small>{p.score} pts</small>
            </li>
          ))}
        </ol>
      )}
      {isHost ? (
        <Button tone="red" size="lg" sound="join" className="wii-start" onClick={() => send({ type: 'returnToLobby' })}>
          Back to Lobby
        </Button>
      ) : (
        <p className="waiting">Waiting for the host…</p>
      )}
    </div>
  );
}

function Toolbar({
  brush,
  setBrush,
  chaos,
  strokesLeft,
}: {
  brush: Brush;
  setBrush: (b: Brush) => void;
  chaos: ChaosChallenge | null;
  strokesLeft: number | null;
}) {
  const lockedSize = chaos?.id === 'giantBrush' ? GIANT_BRUSH_SIZE : chaos?.id === 'tinyBrush' ? TINY_BRUSH_SIZE : null;
  const noErasing = chaos?.id === 'noErasing';
  const rainbow = chaos?.id === 'rainbow';
  const pick = (patch: Partial<Brush>) => {
    sfx.pop();
    setBrush({ ...brush, ...patch });
  };
  const tool = (t: Tool, label: string, icon: ReactNode) => (
    <button type="button" className={`tool ${brush.tool === t ? 'tool-on' : ''}`} aria-label={label} title={label} disabled={(t === 'fill' && lockedSize !== null) || (t === 'eraser' && noErasing)} onClick={() => pick({ tool: t })}>
      {icon}
    </button>
  );
  return (
    <div className={`toolbar ${chaos ? `toolbar-chaos-${chaos.id}` : ''} ${strokesLeft === 0 ? 'toolbar-spent' : ''}`}>
      {strokesLeft !== null && <StrokePips left={strokesLeft} />}
      {rainbow ? (
        <RainbowStrip />
      ) : (
      <div className="palette" role="radiogroup" aria-label="Colour">
        {PALETTE.map((hex, i) => (
          <button
            key={hex}
            type="button"
            role="radio"
            aria-checked={brush.color === i}
            aria-label={hex}
            disabled={(chaos?.id === 'oneColour' && i !== CHAOS_INK_COLOUR) || (noErasing && i === 0)}
            className={`swatch ${brush.color === i && brush.tool !== 'eraser' ? 'swatch-on' : ''}`}
            style={{ ['--swatch' as string]: hex }}
            onClick={() => pick({ color: i, tool: brush.tool === 'eraser' ? 'pen' : brush.tool })}
          />
        ))}
      </div>
      )}
      <div className="sizes" role="radiogroup" aria-label="Brush size">
        {BRUSH_SIZES.map((size) => (
          <button
            key={size}
            type="button"
            role="radio"
            aria-checked={brush.size === size}
            aria-label={`Size ${size}`}
            disabled={lockedSize !== null && size !== lockedSize}
            className={`size ${brush.size === size ? 'size-on' : ''}`}
            onClick={() => pick({ size, tool: brush.tool === 'fill' ? 'pen' : brush.tool })}
          >
            <span style={{ width: 4 + size / 2, height: 4 + size / 2 }} />
          </button>
        ))}
      </div>
      <div className="tools">
        {tool('pen', 'Pen', <PencilIcon />)}
        {tool(
          'fill',
          'Fill',
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M5 11l7-7 7 7-7 7Z" />
            <path d="M19 15s2 2.6 2 4a2 2 0 0 1-4 0c0-1.4 2-4 2-4Z" className="icon-solid" />
          </svg>,
        )}
        {tool(
          'eraser',
          'Eraser',
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M14 4l6 6-9 9H6l-3-3Z" />
            <path d="M9 9l6 6M11 19h10" />
          </svg>,
        )}
        <button type="button" className="tool" aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)" disabled={noErasing} onClick={() => {
            sfx.back();
            liveBoard.undo();
          }}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M9 14L4 9l5-5" />
            <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
          </svg>
        </button>
        <button type="button" className="tool" aria-label="Clear" title="Clear" disabled={noErasing} onClick={() => {
            sfx.back();
            liveBoard.clear();
          }}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/** Ten Strokes: one pip per stroke, emptied as they're spent. */
function StrokePips({ left }: { left: number }) {
  return (
    <div className={`stroke-pips ${left <= 3 ? 'stroke-pips-low' : ''}`} role="meter" aria-label="Strokes left" aria-valuemin={0} aria-valuemax={STROKE_LIMIT} aria-valuenow={left}>
      <b>{left}</b>
      <span className="pip-row" aria-hidden="true">
        {Array.from({ length: STROKE_LIMIT }, (_, i) => (
          <span key={i} className={`pip ${i < left ? 'pip-full' : ''}`} />
        ))}
      </span>
    </div>
  );
}

/** Rainbow Brush: the colours roll forward on their own, with the next one lifted. */
function RainbowStrip() {
  const next = useSyncExternalStore(liveBoard.subscribe, () => rainbowColour((liveBoard.ops().at(-1)?.s ?? 0) + 1));
  return (
    <div className="rainbow-strip" aria-label={`Next colour: ${PALETTE[next]}`}>
      <small>Next</small>
      {RAINBOW_COLOURS.map((c) => (
        <span key={c} className={`swatch rainbow-swatch ${c === next ? 'swatch-on' : ''}`} style={{ ['--swatch' as string]: PALETTE[c] }} />
      ))}
    </div>
  );
}

function PencilIcon() {
  return (
    <svg className="pencil-icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M4 20l1-5L16 4l4 4L9 19Z" />
      <path d="M13 7l4 4" />
    </svg>
  );
}

function Chat({ view, nameOf, colorOf }: Ctx) {
  const [text, setText] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const lastId = view.chat.at(-1)?.id;
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId]);
  const me = view.players.find((p) => p.id === view.meId)!;
  const insider = view.phase === 'draw' && (view.drawerId === view.meId || me.guessed);
  const placeholder = insider ? 'Message players who got it…' : view.phase === 'draw' ? 'Type your guess here…' : 'Say something…';

  return (
    <section className="doodle-chat">
      <h2 className="chat-title">Message Board</h2>
      <ol ref={listRef} className="chat-lines" aria-live="polite">
        {view.chat.map((l) => (
          <li key={l.id} className={`line line-${l.kind}`}>
            {l.playerId && (l.kind === 'chat' || l.kind === 'secret') && (
              <b style={{ ['--who' as string]: `var(--p${colorOf(l.playerId) % 12})` }}>{nameOf(l.playerId)}: </b>
            )}
            {l.text}
          </li>
        ))}
      </ol>
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          gameAction({ type: 'chat', text });
          setText('');
        }}
      >
        <input value={text} maxLength={100} placeholder={placeholder} aria-label="Chat or guess" onChange={(e) => setText(e.target.value)} />
      </form>
    </section>
  );
}
