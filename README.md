# Bluff or Truth

A local party game for one room. Claude writes three short facts about a topic. Two are true, one is a bluff. Players vote on their phones for the bluff.

The laptop on the projector shows the topic grid, the statements, the reveal and the scores. Phones join over the same Wi-Fi. No accounts, no install on phones.

## Run it

```bash
cd "AI Projects/bluff-or-truth"
npm install
cp .env.example .env     # then put your key in .env (see below)
npm start
```

1. Open `http://localhost:3000/` on the laptop and put it on the projector.
2. Each player scans the QR code and joins from their phone. Phones and laptop must be on the same Wi-Fi.
3. With 3 to 8 phones connected, press **Start game**.

Without an API key, the game runs on the built-in deck of 100 topics in `data/deck.json`, and the server says so in the terminal. No key or subscription is needed for that.

## How a game flows

1. **Lobby.** The host opens the home page and shows the QR code. Phones join at `/play` and get a default name, which players can change. A game needs 3 to 8 phones connected to start. Once it starts, new phones are turned away, but a phone that drops out can rejoin with the same device.
2. **Topic vote.** The host screen shows six topics, and each phone votes for one. The vote locks when every connected phone has voted, or when the host presses **Lock topic vote**. Ties are broken at random.
3. **Statements.** The winning topic is turned into three statements, two true and one bluff. With an API key, Claude writes them. Without one, the server picks an unused question for that topic from `data/deck.json`. If statements cannot be made, the round is skipped and the host sees a notice.
4. **Bluff vote.** Phones show the three statements. Players tap the one they think is the bluff. They can change their answer until the reveal. The vote reveals itself when every connected phone has voted, or when the host presses **Reveal the bluff**.
5. **Reveal.** The bluff is marked, with its explanation and each player's answer. Every correct vote scores one point. After 5 seconds the game moves on by itself; the host can press the button to move on sooner. Set `REVEAL_SECONDS` to change the delay.
6. **End.** The game ends when a player reaches the points to win: 3, 5 (default), 7 or 10, picked on the host screen in the lobby. If more than one gets there in the same round, the one with the better share of right answers wins, and equals are joint winners. The host can then press **Back to lobby**. Scores reset, and phones that dropped out are removed.

The end screen shows the winner, the number of rounds played and a leaderboard. Each player's score is shown with how many of their answers were right, and ties share a rank. Phones show the player's own finish.

Sound effects play on the host screen and on phones. Each screen has a **Sound** button to mute them. The sounds are made in the browser, so there are no audio files.

The host can **Skip this round** at any time before the reveal. A skipped round scores nothing. **End game** returns to the lobby at any time.

## Adding your API key

1. Create a key at https://platform.claude.com/settings/keys.
2. Copy the example file: `cp .env.example .env`
3. Open `.env` and replace `your-api-key-here` with your key:

   ```
   ANTHROPIC_API_KEY=sk-ant-...
   ```

4. Restart the server (`npm start`). The terminal no longer prints the built-in-facts message when the key loads.

Notes:
- `.env` is git-ignored, so the key is never committed. Do not paste the key into code, the README or chat.
- A key already exported in your shell (`export ANTHROPIC_API_KEY=...`) takes precedence over `.env`.
- Requires Node 20.12 or later, which reads `.env` natively.
- If the key is wrong or the API is unreachable, the round falls back to the built-in facts and the server logs a warning.
- Rotate the key at the same page if it is ever exposed.

## How a round works

1. **Topic grid.** Claude suggests six topics. Players vote on their phones. When everyone has voted, the vote locks by itself (or the host can press **Lock topic vote**). Ties are broken at random.
2. **Statements.** Claude writes three statements about the winning topic. The projector shows them as A, B and C.
3. **Vote.** Players tap the statement they think is the bluff. They can change their vote until the host reveals.
4. **Reveal.** The bluff is shown with a short explanation. Each player's answer is marked right or wrong.
5. **Scoring.** One point for each correct vote. The first player to reach the chosen points (default 5) wins.

The host can **Skip this round** before the reveal. A skipped round scores nothing. The host can also **End game** at any time to return to the lobby.

## Models and cost

Claude is called with `claude-haiku-5-5`. Each round makes two calls, one for topics and one for statements, so the cost is small. The API key stays on the server and is never sent to a phone or the host page.

## Tests

```bash
npm test
```

The tests cover the game rules, the AI reply checks and a full round played over WebSockets.

## Project layout

- `server.js`: HTTP and WebSocket server. Owns the AI calls and the round flow.
- `lib/game.js`: pure game logic (no I/O, no timers).
- `lib/ai.js`: Claude calls, reply checks, and the built-in fallback.
- `data/deck.json`: 100 built-in topics with three questions each (300 in total). A question is two truths, one bluff and an explanation. Used without an API key or when a call fails.
- `public/host.html`, `host.js`: projector screen.
- `public/play.html`, `play.js`: phone screen.
- `public/style.css`: shared styles.

## Known limits

- Claude can get a "true" fact wrong. The reveal shows an explanation, and the host can skip a round that looks wrong.
- The host screen has no login. Anyone on the same Wi-Fi who connects as the host can control the game.
- Games live in memory. Restarting the server ends the game.
- Players submitting their own topics is planned for a second version.
