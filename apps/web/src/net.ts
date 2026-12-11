import { useSyncExternalStore } from 'react';
import type { ClientMessage, GameInfo, LeaderboardData, LobbyState, LobbySummary, RejoinSeat, ServerMessage } from '@friendslopped/shared';
import type { ToastView } from '@friendslopped/frenchtoast';
import type { DoodleView } from '@friendslopped/doodle';
import { sfx } from './sfx.ts';
import { toastCues } from './frenchtoast/cues.ts';
import { drawingRatingCue } from './doodle/cues.ts';

export interface SavedRejoin {
  token: string;
  code: string;
  lobbyName: string;
  gameId: string;
  playerName: string;
  updatedAt: number;
}

export interface RejoinPrompt {
  code: string;
  lobbyName: string;
  gameId: string;
  players: RejoinSeat[];
}

export interface NetState {
  status: 'idle' | 'connecting' | 'open' | 'reconnecting';
  me: { id: string; name: string } | null;
  games: GameInfo[];
  lobbies: LobbySummary[];
  lobby: LobbyState | null;
  /** Game whose lobby browser is open (before joining a lobby). */
  browsing: string | null;
  /** serverTime ≈ Date.now() + clockOffset */
  clockOffset: number;
  toast: { id: number; text: string; tone: 'error' | 'info' } | null;
  /** The leaderboard overlay is open. */
  boardOpen: boolean;
  /** Last leaderboard the server sent, or null before the first. */
  board: LeaderboardData | null;
  /** Disconnected seat picker shown when joining an in-progress lobby with a different name. */
  rejoinOptions: RejoinPrompt | null;
  /** Last active lobby saved across tab closes so players can easily jump back in. */
  savedRejoin: SavedRejoin | null;
}

const TOKEN_KEY = 'fs.session';
const NAME_KEY = 'fs.name';
const REJOIN_KEY = 'fs.rejoin';
const REJOIN_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const PING_MS = 15_000;
const PONG_TIMEOUT_MS = 8_000;
const CONNECT_TIMEOUT_MS = 8_000;
/** Vercel kills WebSocket functions at maxDuration (800s); silently roll the socket before then. */
const ROTATE_MS = 11 * 60_000;
const ROTATE_RETRY_MS = 15_000;

function readSavedRejoin(): SavedRejoin | null {
  try {
    const raw = localStorage.getItem(REJOIN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedRejoin>;
    if (
      typeof parsed.token !== 'string' ||
      typeof parsed.code !== 'string' ||
      typeof parsed.lobbyName !== 'string' ||
      typeof parsed.gameId !== 'string' ||
      typeof parsed.playerName !== 'string' ||
      typeof parsed.updatedAt !== 'number'
    ) {
      return null;
    }
    if (Date.now() - parsed.updatedAt > REJOIN_MAX_AGE_MS) {
      localStorage.removeItem(REJOIN_KEY);
      return null;
    }
    return parsed as SavedRejoin;
  } catch {
    return null;
  }
}

function writeSavedRejoin(entry: SavedRejoin | null) {
  try {
    if (entry) localStorage.setItem(REJOIN_KEY, JSON.stringify(entry));
    else localStorage.removeItem(REJOIN_KEY);
  } catch {}
  set({ savedRejoin: entry });
}

let state: NetState = {
  status: 'idle',
  me: null,
  games: [],
  lobbies: [],
  lobby: null,
  browsing: null,
  clockOffset: 0,
  toast: null,
  boardOpen: false,
  board: null,
  rejoinOptions: null,
  savedRejoin: readSavedRejoin(),
};
const listeners = new Set<() => void>();
let ws: WebSocket | null = null;
let rotatingWs: WebSocket | null = null;
let retry = 0;
let toastSeq = 0;
let lastName = '';
let wasDisconnected = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let pongTimer: ReturnType<typeof setTimeout> | null = null;
let connectTimer: ReturnType<typeof setTimeout> | null = null;
let rotateTimer: ReturnType<typeof setTimeout> | null = null;
let rotateTimeout: ReturnType<typeof setTimeout> | null = null;
/** Invite links look like /?join=ABCD; join as soon as we're connected. */
let pendingJoin = new URLSearchParams(location.search).get('join');

function set(patch: Partial<NetState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getState = () => state;

export function useNet<T>(select: (s: NetState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}

export const browse = (gameId: string | null) => set({ browsing: gameId });
export const pendingInviteCode = () => pendingJoin?.trim().toUpperCase() || null;

/** Opens the leaderboard overlay and fetches fresh standings. */
export function openLeaderboard() {
  set({ boardOpen: true });
  send({ type: 'getLeaderboard' });
}

export const closeLeaderboard = () => set({ boardOpen: false });
export const dismissRejoinOptions = () => set({ rejoinOptions: null });
export const clearSavedRejoin = () => writeSavedRejoin(null);

export function reclaimSeat(code: string, playerId: string) {
  set({ rejoinOptions: null });
  send({ type: 'joinLobby', code, reclaimPlayerId: playerId });
}

export const savedName = () => localStorage.getItem(NAME_KEY) ?? '';

export function toast(text: string, tone: 'error' | 'info' = 'info') {
  const id = ++toastSeq;
  set({ toast: { id, text, tone } });
  setTimeout(() => state.toast?.id === id && set({ toast: null }), 3500);
}

const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

function cancelRotation() {
  if (rotateTimer) {
    clearTimeout(rotateTimer);
    rotateTimer = null;
  }
  if (rotateTimeout) {
    clearTimeout(rotateTimeout);
    rotateTimeout = null;
  }
  if (rotatingWs) {
    const stale = rotatingWs;
    rotatingWs = null;
    try {
      stale.close();
    } catch {}
  }
}

function clearTimers() {
  cancelRotation();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (pongTimer) {
    clearTimeout(pongTimer);
    pongTimer = null;
  }
  if (connectTimer) {
    clearTimeout(connectTimer);
    connectTimer = null;
  }
}

function scheduleRotation(delayMs = ROTATE_MS) {
  if (rotateTimer) clearTimeout(rotateTimer);
  rotateTimer = setTimeout(() => {
    rotateTimer = null;
    rotateConnection();
  }, delayMs);
}

function attachPrimaryHandlers(socket: WebSocket, fallbackName: string) {
  socket.onmessage = (e) => {
    if (ws !== socket) return;
    if (pongTimer) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
    receive(JSON.parse(e.data) as ServerMessage);
  };
  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    clearTimers();
    wasDisconnected = true;
    retry++;
    set({ status: 'reconnecting' });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect(savedName() || lastName || fallbackName);
    }, Math.min(5000, 400 * retry));
  };
}

/** Opens a fresh WebSocket and swaps over cleanly before Vercel's 800s maxDuration closes the old one. */
function rotateConnection() {
  if (!ws || ws.readyState !== WebSocket.OPEN || !state.me || rotatingWs) return;
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token) return;
  const currentName = state.me.name;
  const next = new WebSocket(wsUrl());
  rotatingWs = next;

  const failRotation = () => {
    if (rotatingWs !== next) return;
    rotatingWs = null;
    if (rotateTimeout) {
      clearTimeout(rotateTimeout);
      rotateTimeout = null;
    }
    try {
      next.close();
    } catch {}
    if (ws && ws.readyState === WebSocket.OPEN) scheduleRotation(ROTATE_RETRY_MS);
  };

  rotateTimeout = setTimeout(failRotation, CONNECT_TIMEOUT_MS);

  next.onopen = () => {
    if (rotatingWs !== next) {
      try {
        next.close();
      } catch {}
      return;
    }
    next.send(JSON.stringify({ type: 'hello', name: currentName, sessionToken: token }));
  };

  next.onmessage = (e) => {
    if (rotatingWs !== next) return;
    const msg = JSON.parse(e.data) as ServerMessage;
    if (msg.type !== 'welcome') return;
    if (rotateTimeout) {
      clearTimeout(rotateTimeout);
      rotateTimeout = null;
    }
    rotatingWs = null;
    const old = ws;
    ws = next;
    attachPrimaryHandlers(next, currentName);
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => pingNow(), PING_MS);
    if (pongTimer) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
    scheduleRotation();
    receive(msg);
    if (old && old !== next) {
      try {
        old.close(1000, 'rotate');
      } catch {}
    }
  };

  next.onclose = failRotation;
  next.onerror = failRotation;
}

function pingNow(timeoutMs = PONG_TIMEOUT_MS) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify({ type: 'ping' }));
  } catch {
    forceReconnect();
    return;
  }
  if (!pongTimer) {
    pongTimer = setTimeout(() => {
      pongTimer = null;
      forceReconnect();
    }, timeoutMs);
  }
}

function forceReconnect() {
  const old = ws;
  ws = null;
  clearTimers();
  if (old) {
    try {
      old.close();
    } catch {}
  }
  wasDisconnected = true;
  retry = 0;
  const name = savedName() || lastName || state.me?.name;
  if (name) connect(name);
}

/** Immediately drops any stale socket or backoff timer and reconnects. */
export function reconnectNow() {
  forceReconnect();
}

/** Connects (or reconnects) as `name`. Session token is per-tab so you can test with several tabs. */
export function connect(name: string) {
  lastName = name;
  localStorage.setItem(NAME_KEY, name);
  if (ws && ws.readyState <= WebSocket.OPEN) {
    send({ type: 'setName', name });
    return;
  }
  clearTimers();
  set({ status: retry || state.me ? 'reconnecting' : 'connecting' });
  const socket = new WebSocket(wsUrl());
  ws = socket;

  connectTimer = setTimeout(() => {
    if (ws !== socket || socket.readyState === WebSocket.OPEN) return;
    try {
      socket.close();
    } catch {}
  }, CONNECT_TIMEOUT_MS);

  socket.onopen = () => {
    if (ws !== socket) return;
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
    retry = 0;
    const tabToken = sessionStorage.getItem(TOKEN_KEY) ?? undefined;
    const saved = tabToken ? null : readSavedRejoin();
    socket.send(
      JSON.stringify({
        type: 'hello',
        name,
        sessionToken: tabToken,
        rejoinToken: saved?.token,
        rejoinCode: saved?.code,
      }),
    );
    pingTimer = setInterval(() => pingNow(), PING_MS);
    scheduleRotation();
  };
  attachPrimaryHandlers(socket, name);
}

export function send(msg: ClientMessage) {
  if (msg.type === 'leaveLobby') writeSavedRejoin(null);
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

export const inviteLink = (code: string) => `${location.origin}/?join=${code}`;

export const gameAction = (action: unknown) => send({ type: 'gameAction', action });

const eventListeners = new Set<(event: unknown) => void>();

/** Game events (like brush strokes) arrive outside the lobby state; listeners run as they arrive. */
export function onGameEvent(listener: (event: unknown) => void) {
  eventListeners.add(listener);
  return () => void eventListeners.delete(listener);
}

function receive(msg: ServerMessage) {
  switch (msg.type) {
    case 'pong':
      set({ clockOffset: msg.serverNow - Date.now() });
      return;
    case 'welcome':
      sessionStorage.setItem(TOKEN_KEY, msg.sessionToken);
      set({ status: 'open', me: { id: msg.playerId, name: msg.name }, games: msg.games });
      if (wasDisconnected) {
        wasDisconnected = false;
        toast('Reconnected!', 'info');
      }
      if (pendingJoin) {
        send({ type: 'joinLobby', code: pendingJoin });
        pendingJoin = null;
        history.replaceState(null, '', location.pathname);
      }
      return;
    case 'lobbies':
      set({ lobbies: msg.lobbies });
      return;
    case 'lobby': {
      playCues(state.lobby, msg.lobby, msg.serverNow);
      const token = sessionStorage.getItem(TOKEN_KEY);
      if (msg.lobby && token && state.me) {
        writeSavedRejoin({
          token,
          code: msg.lobby.code,
          lobbyName: msg.lobby.name,
          gameId: msg.lobby.gameId,
          playerName: state.me.name,
          updatedAt: Date.now(),
        });
      } else if (!msg.lobby && token && state.savedRejoin?.token === token) {
        writeSavedRejoin(null);
      }
      set({
        lobby: msg.lobby,
        clockOffset: msg.serverNow - Date.now(),
        ...(msg.lobby ? { rejoinOptions: null } : {}),
      });
      return;
    }
    case 'rejoinOptions':
      set({
        rejoinOptions: {
          code: msg.code,
          lobbyName: msg.lobbyName,
          gameId: msg.gameId,
          players: msg.players,
        },
      });
      return;
    case 'error':
      sfx.buzz();
      toast(msg.message, 'error');
      return;
    case 'kicked':
      writeSavedRejoin(null);
      sfx.buzz();
      toast('The host removed you from the lobby.', 'error');
      return;
    case 'gameEvent':
      for (const l of eventListeners) l(msg.event);
      return;
    case 'leaderboard':
      set({ board: msg.board });
      return;
  }
}

/** Sound cues for things that happened between two lobby snapshots. Works for any game view with a `phase`. */
interface CueView {
  phase?: string;
  announcement?: { kind: string }[];
}

function playCues(prev: LobbyState | null, next: LobbyState | null, now: number) {
  const a = prev?.game as CueView | null | undefined;
  const b = next?.game as CueView | null | undefined;
  if (prev && next && next.players.length > prev.players.length) sfx.join();
  if (next?.gameId === 'frenchtoast' && b) return toastCues(a as ToastView | null | undefined, b as ToastView);
  if (next?.gameId === 'doodle' && b) {
    const previous = prev?.gameId === 'doodle' && prev.code === next.code ? (prev.game as DoodleView | null) : null;
    const cue = drawingRatingCue(previous, b as DoodleView, now);
    if (cue === 'like') sfx.cheer();
    else if (cue === 'dislike') sfx.boo();
  }
  if (!b?.phase || a?.phase === b.phase) return;
  if (b.phase === 'night') sfx.night();
  else if (b.phase === 'gameOver') sfx.fanfare();
  else if (b.announcement?.some((e) => e.kind === 'death')) sfx.death();
  else if (b.phase === 'reveal') sfx.join();
  else sfx.phase();
}

// Reconnect immediately when the network comes back or the player returns to a sleeping tab.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (!state.me && !sessionStorage.getItem(TOKEN_KEY)) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) reconnectNow();
  });
  const onWake = () => {
    if (!state.me && !sessionStorage.getItem(TOKEN_KEY)) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) reconnectNow();
    else pingNow(4000);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onWake();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) onWake();
  });
}

// Resume an existing session after a refresh.
if (sessionStorage.getItem(TOKEN_KEY) && savedName()) connect(savedName());

// ---- server clock -----------------------------------------------------------

const tickers = new Set<() => void>();
let clock: ReturnType<typeof setInterval> | null = null;

function subscribeClock(cb: () => void) {
  tickers.add(cb);
  clock ??= setInterval(() => tickers.forEach((t) => t()), 250);
  return () => {
    tickers.delete(cb);
    if (!tickers.size && clock) {
      clearInterval(clock);
      clock = null;
    }
  };
}

/** Seconds left until a server timestamp, re-rendering 4x a second. */
export function useSecondsUntil(serverTime: number) {
  return useSyncExternalStore(subscribeClock, () =>
    Math.max(0, Math.ceil((serverTime - (Date.now() + state.clockOffset)) / 1000)),
  );
}
