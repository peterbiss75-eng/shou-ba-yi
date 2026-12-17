// Live check: a human whose turn comes up with no legal play is auto-passed over WebSockets.
'use strict';
const WebSocket = require('ws');
const URL_ = process.argv[2] || 'ws://localhost:8080';
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let code; const C = [];
  for (const name of ['Ann', 'Ben', 'Cy']) {
    const c = await new Promise(res => { const ws = new WebSocket(URL_); const c = { ws, name, st: null }; ws.on('open', () => res(c)); ws.on('message', r => { const m = JSON.parse(r); if (m.t === 'joined') { c.token = m.token; code = m.code; } if (m.t === 'state') c.st = m.state; if (m.t === 'error') console.log(name, m.error); }); });
    c.send = m => c.ws.send(JSON.stringify(m)); C.push(c);
    if (C.length === 1) { c.send({ t: 'create', name }); await wait(200); } else { c.send({ t: 'join', code, name }); await wait(150); }
  }
  C[0].send({ t: 'start' }); await wait(300);
  console.log('autoPass default for Ann:', C[0].st.autoPass, '| leaked per-player states:', C[0].st.players.some(p => 'autoPass' in p));
  let autoCount = 0, steps = 0;
  while (steps++ < 400) {
    const S = C[0].st;
    autoCount = S.log.filter(l => /auto-passed/.test(l.msg)).length;
    if (autoCount > 0 && S.phase === 'playing') break;
    if (S.phase !== 'playing') { C[0].send({ t: 'next' }); await wait(100); continue; }
    const c = C[S.turn]; const ctx = c.st.ctx;
    if (c.st.hand.length === 1 && !c.st.declared[S.turn]) { c.send({ t: 'declare' }); await wait(40); continue; }
    if (ctx.isLead) {
      // lead the highest single/pair we can so followers often cannot beat it
      const E = require('../public/engine');
      const plays = E.legalPlays(c.st.hand, ctx).sort((a, b) => b.combo.top - a.combo.top);
      const p = plays[0]; c.send({ t: 'play', play: p.play, burns: p.burns });
    } else {
      c.send({ t: 'pass' });
    }
    await wait(50);
  }
  const S = C[0].st;
  const line = S.log.filter(l => /auto-passed/.test(l.msg)).map(l => l.msg);
  console.log('auto-pass log lines:', line.slice(0, 3));
  console.log('autoPassed flags:', JSON.stringify(S.autoPassed), 'passed:', JSON.stringify(S.passed));
  // redo of an auto-pass
  const lp = S.redo;
  if (lp) {
    const who = C[lp.seat];
    console.log(`${who.name} can request redo of auto-pass:`, lp.canRequest);
  } else console.log('last action was not the auto-pass (a later action happened)');
  C.forEach(c => c.ws.close()); process.exit(line.length ? 0 : 1);
})();
