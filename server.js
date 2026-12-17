'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Game } = require('./game');
const Bot = require('./bot');

const PORT = process.env.PORT || 8080;
const DATA = process.env.DATA_FILE || path.join(__dirname, 'data', 'rooms.json');
const PUB = path.join(__dirname, 'public');
const rooms = new Map(); // code -> {code, game, hostToken, sockets:Set, created}

// ---- persistence (survive restarts) ----
function save() {
  clearTimeout(save.t);
  save.t = setTimeout(() => {
    const out = {};
    for (const [code, r] of rooms) out[code] = { code, hostToken: r.hostToken, created: r.created, game: r.game.toJSON() };
    fs.mkdirSync(path.dirname(DATA), { recursive: true });
    fs.writeFileSync(DATA + '.tmp', JSON.stringify(out));
    fs.renameSync(DATA + '.tmp', DATA);
  }, 300);
}
try {
  const o = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  for (const code in o) {
    const g = Game.fromJSON(o[code].game);
    g.players.forEach(p => { p.connected = false; });
    rooms.set(code, { code, hostToken: o[code].hostToken, created: o[code].created, game: g, sockets: new Set() });
  }
  console.log(`restored ${rooms.size} room(s)`);
} catch (e) { /* first run */ }

// Drop rooms idle > 3 days
setInterval(() => {
  const cutoff = Date.now() - 3 * 864e5;
  for (const [code, r] of rooms) if ((r.game.log.at(-1)?.t || r.created) < cutoff && !r.sockets.size) rooms.delete(code);
}, 36e5);

// ---- http ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  let p = url.pathname === '/' || url.pathname.startsWith('/r/') ? '/index.html' : url.pathname;
  const file = path.join(PUB, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(buf);
  });
});

// ---- websocket ----
const wss = new WebSocketServer({ server });
const code4 = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let c; do { c = Array.from({ length: 4 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c)); return c; };
const token = () => crypto.randomBytes(12).toString('hex');
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
const cleanName = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 16);

function broadcast(room) {
  const g = room.game;
  for (const ws of room.sockets) {
    const seat = g.players.findIndex(p => p.token === ws.token);
    send(ws, { t: 'state', code: room.code, isHost: ws.token === room.hostToken, state: g.viewFor(seat) });
  }
  save();
  scheduleBots(room);
}

const AUTO_PASS_DELAY = process.env.AUTO_PASS_DELAY ? +process.env.AUTO_PASS_DELAY : 1200;
// Schedule one delayed auto-pass if the current player can't possibly follow. Re-checked when it fires.
function scheduleAutoPass(room) {
  const g = room.game;
  clearTimeout(room.autoTimer);
  room.autoTimer = null;
  if (!g.autoPassCandidate || !g.autoPassCandidate()) return;
  const seat = g.turn, handNo = g.handNo, trick = g.trick;
  room.autoTimer = setTimeout(() => {
    room.autoTimer = null;
    if (g.turn !== seat || g.handNo !== handNo || g.trick !== trick) return; // state moved on
    if (g.doAutoPass()) { scheduleAutoPass(room); broadcast(room); }
  }, AUTO_PASS_DELAY);
}

function scheduleBots(room) {
  const g = room.game;
  clearTimeout(room.botTimer);
  if (g.phase !== 'playing') return;
  if (g.redoPending()) return; // paused while a redo vote is pending
  const p = g.players[g.turn];
  if (!p || !(p.isBot || p.autopilot)) return;
  room.botTimer = setTimeout(() => {
    try {
      const seat = g.turn; const m = Bot.chooseMove(g, seat);
      if (m) { const r = Bot.applyMove(g, seat, m); if (!r.ok) console.error('bot move rejected', r.error); }
      scheduleAutoPass(room);
    } catch (e) { console.error(e); }
    broadcast(room);
  }, process.env.BOT_DELAY ? +process.env.BOT_DELAY : 1100);
}

function attach(ws, room, tok) {
  if (ws.room && ws.room !== room) ws.room.sockets.delete(ws);
  ws.room = room; ws.token = tok; room.sockets.add(ws);
  const p = room.game.players.find(x => x.token === tok);
  if (p) { p.connected = true; if (p.autopilot) { p.autopilot = false; room.game.addLog(`${p.name} is back; autopilot off.`); } }
}

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const err = e => send(ws, { t: 'error', error: e });
    if (m.t === 'create') {
      const name = cleanName(m.name); if (!name) return err('Enter your name.');
      const code = code4(); const tok = token();
      const g = new Game(); g.players.push({ name, token: tok, connected: true });
      const room = { code, game: g, hostToken: tok, sockets: new Set(), created: Date.now() };
      rooms.set(code, room); g.addLog(`${name} created room ${code}.`);
      attach(ws, room, tok); send(ws, { t: 'joined', code, token: tok });
      return broadcast(room);
    }
    if (m.t === 'join') {
      const code = String(m.code || '').toUpperCase().trim(); const room = rooms.get(code);
      if (!room) return err(`No room called ${code}.`);
      const g = room.game;
      let p = m.token && g.players.find(x => x.token === m.token);
      const name = cleanName(m.name);
      if (!p && name) { // reclaim a seat by name (e.g. switched devices) if that seat is offline
        const q = g.players.find(x => !x.isBot && x.name.toLowerCase() === name.toLowerCase());
        if (q && (q.connected === false || ![...room.sockets].some(s => s.token === q.token))) p = q;
        else if (q) return err(`${q.name} is already connected in this room. Pick another name.`);
      }
      if (!p) {
        if (!m.name) { attach(ws, room, null); return broadcast(room); } // spectator / link preview
        if (g.phase !== 'lobby') return err('That game has already started. Ask the host to start a new game, or rejoin with the name you used.');
        if (g.players.length >= 6) return err('Room is full (6 players).');
        p = { name, token: token(), connected: true }; g.players.push(p); g.addLog(`${name} joined.`);
      }
      attach(ws, room, p.token); send(ws, { t: 'joined', code, token: p.token });
      return broadcast(room);
    }
    const room = ws.room; if (!room) return err('Join a room first.');
    const g = room.game; const seat = g.players.findIndex(p => p.token === ws.token);
    const isHost = ws.token === room.hostToken;
    let r = { ok: true };
    switch (m.t) {
      case 'settings':
        if (!isHost) return err('Only the host can change settings.');
        if (g.phase === 'playing') return err('Settings can be changed between hands.');
        for (const k of Object.keys(g.settings)) if (m.settings && k in m.settings) g.settings[k] = m.settings[k];
        g.settings.sixPlayerDecks = g.settings.sixPlayerDecks == 2 ? 2 : 1.75;
        g.settings.noScore = !!g.settings.noScore;
        break;
      case 'addBot':
        if (!isHost || g.phase !== 'lobby') return err('Only the host can add bots in the lobby.');
        if (g.players.length >= 6) return err('Room is full.');
        { const names = ['Bot Bao', 'Bot Mei', 'Bot Lin', 'Bot Jun', 'Bot Wei']; const nm = names.find(x => !g.players.some(p => p.name === x)) || 'Bot';
          g.players.push({ name: nm, token: 'bot-' + token(), isBot: true }); }
        break;
      case 'remove':
        if (!isHost || g.phase !== 'lobby') return err('Only the host can remove players in the lobby.');
        if (g.players[m.seat] && g.players[m.seat].token !== room.hostToken) { g.addLog(`${g.players[m.seat].name} was removed.`); g.players.splice(m.seat, 1); }
        break;
      case 'autopilot':
        if (!isHost) return err('Only the host can do that.');
        if (g.players[m.seat] && !g.players[m.seat].isBot) { const p = g.players[m.seat]; p.autopilot = !p.autopilot; g.addLog(`${p.name}: autopilot ${p.autopilot ? 'on' : 'off'}.`); }
        break;
      case 'start':
        if (!isHost) return err('Only the host can start.');
        if (g.players.length < 3) return err('Need at least 3 players.');
        try { g.startGame(); } catch (e) { return err(e.message); }
        break;
      case 'next':
        if (g.redoPending()) return err('Waiting on redo vote.');
        if (g.phase !== 'handOver') return err('The hand is not over.');
        if (seat < 0) return err('Spectators cannot deal.');
        g.startHand(); break;
      case 'newGame':
        if (!isHost) return err('Only the host can reset.');
        g.phase = 'lobby'; g.scores = new Array(g.players.length).fill(0); g.history = []; g.handNo = 0; g.addLog('New game: scores reset.');
        break;
      case 'play': r = g.play(seat, m.play || [], m.burns || []); break;
      case 'pass': r = g.pass(seat); break;
      case 'declare': r = g.declare(seat); break;
      case 'redoRequest': r = g.requestRedo(seat); break;
      case 'redoVote': r = g.voteRedo(seat, m.approve === true); break;
      default: return err('Unknown action.');
    }
    if (!r.ok) return err(r.error);
    scheduleAutoPass(room);
    broadcast(room);
  });
  ws.on('close', () => {
    const room = ws.room; if (!room) return;
    room.sockets.delete(ws);
    const p = room.game.players.find(x => x.token === ws.token);
    if (p && ![...room.sockets].some(s => s.token === p.token)) { p.connected = false; room.game.autoApproveOffline(); broadcast(room); }
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) ws.terminate(); else { ws.isAlive = false; ws.ping(); } } }, 25000);

server.listen(PORT, () => console.log(`Shou Ba Yi on http://localhost:${PORT}`));
