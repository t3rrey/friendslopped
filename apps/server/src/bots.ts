// Fills a lobby with bots that play randomly. Handy for solo testing.
//   pnpm bots ABCD 5                      → 5 bots join lobby ABCD (any game)
//   pnpm bots                             → bots host a Mafia lobby and play to the end
//   GAME=tunedin MODE=teams pnpm bots     → same, for another game/mode
//   GAME=frenchtoast pnpm bots            → French Toast (MODE=coop|teams)
//   GAME=doodle pnpm bots                 → Doodle Channel: bots scribble and guess random words
//   JOIN_DELAY_MS=3000 pnpm bots          → space the joins out, like people typing a code
//   SERVER_URL=ws://a/ws,ws://b/ws pnpm bots → spread bots over several servers
import { WebSocket } from 'ws';
import type { LobbyState, ServerMessage } from '@friendslopped/shared';
import { CANVAS_H, CANVAS_W, WORDS, type DoodleView } from '@friendslopped/doodle';
import type { MafiaView } from '@friendslopped/mafia';
import type { DialView } from '@friendslopped/tunedin';
import { NOUNS, type ToastView } from '@friendslopped/frenchtoast';

const [codeArg, countArg] = process.argv.slice(2);
const GAME = process.env.GAME ?? 'mafia';
const MODE = process.env.MODE ?? ({ mafia: 'speed', frenchtoast: 'coop', doodle: 'classic' } as Record<string, string>)[GAME] ?? 'party';
// Comma-separate several URLs to spread bots over multiple servers sharing one Redis.
const URLS = (process.env.SERVER_URL ?? 'ws://localhost:3001/ws').split(',');
const JOIN_DELAY_MS = Number(process.env.JOIN_DELAY_MS ?? 0);
const count = Number(countArg ?? (codeArg ? 4 : 6));
const NAMES = ['Bowser', 'Yoshi', 'Wario', 'Toad', 'Peach', 'Kirby', 'Fox', 'Falco', 'Ness', 'Samus', 'Link', 'Zelda'];
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

let finished = 0;

function bot(i: number, onLobby?: (code: string) => void) {
  const ws = new WebSocket(URLS[i % URLS.length]!);
  const send = (msg: object) => ws.send(JSON.stringify(msg));
  let acted = '';
  let lastPhase = '';
  ws.on('open', () => send({ type: 'hello', name: `${NAMES[i % NAMES.length]}Bot` }));
  ws.on('message', (data) => {
    const msg = JSON.parse(String(data)) as ServerMessage;
    if (msg.type === 'welcome') {
      if (onLobby) send({ type: 'createLobby', gameId: GAME, modeId: MODE, name: 'Bot Party', isPrivate: false });
      else if (codeArg || joinCode) send({ type: 'joinLobby', code: codeArg || joinCode });
    }
    if (msg.type === 'error') console.log(`[bot${i}] error: ${msg.message}`);
    if (msg.type !== 'lobby' || !msg.lobby) return;
    if (msg.lobby.gameId === 'doodle') {
      const done = playDoodle(i, msg.lobby as LobbyState<unknown, DoodleView>, send, onLobby, count);
      if (done && i === 0 && onLobby) setTimeout(() => process.exit(0), 300);
      return;
    }
    if (msg.lobby.gameId === 'frenchtoast') {
      const done = playFrenchToast(i, msg.lobby as LobbyState<unknown, ToastView>, send, onLobby, count);
      if (done && i === 0 && onLobby) setTimeout(() => process.exit(0), 300);
      return;
    }
    if (msg.lobby.gameId === 'tunedin') {
      const done = playTunedIn(i, msg.lobby as LobbyState<unknown, DialView>, send, onLobby, count);
      if (done && i === 0 && onLobby) setTimeout(() => process.exit(0), 300);
      return;
    }
    const lobby = msg.lobby as LobbyState<unknown, MafiaView>;
    if (onLobby && lobby.status === 'waiting') {
      onLobby(lobby.code);
      if (lobby.players.length >= count && !lobby.startError) send({ type: 'startGame' });
    }
    const g = lobby.game;
    if (!g) return;
    if (g.phase !== lastPhase && i === 0) {
      console.log(`--- ${g.phase} ${g.round}`);
      for (const e of g.announcement) console.log(`    ${e.text}`);
    }
    lastPhase = g.phase;
    const key = `${g.phase}${g.round}`;
    if (g.phase === 'gameOver' && i === 0 && onLobby && acted !== key) {
      acted = key;
      console.log(`=== ${g.winner} win. Roles: ${g.players.map((p) => `${p.name}=${p.role}`).join(', ')}`);
      if (++finished) setTimeout(() => process.exit(0), 300);
      return;
    }
    if (acted === key || !g.myAlive) return;
    const me = g.players.find((p) => p.id === g.meId)!;
    if ((g.phase === 'reveal' || g.phase === 'day') && !me.ready) {
      acted = key;
      setTimeout(() => send({ type: 'gameAction', action: { type: 'ready' } }), 200 + Math.random() * 600);
    }
    if (g.phase === 'night' && g.night) {
      acted = key;
      const target = pick(g.night.validTargetIds);
      setTimeout(() => send({ type: 'gameAction', action: { type: 'nightTarget', targetId: target } }), 300 + Math.random() * 800);
    }
    if (g.phase === 'vote') {
      acted = key;
      const options = [...g.players.filter((p) => p.alive && p.id !== g.meId).map((p) => p.id), 'skip'];
      setTimeout(() => send({ type: 'gameAction', action: { type: 'vote', targetId: pick(options) } }), 300 + Math.random() * 800);
    }
  });
}

let joinCode: string | undefined;
if (codeArg) {
  for (let i = 0; i < count; i++) setTimeout(() => bot(i), i * JOIN_DELAY_MS);
} else {
  bot(0, (code) => {
    if (joinCode) return;
    joinCode = code;
    console.log(`Lobby ${code}`);
    for (let i = 1; i < count; i++) setTimeout(() => bot(i), i * JOIN_DELAY_MS);
  });
}

const dialActed = new Map<number, string>();
const dialPhase = new Map<number, string>();

/** Returns true once the game is over. */
function playTunedIn(
  i: number,
  lobby: LobbyState<unknown, DialView>,
  send: (msg: object) => void,
  host: ((code: string) => void) | undefined,
  count: number,
): boolean {
  if (host && lobby.status === 'waiting') {
    host(lobby.code);
    if (lobby.players.length >= count && !lobby.startError) send({ type: 'startGame' });
  }
  const g = lobby.game;
  if (!g) return false;
  const act = (action: object, delay = 300 + Math.random() * 900) =>
    setTimeout(() => send({ type: 'gameAction', action }), delay);
  const key = `${g.phase}${g.round}`;
  if (i === 0 && dialPhase.get(i) !== key) {
    dialPhase.set(i, key);
    const scores = g.mode.id === 'teams' ? g.teams.map((t) => `${t.name} ${t.score}`).join(' · ') : g.players.map((p) => `${p.name} ${p.score}`).join(' · ');
    console.log(`--- ${g.phase} r${g.round} ${g.spectrum.left}↔${g.spectrum.right} ${g.clue ? `"${g.clue}"` : ''} | ${scores}`);
    for (const line of g.result?.lines ?? []) console.log(`    ${line}`);
  }
  if (dialActed.get(i) === key) return g.phase === 'gameOver';
  const me = g.players.find((p) => p.id === g.meId)!;
  const psychic = g.psychicId === g.meId;
  const activeTeam = g.mode.id === 'party' || me.team === g.activeTeam;
  if (g.phase === 'clue' && psychic && g.target !== null) {
    dialActed.set(i, key);
    act({ type: 'clue', text: `About ${g.target}% ${g.spectrum.right.toLowerCase()}` });
  } else if (g.phase === 'guess' && !psychic && activeTeam) {
    dialActed.set(i, key);
    act({ type: 'dial', value: Math.random() * 100 });
    act({ type: 'lock' }, 1500 + Math.random() * 1500);
  } else if (g.phase === 'counter' && !activeTeam) {
    dialActed.set(i, key);
    act({ type: 'counter', side: Math.random() < 0.5 ? 'left' : 'right' });
  } else if (g.phase === 'reveal') {
    dialActed.set(i, key);
    act({ type: 'ready' }, 800);
  } else if (g.phase === 'gameOver') {
    dialActed.set(i, key);
    if (i === 0) console.log(`=== winners: ${g.winnerTeam !== null ? g.teams[g.winnerTeam]!.name : g.winnerIds.map((id) => g.players.find((p) => p.id === id)?.name).join(', ')}`);
    return true;
  }
  return false;
}

const toastActed = new Map<number, string>();
const toastLogged = new Map<number, string>();
const toastJudged = new Set<number>();
const ALL_NOUNS = [...NOUNS.basic, ...NOUNS.advanced];
const VERDICTS = ['closer', 'farther', 'farther', 'same'] as const;

/** Bot Aliens judge at random; bot Earthlings shout random nouns. Returns true once the game is over. */
function playFrenchToast(
  i: number,
  lobby: LobbyState<unknown, ToastView>,
  send: (msg: object) => void,
  host: ((code: string) => void) | undefined,
  count: number,
): boolean {
  if (host && lobby.status === 'waiting') {
    host(lobby.code);
    if (lobby.players.length >= count && !lobby.startError) send({ type: 'startGame' });
  }
  const g = lobby.game;
  if (!g) return false;
  const act = (action: object, delay = 300 + Math.random() * 900) =>
    setTimeout(() => send({ type: 'gameAction', action }), delay);
  const key = `${g.wordIndex}-${g.phase}-${g.round}`;
  if (i === 0 && toastLogged.get(i) !== key) {
    toastLogged.set(i, key);
    const hints = g.track.map((h) => h?.text ?? '·').join(' | ');
    console.log(`--- word ${g.wordIndex} ${g.phase} r${g.round} closest="${g.closest.text}" [${hints}]`);
    if (g.result) console.log(`    ${g.result.word}: ${g.result.note}`);
  }
  if (g.phase === 'gameOver') {
    if (i === 0 && toastActed.get(i) !== key) {
      toastActed.set(i, key);
      console.log(`=== ${g.rank ?? (g.winnerTeam !== null ? `${g.teams[g.winnerTeam]!.name} wins` : 'Draw')} · ${g.history.map((h) => `${h.word}${h.solved ? '✓' : '✗'}`).join(' ')}`);
    }
    return true;
  }
  const alien = g.alienId === g.meId;
  if (alien && g.phase === 'hint' && g.hand && toastActed.get(i) !== key) {
    toastActed.set(i, key);
    const free = g.track.map((h, s) => (h ? -1 : s)).filter((s) => s >= 0);
    act({ type: 'placeHint', card: Math.floor(Math.random() * g.hand.length), slot: pick(free) });
    act({ type: 'begin' }, 1600);
  }
  if (alien && g.phase === 'guess') {
    for (const e of g.feed) {
      if (e.kind !== 'guess' || e.verdict !== null || toastJudged.has(e.id)) continue;
      toastJudged.add(e.id);
      act({ type: 'judge', guessId: e.id, verdict: pick([...VERDICTS]) }, 600 + Math.random() * 1400);
      if (Math.random() < 0.2) act({ type: 'emote', emote: pick(['close', 'cold', 'hmm', 'warm']) });
    }
  }
  if (g.canGuess && g.myPending === 0 && toastActed.get(i) !== `${key}-${g.feed.length}`) {
    toastActed.set(i, `${key}-${g.feed.length}`);
    act({ type: 'guess', text: pick(ALL_NOUNS) }, 1200 + Math.random() * 2500);
  }
  if (g.phase === 'reveal' && toastActed.get(i) !== key) {
    toastActed.set(i, key);
    act({ type: 'ready' }, 1500);
  }
  return false;
}

const doodleActed = new Map<number, string>();

/** Bots draw random squiggles and guess random words. Returns true once the game is over. */
function playDoodle(
  i: number,
  lobby: LobbyState<unknown, DoodleView>,
  send: (msg: object) => void,
  host: ((code: string) => void) | undefined,
  count: number,
): boolean {
  if (host && lobby.status === 'waiting') {
    host(lobby.code);
    if (lobby.players.length >= count && !lobby.startError) send({ type: 'startGame' });
  }
  const g = lobby.game;
  if (!g) return false;
  const key = `${g.phase}${g.round}${g.drawerId}`;
  if (doodleActed.get(i) === key) return g.phase === 'gameOver';
  doodleActed.set(i, key);
  const act = (action: object, delay: number) => setTimeout(() => send({ type: 'gameAction', action }), delay);
  // Later actions are skipped once the turn has moved on.
  const stillOn = () => doodleActed.get(i) === key;
  const isDrawer = g.drawerId === g.meId;

  if (i === 0) console.log(`--- ${g.phase} r${g.round} drawer=${g.players.find((p) => p.id === g.drawerId)?.name} ${g.hint}`);
  if (g.phase === 'choose' && isDrawer) act({ type: 'choose', index: 0 }, 800 + Math.random() * 1500);
  if (g.phase === 'draw' && isDrawer) {
    for (let s = 1; s <= 12; s++) {
      setTimeout(() => {
        if (!stillOn()) return;
        let x = Math.random() * CANVAS_W;
        let y = Math.random() * CANVAS_H;
        const p: number[] = [];
        for (let k = 0; k < 20; k++) {
          x = Math.min(CANVAS_W, Math.max(0, x + (Math.random() - 0.5) * 80));
          y = Math.min(CANVAS_H, Math.max(0, y + (Math.random() - 0.5) * 80));
          p.push(Math.round(x), Math.round(y));
        }
        send({ type: 'gameAction', action: { type: 'draw', op: { k: 'line', s, c: 13 + (s % 13), w: 4 + (s % 4) * 6, p } } });
      }, s * 700);
    }
  }
  if (g.phase === 'draw' && !isDrawer) {
    for (let k = 1; k <= 6; k++) {
      setTimeout(() => {
        if (stillOn()) send({ type: 'gameAction', action: { type: 'chat', text: pick(WORDS)! } });
      }, k * 2500 + Math.random() * 2000);
    }
  }
  if (g.phase === 'gameOver') {
    if (i === 0) console.log(`=== winners: ${g.winnerIds.map((id) => g.players.find((p) => p.id === id)?.name).join(', ')}`);
    return true;
  }
  return false;
}
