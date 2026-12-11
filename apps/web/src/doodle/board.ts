import type { DoodleEvent, DoodleView, DrawOp } from '@friendslopped/doodle';
import { gameAction, getState, onGameEvent, subscribe } from '../net.ts';

/** A drawing the Board renders: the live game, or a scratch pad in the lobby. */
export interface BoardSource {
  ops(): DrawOp[];
  /** Called with the new op when one is appended, or with nothing when the whole board must be redrawn. */
  subscribe(listener: (op?: DrawOp) => void): () => void;
  add(op: DrawOp): void;
  undo(): void;
  clear(): void;
}

/** Removes the last stroke (every op sharing its stroke id). */
function popStroke(ops: DrawOp[]) {
  const last = ops.at(-1);
  while (last && ops.at(-1)?.s === last.s) ops.pop();
}

class Board implements BoardSource {
  protected list: DrawOp[] = [];
  private listeners = new Set<(op?: DrawOp) => void>();

  ops = () => this.list;
  subscribe = (listener: (op?: DrawOp) => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  protected emit(op?: DrawOp) {
    for (const l of this.listeners) l(op);
  }
  protected reset(ops: DrawOp[]) {
    this.list = [...ops];
    this.emit();
  }
  add(op: DrawOp) {
    this.list.push(op);
    this.emit(op);
  }
  undo() {
    popStroke(this.list);
    this.emit();
  }
  clear() {
    this.reset([]);
  }
}

export const localBoard = (): BoardSource => new Board();

/**
 * The game's drawing, kept in step with the server. Lobby snapshots carry the
 * full canvas and strokes stream in between them. They can arrive in either
 * order (snapshots are re-read from the store), so both carry the canvas
 * revision and whichever is newer wins. This listens synchronously instead of
 * waiting for React to render.
 */
class LiveBoard extends Board {
  private lastCanvas: DrawOp[] | null = null;
  private lastLobbyCode = '';
  private rev = -1;
  /** The turn whose drawing this player owns; their local copy runs ahead of the server's. */
  private ownTurn = '';

  constructor() {
    super();
    subscribe(() => this.sync());
    onGameEvent((e) => this.apply(e as DoodleEvent));
  }

  private sync() {
    const { lobby, me, status } = getState();
    if (status === 'reconnecting') {
      // Force the drawer's canvas to reconcile with the server once the socket comes back.
      this.ownTurn = '';
      this.lastCanvas = null;
    }
    const view = lobby?.gameId === 'doodle' ? (lobby.game as DoodleView | null) : null;
    if (!view || !lobby) {
      this.rev = -1; // the next game starts counting again
      this.lastLobbyCode = '';
      this.ownTurn = '';
      return;
    }
    if (lobby.code !== this.lastLobbyCode) {
      this.lastLobbyCode = lobby.code;
      this.rev = -1;
      this.ownTurn = '';
    }
    if (view.canvas === this.lastCanvas) return;
    this.lastCanvas = view.canvas;
    const turn = `${lobby.code}:${view.turnId}:${view.drawerId}`;
    if (view.phase === 'draw' && view.drawerId === me?.id) {
      if (this.ownTurn === turn) return;
      this.ownTurn = turn;
    } else {
      this.ownTurn = '';
      // Strokes newer than this snapshot already arrived.
      if (view.canvasRev < this.rev) return;
    }
    this.rev = view.canvasRev;
    this.reset(view.canvas);
  }

  private apply(e: DoodleEvent) {
    if (e.rev <= this.rev) return;
    this.rev = e.rev;
    if (e.kind === 'op') super.add(e.op);
    else if (e.kind === 'undo') super.undo();
    else if (e.kind === 'clear') super.clear();
  }

  add(op: DrawOp) {
    super.add(op);
    gameAction({ type: 'draw', op });
  }
  private canErase() {
    const lobby = getState().lobby;
    return lobby?.gameId !== 'doodle' || (lobby.game as DoodleView | null)?.chaos?.id !== 'noErasing';
  }
  undo() {
    if (!this.list.length || !this.canErase()) return;
    super.undo();
    gameAction({ type: 'undo' });
  }
  clear() {
    if (!this.list.length || !this.canErase()) return;
    super.clear();
    gameAction({ type: 'clear' });
  }
}

export const liveBoard: BoardSource = new LiveBoard();
