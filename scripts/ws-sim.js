// End-to-end over WebSockets: 4 scripted clients play full hands against a running server.
// Usage: node scripts/ws-sim.js [ws://localhost:8080] [hands]
'use strict';
const WebSocket = require('ws');
const E = require('../public/engine');
const URL_ = process.argv[2] || 'ws://localhost:8080';
const HANDS = +(process.argv[3] || 3);
const names = ['Peter', 'Mom', 'Dad', 'Sis'];
let code; const clients = []; let done = false; let handsDone = 0;

function mk(name, i) {
  return new Promise(res => {
    const ws = new WebSocket(URL_);
    const c = { ws, name, i, state: null, token: null };
    ws.on('open', () => res(c));
    ws.on('message', raw => {
      const m = JSON.parse(raw);
      if (m.t === 'joined') c.token = m.token;
      if (m.t === 'error') { console.error(name, 'ERROR', m.error); }
      if (m.t === 'state') { c.state = m.state; code = m.code; act(c); }
    });
  });
}
const send = (c, m) => c.ws.send(JSON.stringify(m));
function act(c) {
  const S = c.state; if (done) return;
  if (S.phase === 'playing') {
    // privacy check: never see other hands
    if (S.hands) throw new Error('leaked hands');
    if (S.turn !== S.you || !S.ctx) return;
    clearTimeout(c.t);
    c.t = setTimeout(() => {
      const hand = S.hand;
      if (hand.length === 1 && !S.declared[S.you]) return send(c, { t: 'declare' });
      const plays = E.legalPlays(hand, S.ctx);
      if (S.ctx.isLead) { plays.sort((a, b) => a.combo.top - b.combo.top); return send(c, { t: 'play', play: plays[0].play, burns: plays[0].burns }); }
      const same = plays.filter(p => p.combo.type === S.ctx.topCombo.type).sort((a, b) => a.combo.top - b.combo.top);
      if (same.length) return send(c, { t: 'play', play: same[0].play, burns: same[0].burns });
      send(c, { t: 'pass' });
    }, 2);
  }
  if (S.phase === 'handOver' && c.i === 0 && S.handNo > handsDone) {
    handsDone = S.handNo;
    const r = S.lastResult;
    console.log(`hand ${S.handNo}: ${S.players[r.winner].name} won ${r.deltas[r.winner]} | totals ${S.scores.join(' ')} (sum ${S.scores.reduce((a, b) => a + b, 0)})`);
    if (handsDone >= HANDS) { done = true; console.log('WS end-to-end OK, room', code); clients.forEach(x => x.ws.close()); setTimeout(() => process.exit(0), 100); return; }
    setTimeout(() => send(c, { t: 'next' }), 5);
  }
}
(async () => {
  const host = await mk(names[0], 0); clients.push(host);
  send(host, { t: 'create', name: names[0] });
  await new Promise(r => setTimeout(r, 200));
  for (let i = 1; i < 4; i++) { const c = await mk(names[i], i); clients.push(c); send(c, { t: 'join', code, name: names[i] }); await new Promise(r => setTimeout(r, 100)); }
  // Rejoin test: drop Sis and reconnect with her token
  const sis = clients[3]; const tok = sis.token; sis.ws.close();
  await new Promise(r => setTimeout(r, 200));
  const sis2 = await mk('Sis', 3); clients[3] = sis2; send(sis2, { t: 'join', code, token: tok });
  await new Promise(r => setTimeout(r, 200));
  if (sis2.state.you !== 3) throw new Error('rejoin did not keep seat'); else console.log('rejoin kept seat 3');
  send(host, { t: 'start' });
  setTimeout(() => { if (!done) { console.error('TIMEOUT'); process.exit(1); } }, 60000);
})();
