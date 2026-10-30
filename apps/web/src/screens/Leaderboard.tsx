import { Fragment, useEffect, useState } from 'react';
import { playerKey, type GameBoard, type GameInfo, type LeaderboardData, type MatchRecord } from '@friendslopped/shared';
import { closeLeaderboard, openLeaderboard, useNet } from '../net.ts';
import { CLIENT_GAMES } from '../games.tsx';
import { Button } from '../ui.tsx';

const POINTS = '1st 10 · 2nd 6 · 3rd 4 · 4th 3 · 5th 2 · 6th 1';

function ordinal(n: number) {
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');

function ago(at: number) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Overall championship, a board per game, and recent match history. Opens over any screen. */
export function Leaderboard() {
  const board = useNet((s) => s.board);
  const games = useNet((s) => s.games);
  const me = useNet((s) => s.me);
  const [tab, setTab] = useState('overall');
  const myKey = me ? playerKey(me.name) : '';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeLeaderboard();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const tabs = [{ id: 'overall', label: 'Overall' }, ...games.map((g) => ({ id: g.id, label: g.name })), { id: 'history', label: 'History' }];
  const gameBoard = board?.games.find((g) => g.gameId === tab);
  const info = games.find((g) => g.id === tab);

  return (
    <div className="lb-overlay" onClick={(e) => e.target === e.currentTarget && closeLeaderboard()}>
      <section className="panel lb" role="dialog" aria-modal aria-label="Leaderboard">
        <h2 className="panel-title">🏆 Leaderboard</h2>
        <Button tone="z" size="sm" sound="back" className="lb-close" aria-label="Close leaderboard" onClick={closeLeaderboard}>
          ✕
        </Button>
        <div className="tabs lb-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="lb-body">
          {!board ? (
            <p className="empty">Loading…</p>
          ) : tab === 'overall' ? (
            <Overall board={board} games={games} myKey={myKey} />
          ) : tab === 'history' ? (
            <History matches={board.recent} games={games} myKey={myKey} />
          ) : gameBoard && info ? (
            <GameTable board={gameBoard} info={info} minGames={board.minGames} myKey={myKey} />
          ) : null}
        </div>
      </section>
    </div>
  );
}

function Overall({ board, games, myKey }: { board: LeaderboardData; games: GameInfo[]; myKey: string }) {
  const champ = board.overall[0];
  if (!board.overall.length) return <p className="empty">No games played yet. Finish a game of anything to get on the board.</p>;
  return (
    <>
      {champ && champ.points > 0 ? (
        <p className="lb-champ">
          <span aria-hidden>👑</span> <b>{champ.name}</b> is the Friendslopped Champion with {champ.points} points
        </p>
      ) : (
        <p className="lb-champ">Nobody's ranked yet. Play {board.minGames} games of something to get ranked in it.</p>
      )}
      <table className="lb-table">
        <thead>
          <tr>
            <th>#</th>
            <th className="lb-name lb-player">Player</th>
            <th title="Championship points">Pts</th>
            <th title="Games ranked #1 in">👑</th>
            <th>Wins</th>
            <th>Played</th>
            <th className="lb-name lb-games">Rank per game</th>
          </tr>
        </thead>
        <tbody>
          {board.overall.map((o) => (
            <tr key={o.key} className={o.key === myKey ? 'lb-me' : ''}>
              <td className={`lb-rank lb-rank-${o.rank}`}>{o.points > 0 ? o.rank : '–'}</td>
              <td className="lb-name lb-player">{o.name}</td>
              <td className="lb-big">{o.points}</td>
              <td>{o.crowns || ''}</td>
              <td>{o.wins}</td>
              <td>{o.games}</td>
              <td className="lb-name lb-games">
                <span className="lb-chips">
                  {games.map((g) =>
                    o.ranks[g.id] ? (
                      <span key={g.id} className={`lb-chip lb-rank-${o.ranks[g.id]}`} title={`${ordinal(o.ranks[g.id]!)} in ${g.name}`}>
                        {CLIENT_GAMES[g.id]?.icon} {ordinal(o.ranks[g.id]!)}
                      </span>
                    ) : null,
                  )}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small lb-note">
        Each game ranks players by rating once they've played {board.minGames} games. Places earn championship points ({POINTS}). Most points
        is the overall champion; ties go to more 👑, then more wins.
      </p>
    </>
  );
}

function GameTable({ board, info, minGames, myKey }: { board: GameBoard; info: GameInfo; minGames: number; myKey: string }) {
  if (!board.rows.length) return <p className="empty">Nobody has finished a game of {info.name} yet.</p>;
  const scored = board.rows.some((r) => r.bestScore !== null);
  const firstProvisional = board.rows.findIndex((r) => r.rank === null);
  return (
    <>
      <table className="lb-table">
        <thead>
          <tr>
            <th>#</th>
            <th className="lb-name lb-player">Player</th>
            <th>Rating</th>
            <th>Wins</th>
            <th>Played</th>
            <th>Win %</th>
            {scored && <th>Best</th>}
            <th title="Wins in a row (best)">Streak</th>
          </tr>
        </thead>
        <tbody>
          {board.rows.map((r, i) => (
            <Fragment key={r.key}>
              {i === firstProvisional && (
                <tr className="lb-divider">
                  <td colSpan={scored ? 8 : 7}>Unranked: needs {minGames} games</td>
                </tr>
              )}
              <tr className={`${r.key === myKey ? 'lb-me' : ''} ${r.rank === null ? 'lb-provisional' : ''}`}>
                <td className={`lb-rank lb-rank-${r.rank}`}>{r.rank ?? '–'}</td>
                <td className="lb-name lb-player">{r.name}</td>
                <td className="lb-big" title={`Peak ${Math.round(r.peak)}`}>
                  {Math.round(r.rating)}
                </td>
                <td>{r.wins}</td>
                <td>{r.games}</td>
                <td>{Math.round((r.wins / r.games) * 100)}%</td>
                {scored && <td>{r.bestScore ?? ''}</td>}
                <td>
                  {r.streak > 1 ? `🔥${r.streak}` : r.streak} <small>({r.bestStreak})</small>
                </td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="small lb-note">
        Ratings start at 1000. Beating someone rated higher earns more than beating someone rated lower. In team games you're only
        compared with the other team, and leaving early counts as last place.
        {info.id === 'frenchtoast' && ' Co-op games count toward wins and best score, but nobody has an opponent, so ratings stay put.'}
      </p>
    </>
  );
}

function History({ matches, games, myKey }: { matches: MatchRecord[]; games: GameInfo[]; myKey: string }) {
  if (!matches.length) return <p className="empty">No finished games yet.</p>;
  return (
    <ul className="lb-history">
      {matches.map((m) => {
        const info = games.find((g) => g.id === m.gameId);
        const mode = info?.modes.find((x) => x.id === m.modeId);
        return (
          <li key={m.id}>
            <div className="lb-history-head">
              <b>
                {CLIENT_GAMES[m.gameId]?.icon} {info?.name ?? m.gameId}
              </b>
              <small>
                {mode?.name}
                {!m.rated && ' · unrated'} · {ago(m.at)}
              </small>
            </div>
            <MatchPlayers match={m} myKey={myKey} />
          </li>
        );
      })}
    </ul>
  );
}

function MatchPlayers({ match, myKey }: { match: MatchRecord; myKey: string }) {
  return (
    <ol className="lb-result">
      {match.players.map((p) => (
        <li key={p.key} className={`${p.won ? 'lb-won' : ''} ${p.key === myKey ? 'lb-me' : ''}`}>
          <span className="lb-place">{p.left ? 'left' : ordinal(p.place)}</span>
          <span className="lb-who">
            {p.name}
            {p.detail && <small>{p.detail}</small>}
          </span>
          {match.rated && (
            <span className="lb-rating">
              {Math.round(p.rating)} <span className={p.delta > 0 ? 'lb-up' : p.delta < 0 ? 'lb-down' : ''}>{signed(Math.round(p.delta))}</span>
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Pops up at game over with everyone's rating change. */
export function MatchCard() {
  const match = useNet((s) => (s.lobby?.game ? s.lobby.lastMatch : null));
  const me = useNet((s) => s.me);
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!match || dismissed === match.id) return null;
  return (
    <section className="panel match-card" aria-label="Leaderboard result">
      <h2 className="panel-title">🏆 {match.rated ? 'Rated' : 'Unrated'}</h2>
      <Button tone="z" size="sm" sound="back" className="lb-close" aria-label="Dismiss" onClick={() => setDismissed(match.id)}>
        ✕
      </Button>
      <MatchPlayers match={match} myKey={me ? playerKey(me.name) : ''} />
      <Button tone="b" size="sm" sound="select" onClick={openLeaderboard}>
        See standings
      </Button>
    </section>
  );
}
