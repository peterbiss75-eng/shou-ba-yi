# Shou Ba Yi — online family card game

A small multiplayer web version of the family climbing game Shou Ba Yi (rules: `../rules.doc`, 8-27-16).
3–6 players, each in their own browser (phone or laptop). No install, no accounts.

## Run it
```bash
npm install
npm start            # http://localhost:8080  (PORT env var to change)
```
Share it over the internet for a quick test from any machine with a normal network:
```bash
cloudflared tunnel --url http://localhost:8080   # prints a https://….trycloudflare.com link
```

## Play
1. One person (the host) opens the site, types a name, taps **Create a room**.
2. Send the family the 4-letter code or the invite link (`/r/CODE`). They type their name and tap **Join**.
3. The host can add bots (for practice or to fill a seat) and set table rules, then taps **Start game**.
4. Tap cards to select, then **Play** or **Pass** (boo yong). For three of a kind, triple runs and leading four of a kind
   the game then asks you to tap your burn card(s). **Scores** shows the running table; after each hand anyone can deal the next.
5. Refreshing, losing signal or closing the tab is fine: reopen the link and you get your seat back (same browser),
   or join again with the same name from a different device while your old seat is offline.
   The host can put an offline player on **autopilot** (a bot plays for them until they return).

## Code
- `public/engine.js` — rules engine (deck building, combination classification, play validation, burns, lead
  restrictions, scoring, legal-move generator). Shared by server and browser; the server is authoritative.
- `game.js` — per-room game state machine (turns, passing, tricks, lead passing, declaring, hands, totals).
- `server.js` — static file server + WebSocket protocol, rooms, rejoin tokens, bots, persistence to `data/rooms.json`.
- `bot.js` — simple scripted bot.
- `public/app.js`, `public/style.css` — mobile-first UI.

Hidden information: each client only ever receives its own hand; all hands are revealed at the end of a hand.

## Tests
```bash
npm test                     # rules-engine + game-flow unit tests
npm run simulate             # 10-hand 4-bot game + 300-game stress run (3–6 players, all settings)
npm run ws-sim -- ws://localhost:8080 4   # 4 scripted WebSocket clients play 4 hands against a live server
```

## Host settings (table rules)
| Setting | Default |
|---|---|
| Who leads the first trick | Left of dealer (option: 5♥ holder) |
| First lead must include the 5♥ | off |
| Decks for 6 players | 1¾: one extra suit per player above 3 (option: 2) |
| No score (casual play) | off |
| Auto-declare Shou Ba Yi at one card | on (off = you must tap the button before playing your last card) |
| Runs containing a low 2 can be led | on |
| 2s and jokers can be burned | on |
| Beating a bomb with a higher quad may burn 2 | off |

## Deploying permanently (free)
`render.yaml` is included for Render's free web-service tier (supports WebSockets): push this folder to a GitHub repo,
then in Render choose **New → Blueprint** (or Web Service) and point it at the repo. Free instances sleep after ~15 min idle
(first visit then takes ~1 min to wake) and lose in-progress rooms on restart.
