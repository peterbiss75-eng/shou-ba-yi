// Live 3-player WebSocket test of the pass-only misclick redo.
'use strict';
const WebSocket = require('ws');
const E = require('../public/engine');
const URL_ = process.argv[2] || 'ws://localhost:8080';
const wait = ms => new Promise(r => setTimeout(r, ms));
let code; const C = []; let mode = 'a'; let failures = 0;
const check = (cond, msg) => { console.log(`  ${cond ? 'PASS' : 'FAIL'}: ${msg}`); if (!cond) failures++; };

function mk(name, i) {
  return new Promise(res => {
    const ws = new WebSocket(URL_); const c = { ws, name, i, st: null, errors: [], waiters: [] };
    ws.on('open', () => res(c));
    ws.on('message', raw => { const m = JSON.parse(raw);
      if (m.t === 'joined') { c.token = m.token; if (i === 0) code = m.code; }
      if (m.t === 'error') c.errors.push(m.error);
      if (m.t === 'state') { c.st = m.state; c.waiters.splice(0).forEach(f => f()); }
    });
    c.send = m => ws.send(JSON.stringify(m));
    c.until = (pred, ms = 4000) => new Promise((res2, rej) => { const t0 = Date.now(); const tick = () => { if (c.st && pred(c.st)) return res2(); if (Date.now() - t0 > ms) return rej(new Error('timeout waiting: ' + name)); setTimeout(tick, 20); }; tick(); });
  });
}
// Make the player whose turn it is pass (or play if leading), until `stopAt` says stop. Returns seat that just passed.
async function driveUntilPass() {
  for (let k = 0; k < 200; k++) {
    const S = C[0].st;
    if (S.phase !== 'playing') { // hand over: deal next
      C[0].send({ t: 'next' }); await wait(150); continue;
    }
    const seat = S.turn; const c = C[seat]; const me = c.st;
    const ctx = me.ctx;
    if (!ctx.isLead && !(me.redo && me.redo.pending)) {
      c.send({ t: 'pass' });
      await C[0].until(s => s.redo && s.redo.seat === seat);
      return seat;
    }
    if (me.hand.length === 1 && !me.declared[seat]) { c.send({ t: 'declare' }); await wait(50); continue; }
    const plays = E.legalPlays(me.hand, ctx).filter(p => p.combo.type !== 'quad' || ctx.isLead);
    const p = plays.sort((a, b) => a.combo.top - b.combo.top)[0];
    if (!p) { c.send({ t: 'pass' }); await wait(60); continue; }
    // don't end the hand
    const n = p.play.length + p.burns.length;
    c.send({ t: 'play', play: p.play, burns: p.burns }); await wait(60);
  }
  throw new Error('no pass found');
}

(async () => {
  for (let i = 0; i < 3; i++) C.push(await mk(['Ann', 'Ben', 'Cy'][i], i));
  C[0].send({ t: 'create', name: 'Ann' }); await wait(200);
  C[1].send({ t: 'join', code, name: 'Ben' }); C[2].send({ t: 'join', code, name: 'Cy' }); await wait(200);
  C[0].send({ t: 'start' }); await C[0].until(s => s.phase === 'playing');

  // (a) approve
  console.log('(a) pass -> redo request -> both approve');
  let seat = await driveUntilPass();
  const passer = C[seat];
  const before = { turn: null };
  check(passer.st.redo.canRequest, `${passer.name} sees the redo option after passing`);
  check(!C[(seat + 1) % 3].st.redo.canRequest, 'another player does not get the redo option');
  // snapshot of counts/turn from server view is enough for checks
  const countsBefore = null;
  passer.send({ t: 'redoRequest' });
  await C[0].until(s => s.redo && s.redo.pending);
  const o1 = C[(seat + 1) % 3], o2 = C[(seat + 2) % 3];
  check(o1.st.redo.canVote && o2.st.redo.canVote, 'both other players can vote');
  check(o1.st.log.some(l => l.msg === `${passer.name} requests a redo of their pass.`), 'request is broadcast in the log');
  // plays paused
  const t = C[0].st.turn; C[t].errors.length = 0; C[t].send({ t: 'pass' }); await wait(150);
  check(C[t].errors.includes('Waiting on redo vote.'), 'pass rejected while vote pending');
  // (d) non-acting request
  o1.errors.length = 0; o1.send({ t: 'redoRequest' }); await wait(150);
  check(o1.errors.length > 0, `non-acting player's redo request rejected (${o1.errors[0]})`);
  o1.send({ t: 'redoVote', approve: true }); await wait(150);
  check(C[0].st.redo && C[0].st.redo.pending, 'still pending after one approval');
  o2.send({ t: 'redoVote', approve: true });
  await C[0].until(s => !s.redo);
  check(C[0].st.turn === seat, 'turn returned to the passer');
  check(!C[0].st.passed[seat], 'passer no longer marked as passed');
  check(C[0].st.log.some(l => l.msg === `${passer.name}'s pass was undone.`), 'log says the pass was undone');
  check(passer.st.ctx && !passer.st.ctx.isLead, 'passer can act again on the same trick');

  // (c) card play -> redo rejected
  console.log('(c) card play -> redo rejected');
  {
    const s2 = C[0].st.turn; const c = C[s2];
    if (c.st.hand.length === 1 && !c.st.declared[s2]) { c.send({ t: 'declare' }); await wait(50); }
    const plays = E.legalPlays(c.st.hand, c.st.ctx).sort((a, b) => a.combo.top - b.combo.top);
    c.send({ t: 'play', play: plays[0].play, burns: plays[0].burns }); await wait(200);
    check(!C[0].st.redo, 'no redo available after a card play');
    c.errors.length = 0; c.send({ t: 'redoRequest' }); await wait(150);
    check(c.errors.length > 0, `redo after a card play rejected (${c.errors[0]})`);
  }

  // (b) deny
  console.log('(b) pass -> redo request -> one denies');
  seat = await driveUntilPass();
  const p2 = C[seat];
  p2.send({ t: 'redoRequest' }); await C[0].until(s => s.redo && s.redo.pending);
  const turnDuring = C[0].st.turn;
  const d = C[(seat + 1) % 3];
  d.send({ t: 'redoVote', approve: false });
  await C[0].until(s => s.redo && !s.redo.pending);
  check(C[0].st.passed[seat], 'pass stands after denial');
  check(C[0].st.turn === turnDuring, 'play continues from where it was');
  check(C[0].st.log.some(l => l.msg === `${d.name} denied ${p2.name}'s redo request.`), 'denial logged');
  check(!p2.st.redo.canRequest, 'redo option gone after denial');
  p2.errors.length = 0; p2.send({ t: 'redoRequest' }); await wait(150);
  check(p2.errors.length > 0, `re-request for the same pass rejected (${p2.errors[0]})`);

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll WebSocket redo checks passed');
  C.forEach(c => c.ws.close()); process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
