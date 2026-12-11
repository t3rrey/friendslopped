# FRIENDSLOPPED

A monorepo of N64-flavoured party games. You join with a name, pick a game cartridge, then host or join a lobby.

```
pnpm install
pnpm dev          # web on http://localhost:5173, server on :3001
pnpm bots         # bots host their own lobby and play a full game
pnpm bots ABCD 5  # 5 bots join lobby ABCD (any game) so you can test alone
GAME=tunedin MODE=teams pnpm bots   # bots play a full game of another game/mode
GAME=frenchtoast pnpm bots          # French Toast bots (they judge and guess at random)
GAME=doodle pnpm bots               # bots scribble and guess in Doodle Channel
pnpm test         # rules engine tests
pnpm build && pnpm start   # production: one server on :3001 serves the client too
```

Lobbies live in memory by default. Set `REDIS_URL` and any number of servers can share them (`pnpm test` runs the hub tests against Redis too when `TEST_REDIS_URL` is set). That is how it runs on Vercel, where many function instances serve one lobby at once.

Each browser tab is its own player (the session lives in `sessionStorage`), so you can test with several tabs. Refreshing the page puts you back in your lobby.

## Layout

| Path | What |
| --- | --- |
| `packages/shared` | Lobby protocol shared by every game (messages, lobby state) |
| `packages/mafia` | Mafia rules engine: pure, deterministic and unit-tested |
| `packages/tunedin` | Tuned In (a Wavelength-style game) rules engine and spectrum deck |
| `packages/doodle` | Doodle Channel (a skribbl.io-style game) rules engine and word list |
| `packages/frenchtoast` | French Toast rules engine, noun decks and hint deck |
| `apps/server` | WebSocket server: sessions, lobbies, host controls, game registry (`src/games`). The `Hub` keeps no state of its own; lobbies live in a `Store` (memory or Redis) and servers talk over a `Bus` |
| `apps/web` | React client with a low-poly Three.js village rendered at low resolution |

### Deploying to Vercel
`vercel.json` serves the built client statically and runs the hub as one WebSocket function (`api/ws.js`, bundled from `apps/server/src/vercel.ts` at install time). It needs a Redis in `REDIS_URL` (or `KV_URL`, which the Upstash integration sets).

### Adding a game
1. Write the rules as a package (see `packages/mafia`).
2. Register a `GameDefinition` in `apps/server/src/games/index.ts`.
3. Register the client UI (`Settings`, `Rules`, `Game`, optionally a `Lobby` and `theme`) in `apps/web/src/games.tsx`.

High-frequency actions (like brush strokes) can skip the full lobby broadcast: implement `stream` on the `GameInstance`. The hub saves the lobby quietly and relays the returned event to everyone else over the `Bus` as a `gameEvent`. Events can overtake lobby snapshots between instances, so include a revision clients can compare (see `canvasRev` in `packages/doodle`).

Your engine needs `snapshot()` and a static `restore()` (see `packages/mafia`) so a match can be saved to the store between messages. It also needs `outcome()`, which reports who finished where at game over so the game counts on the leaderboard.

Lobbies, hosting, invite codes, reconnects and the lobby browser then work for the new game as well.

## Leaderboard
Every finished game is recorded. Open it with **🏆 Leaderboard** on the Select Game screen, or **See standings** on the card that pops up at game over. Players are tracked by name (case and spacing don't matter), so use the same name each time.

- **Each game** has its own Elo-style rating, starting at 1000. You're compared with every opponent: everyone in a free-for-all, or the other team in team games. Beating someone scores 1, a tie 0.5 and a loss 0. Your rating moves by up to 32 points, based on how that compares with what your ratings predicted. Upsets earn more, and a game is worth the same however many people play.
- You're **ranked** in a game after 3 games of it. Until then you're listed as unranked.
- **Overall champion:** your place on each game's board earns championship points (1st 10, 2nd 6, 3rd 4, 4th 3, 5th 2, 6th 1). Most points wins. Ties go to whoever is #1 in more games (👑), then to more wins.
- **Leaving early** is a forfeit: you place last and lose rating.
- **Co-op French Toast** counts toward games played, wins (Perfectly Toasted or better) and best crew score. It never moves ratings, since nobody has an opponent.
- The board also tracks wins, win rate, best score, win streaks and the last 100 matches. Player records never expire in Redis (`fs:lb:*` keys). With the in-memory store they reset when the server restarts.

## Mafia rules (the same every game)
The host sets the number of **killers**, **detectives** and **healers**. Everyone else is a villager. Modes only change phase length (Classic, Speed, Marathon).

- **Night:** Killers choose a victim. The most votes wins, and a tie goes to the earliest-seated killer's pick. Each healer protects one player, and can't protect the same player two nights in a row. Each detective privately learns whether one player is a killer.
- **Dawn:** The victim is revealed with their role, unless a healer protected them.
- **Day:** Players discuss. Voting opens when the timer ends, when everyone alive is ready, or when the host skips ahead.
- **Vote:** Voting is public. A player is eliminated only with strictly more votes than every other player *and* than skip.
- **Win:** The town wins when no killers remain. The killers win once they equal or outnumber the town.
- Dead players become ghosts. They see every role and get their own chat. A player who leaves mid-game dies with their role revealed.

## Tuned In rules
Each round shows a card with two opposites, like *Cold ↔ Hot*. A target is hidden somewhere on the dial between them. Only the **psychic** can see it. They give one clue, like "Lukewarm tea", and can swap the card once per round.

- **Party** (3+ players): everyone else drags their own needle in secret. A bullseye scores 4, close scores 3 and nearby scores 2. The psychic earns the rounded average, so good clues pay off. Everyone is psychic once (or up to 3 times). The highest score wins.
- **Teams** (4+ players): teams are dealt randomly. The psychic's team shares one needle, and anyone on the team can move it. The other team then calls whether the target is left or right of the needle, and a correct call steals 1 point (no steal after a bullseye). Teams take turns. The first team to reach the target score (default 10) at the end of a round wins, and ties play on.

## French Toast rules
Based on *French Toast* by Peter C. Hayward (Allplay). One player is the **Alien** and sees a secret noun. Aliens can only talk by comparing things to the first thing they saw on Earth: French Toast.

- **Hints:** Each round the Alien draws 6 hint cards (like *Fragile* or *Smelly*), keeps 1 and places it on a six-space track from **IS NOT** to **IS**. Between rounds they may move earlier hints. There's one hint per space, so the track is full by round 6.
- **Guessing:** The Alien shouts "French Toast!" to start the timer, and everyone else types guesses. For each guess the Alien repeats it (it's closer than the closest guess so far), repeats the closest guess (it isn't), or says "Same!". "French Toast" starts as the closest. The Alien can also react with emotes, tap a hint, or correct the closest guess to any earlier one. Each player can have 2 guesses waiting at once.
- **Winning:** Typing the exact noun wins the word on the spot (case, articles and plurals don't matter). The Alien can also accept a near-miss with "That's the word!".
- **Co-op** (2+ players): the crew wins or loses together. A word cracked in round 1 earns 6 toast points, down to 1 in round 6. The Alien role rotates each word.
- **Teams** (4+ players): each team has an Alien, and both see the same word. Teams alternate rounds, and only the active team guesses. If the word survives round 6, the other team gets one guess to steal it. A miss means nobody scores.

## Doodle Channel rules
A skribbl.io-style drawing game with a Wii Menu look (Mii avatars, channel-tile lobby, Wii bar with a clock).

- Each round, everyone takes one turn drawing. The drawer picks one of a few words (host sets 1–5) and draws it with a pen, bucket fill, eraser, undo and clear.
- Everyone else types guesses in the chat. Correct guesses are hidden, and a guess one letter off gets a private "close!" hint. Players who already guessed can chat with the drawer privately.
- Guessers score 50–500 depending on how fast they guess. The drawer scores the average of what the guessers earned. Letters are revealed as hints while the clock runs.
- Choose from over 900 built-in drawing prompts, including animals, food, places, objects and activities.
- Like or dislike another player's drawing during the turn or reveal. A thumbs-up or thumbs-down pops up beside the voter for three seconds, with a short cheer or boo (unless muted). No counts are shown. Click your selected rating again to remove it, or choose the other one to switch. Ratings reset for each drawing and do not affect scores.
- **Classic**: the turn ends when everyone has guessed or time runs out. **Blitz**: the first correct guess drops the clock to 15 seconds.
- **Chaos mode** (On/Off in game settings): half the players get a randomly selected challenge each round, with selection spread fairly across players. Odd-sized groups alternate rounding up and down (e.g. 3 then 2 players in a five-player game). Challenges: **One Colour** (black ink), **Giant Brush**, **Tiny Brush** (both disable bucket fill), **Memory Test** (word disappears after five seconds), **No Erasing** (no eraser, undo, clear or white ink), **Speed Draw** (half the time), **Upside Down** (the drawer's board is rotated 180°), **Rainbow Brush** (each stroke takes the next rainbow colour), **Blindfold** (finished strokes vanish from the drawer's screen), **Too Much Coffee** (shaky hand) and **Ten Strokes** (ten strokes per drawing; undo gives none back). Colour, brush, erasing and stroke limits are enforced on the server; Upside Down, Blindfold and Too Much Coffee only change the drawer's own board. Chaos is off by default.
- The host can set rounds, draw time, word choices, hints, and add custom words (optionally custom words only). Highest score after the last round wins.
