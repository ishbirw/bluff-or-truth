# Bluff or Truth (local party game with Claude)

Each round, Claude writes three short facts about a topic. Two are true, one is a bluff. Players vote on their phones for the bluff. The projector laptop is the host screen. Everything runs in one Node process on the laptop. There are no accounts, no database and no build step.

## Run and test

```bash
npm install
npm start          # http://localhost:3000/ (PORT overrides)
npm test           # unit tests, AI reply checks, and an end-to-end WebSocket round
```

Node 20 or later. Dependencies: `ws`, `qrcode`, `@anthropic-ai/sdk`.

## Layout

- `server.js`: HTTP + WebSocket server. Owns the AI calls and advances the round when they finish. Routes messages by role and sends each viewer its own state.
- `lib/game.js`: pure game logic. No I/O, no timers. Owns phases, voting, scoring, end conditions and per-viewer state (`viewFor`).
- `lib/ai.js`: Claude calls (model `claude-haiku-5-5`). Replies are checked before use. Falls back to the built-in deck on failure.
- `data/deck.json`: 100 built-in topics with three questions each (300 in total). A question is two truths, one bluff and an explanation. Used when there is no API key or a call fails.
- `public/host.html` + `host.js`: projector screen.
- `public/play.html` + `play.js`: phone screen.
- `public/style.css`: shared styles.

## Round flow

`lobby` → `topics` (vote on a grid) → `generating` (Claude writes statements) → `vote` (guess the bluff) → `reveal` (score) → `topics` … → `ended`.

Phases advance automatically when every connected phone has voted. The host can lock a vote, skip a round, or go to the next round. The reveal screen advances on a server timer (`REVEAL_SECONDS`, default 12). Vote counts per statement are not shown. The host picks the points to win in the lobby (default 5).

## Rules for changing this code

- **The bluff and explanation must never leak before reveal.** `viewFor` only includes `fakeIndex` and `explanation` once `phase === 'reveal'`. Any new field needs the same check.
- **Tokens never leave the server.** Player views must not contain other players' tokens. There is a test for this.
- **Keep `lib/game.js` free of I/O and timers.** The server does the AI calls and calls game methods when they finish. Results for an old round id are ignored, so check the round id before using a late result.
- **The API key stays on the server.** Never send it to a phone or the host page, and never put it in client code.
- **Add a test for every game-rule change** in `test/game.test.js`.
- **Public scripts are plain browser scripts with no bundler.** Load `host.js` / `play.js` after the HTML elements they use.
- **Use `textContent`, not `innerHTML`,** for anything a player or Claude wrote.
- **Keep screen-reader support:** live regions on status text, and labels on buttons.
- **Respect `prefers-reduced-motion`** for any new animation.
- **Only rebuild an animated list when its content changes.** State arrives often, and new nodes replay their entry animation.
- **Size host styles in `rem`** so they scale on a TV, and keep every host screen within 1280×720 with 8 players.

## Known gaps

- Claude can write a "true" fact that is wrong. The reveal shows an explanation, and the host can skip a round.
- The host screen has no authentication. Anyone on the same network who connects as the host can control the game.
- Player-submitted topics are planned for a second version. Keep the topic source in `lib/ai.js` so that can be added without rewriting the round flow.
- Layouts were checked in a desktop browser at 1280×720, 1920×1080 and an emulated phone with 8 players, not on a real TV or phone.
