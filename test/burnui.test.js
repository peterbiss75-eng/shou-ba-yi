'use strict';
// Headless-browser tests for the burn-card picker UI (public/app.js).
// Skipped automatically when Google Chrome / Chromium is not installed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, execSync } = require('child_process');
const { Game } = require('../game');

const ROOT = path.join(__dirname, '..');
function findChrome() {
  for (const c of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { return execSync('command -v ' + c, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch {}
  }
  return null;
}
const CHROME = findChrome();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });

const C = (s, i) => (s === 'RJ' || s === 'BJ') ? { id: s, rank: s, suit: 'J' } : { id: s + '#' + i, rank: s.slice(0, -1), suit: s.slice(-1) };
const H = (str, k) => str.split(' ').map((x, i) => C(x, k * 100 + i));

// Rooms: Peter (seat 0, token tokP) leads.
function makeRooms(file) {
  const out = {};
  const mk = (code, hands, settings) => {
    const g = new Game({ settings });
    [['Peter', 'tokP'], ['Bot Bao', 'b1'], ['Bot Mei', 'b2']].forEach(([name, token], i) => g.players.push({ name, token, isBot: i > 0 }));
    g.startGame();
    g.startHand(hands.map((h, k) => H(h, k)));
    g.firstLead = false; g.newLead(0); g.phase = 'playing';
    out[code] = { code, hostToken: 'tokP', created: Date.now(), game: g.toJSON() };
  };
  const others = ['8S 8H 8C 8D 3H 9S QS QH 4H', '5S 6S 6H JS JH QC QD AC 2C'];
  mk('AAAA', ['KS KH KC KD 3S 9H 5C', ...others]);                 // 7 cards: 4 kings + 3
  mk('BBBB', ['KS KH KC KD 3S 9H 5C', ...others]);                 // 7 cards (disconnect test)
  mk('CCCC', ['KS KH KC KD 3S 9H', ...others]);                    // 6 cards: any 2 burns empty the hand
  mk('DDDD', ['KS KH KC KD 2S RJ 5C 9H', ...others], { burnJokersAndTwos: false });
  mk('EEEE', ['KS KH KC KD 3S 9H 5C', ...others]);                 // 7 cards (server rejection test)
  fs.writeFileSync(file, JSON.stringify(out));
}

async function startServer(dir, port, extraEnv = {}) {
  const p = spawn(process.execPath, ['server.js'], { cwd: extraEnv.REJECT_FILE ? dir : ROOT, stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(port), DATA_FILE: path.join(dir, 'rooms.json'), BOT_DELAY: '60000' }, extraEnv) });
  for (let i = 0; i < 50; i++) { try { const r = await fetch('http://localhost:' + port + '/health'); if (r.ok) return p; } catch {} await sleep(100); }
  throw new Error('server did not start');
}
async function stopServer(p) { if (p && p.exitCode === null) { p.kill(); await new Promise(r => p.on('exit', r)); } }

async function launchBrowser(dbgPort, profile) {
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + dbgPort, '--user-data-dir=' + profile, '--window-size=420,900', 'about:blank'], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 60; i++) { try { targets = await (await fetch('http://localhost:' + dbgPort + '/json')).json(); if (targets.find(t => t.type === 'page')) break; } catch {} await sleep(250); }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pend = {}; const errors = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
  const call = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await call('Runtime.enable'); await call('Page.enable');
  const ev = async expr => { const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
  const b = {
    errors, ev,
    async open(port, room) {
      await call('Page.navigate', { url: 'http://localhost:' + port + '/r/' + room }); await sleep(700);
      await ev("localStorage.setItem('sby_tok_" + room + "', 'tokP'); localStorage.setItem('sby_name', 'Peter');");
      await call('Page.navigate', { url: 'http://localhost:' + port + '/r/' + room }); await sleep(1300);
    },
    state: () => ev("JSON.stringify({hint: document.querySelector('.hint')?.textContent || '', confirm: (() => { const c = document.getElementById('confirm'); return c ? (c.disabled ? 'disabled' : 'enabled') : 'absent'; })(), burnPicker: !!document.getElementById('cancel'), toast: document.getElementById('toast').style.display !== 'none' ? document.getElementById('toast').textContent : '', hand: [...document.querySelectorAll('#hand .c')].map(c => c.dataset.id), plays: [...document.querySelectorAll('.play')].map(p => p.textContent.trim().replace(/\\s+/g, ' '))})").then(JSON.parse),
    tap: async cid => { await ev("document.querySelector('#hand .c[data-id=\"" + cid + "\"]')?.click()"); await sleep(120); },
    click: async bid => { await ev("document.getElementById('" + bid + "')?.click()"); await sleep(600); },
    close: () => { ws.close(); chrome.kill(); },
  };
  b.selectKings = async () => { for (const k of ['KS#0', 'KH#1', 'KC#2', 'KD#3']) await b.tap(k); await b.click('play'); };
  return b;
}

test('burn picker UI (headless browser)', { skip: CHROME ? false : 'Chrome not installed', timeout: 180000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sby-burnui-'));
  makeRooms(path.join(dir, 'rooms.json'));
  const port = await freePort();
  let server = await startServer(dir, port);
  const b = await launchBrowser(await freePort(), path.join(dir, 'chrome'));
  try {
    await t.test('7-card hand: 4 Kings -> Play -> pick 2 burners -> Confirm works end to end', async () => {
      await b.open(port, 'AAAA');
      await b.selectKings();
      let s = await b.state();
      assert.ok(s.burnPicker, 'burn picker shown');
      assert.strictEqual(s.confirm, 'disabled');
      await b.tap('3S#4'); await b.tap('5C#6');
      s = await b.state();
      assert.strictEqual(s.confirm, 'enabled');
      assert.match(s.hint, /four of a kind \+ 2 burn cards/);
      await b.click('confirm');
      s = await b.state();
      assert.deepStrictEqual(s.hand, ['9H#5'], 'quad + 2 burns left the hand, 1 card remains');
      assert.strictEqual(s.burnPicker, false);
      assert.match(s.plays[0], /K♠K♥K♣K♦3♠5♣/);
    });

    await t.test('6-card hand: burning both remaining cards would go out; inline error, Confirm disabled, Cancel works', async () => {
      await b.open(port, 'CCCC');
      await b.selectKings();
      await b.tap('3S#4'); await b.tap('9H#5');
      const s = await b.state();
      assert.strictEqual(s.confirm, 'disabled');
      assert.match(s.hint, /can't go out from 2 or more cards/);
      await b.click('cancel');
      assert.strictEqual((await b.state()).burnPicker, false);
    });

    await t.test('burnJokersAndTwos=false: picking a 2 / joker as burn shows the reason; valid burns still work', async () => {
      await b.open(port, 'DDDD');
      await b.selectKings();
      await b.tap('2S#4'); await b.tap('RJ');
      let s = await b.state();
      assert.strictEqual(s.confirm, 'disabled');
      assert.match(s.hint, /2s and jokers can't be burned/);
      await b.tap('RJ'); await b.tap('2S#4');           // unpick
      await b.tap('5C#6'); await b.tap('RJ');
      s = await b.state();
      assert.strictEqual(s.confirm, 'disabled');
      await b.tap('RJ'); await b.tap('9H#7');
      s = await b.state();
      assert.strictEqual(s.confirm, 'enabled');
      await b.click('confirm');
      s = await b.state();
      assert.deepStrictEqual(s.hand.slice().sort(), ['2S#4', 'RJ']);
    });

    await t.test('disconnected socket on Confirm: no crash, picker kept, can change burns, retry after reconnect', async () => {
      await b.open(port, 'BBBB');
      await b.selectKings();
      await b.tap('3S#4'); await b.tap('5C#6');
      await stopServer(server);
      await sleep(500);
      await b.click('confirm');
      let s = await b.state();
      assert.ok(s.burnPicker, 'still in burn picker');
      assert.strictEqual(s.confirm, 'enabled');
      assert.match(s.toast, /Reconnecting/);
      await b.tap('5C#6'); await b.tap('9H#5');          // change burns while offline
      await b.click('confirm');
      s = await b.state();
      assert.ok(s.burnPicker);
      server = await startServer(dir, port);
      await sleep(3000);                                  // client reconnects every 1.5s
      s = await b.state();
      assert.ok(s.burnPicker, 'picker survives reconnect');
      await b.click('confirm');
      await sleep(500);
      s = await b.state();
      assert.deepStrictEqual(s.hand, ['5C#6'], 'played with the changed burns 3 and 9');
      assert.deepStrictEqual(b.errors, []);
    });

    await t.test('no uncaught exceptions in the browser', () => { assert.deepStrictEqual(b.errors, []); });
  } finally {
    b.close();
    await stopServer(server);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('burn picker UI: recovery after a server error on Confirm', { skip: CHROME ? false : 'Chrome not installed', timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sby-burnui-'));
  makeRooms(path.join(dir, 'rooms.json'));
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const needle = "case 'play': r = g.play(seat, m.play || [], m.burns || []); break;";
  assert.ok(src.includes(needle), 'server play handler shape');
  const patched = src.replace(needle, "case 'play': if (fs.existsSync(process.env.REJECT_FILE)) { fs.unlinkSync(process.env.REJECT_FILE); r = { ok: false, error: 'Simulated server rejection.' }; } else r = g.play(seat, m.play || [], m.burns || []); break;");
  fs.writeFileSync(path.join(dir, 'server.js'), patched);
  for (const f of ['game.js', 'bot.js']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  fs.symlinkSync(path.join(ROOT, 'public'), path.join(dir, 'public'));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  const reject = path.join(dir, 'reject'); fs.writeFileSync(reject, '');
  const port = await freePort();
  const server = await startServer(dir, port, { REJECT_FILE: reject });
  const b = await launchBrowser(await freePort(), path.join(dir, 'chrome'));
  try {
    await b.open(port, 'EEEE');
    await b.selectKings();
    await b.tap('3S#4'); await b.tap('5C#6');
    await b.click('confirm');
    let s = await b.state();
    assert.strictEqual(s.toast, 'Simulated server rejection.');
    assert.ok(s.burnPicker, 'stays in burn picker after server error');
    assert.strictEqual(s.confirm, 'enabled', 'can retry');
    await sleep(3400);
    assert.strictEqual((await b.state()).toast, 'Simulated server rejection.', 'error toast stays up longer than 3.2s');
    await b.tap('5C#6'); await b.tap('9H#5');
    await b.click('confirm');
    await sleep(400);
    s = await b.state();
    assert.deepStrictEqual(s.hand, ['5C#6']);
    assert.deepStrictEqual(b.errors, []);
  } finally {
    b.close();
    await stopServer(server);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
