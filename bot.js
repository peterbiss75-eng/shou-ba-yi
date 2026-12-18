// Smart Shou Ba Yi bot. Reads only public table state and its own hand.
'use strict';
const E = require('./public/engine');

const P = {
  turnW: 10,         // value of one fewer turn to empty the hand
  breakPen: 1.2,     // penalty per combo broken
  lowLeadW: 0.12,    // prefer leading low
  highFollowPen: 0.05,
  blockBonus: 14,
  bombKeep: 14,
  leaveHighW: 0.35,
  contestW: 1.0,
  dblUrgency: 1.0,
};

const val = r => E.VALUE[r];

// ---------- hand decomposition ----------
function groups(hand) { const g = {}; for (const c of hand) (g[c.rank] = g[c.rank] || []).push(c); return g; }

// Greedy partition into combos. Returns {groups:[{type,cards}], turns}
function decompose(hand) {
  if (!hand.length) return { groups: [], turns: 0 };
  let g = groups(hand);
  const used = new Set();
  const out = [];
  const avail = r => (g[r] || []).filter(c => !used.has(c.id));
  // bombs
  for (const r of E.RANKS) if (avail(r).length >= 4) { const cs = avail(r).slice(0, 4); cs.forEach(c => used.add(c.id)); out.push({ type: 'quad', cards: cs }); }
  const runsOf = (per, minLen) => {
    const order = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    let found = true;
    while (found) {
      found = false;
      let best = null;
      for (let s = 0; s < order.length; s++) {
        const seq = [];
        for (let i = s; i < order.length; i++) {
          const r = order[i];
          if (i > s && r === 'A' && seq.includes('A')) break;
          if (r === '2' && !(i === 1 && s === 0) && i !== s) break;
          if (avail(r).length < per) break;
          if (r === '2' && i === s && per >= 1 && s !== 1 && false) break;
          seq.push(r);
          if (seq.length >= minLen && (!best || seq.length > best.length)) best = seq.slice();
        }
      }
      if (best) {
        const cs = best.flatMap(r => avail(r).slice(0, per));
        cs.forEach(c => used.add(c.id));
        out.push({ type: per === 1 ? 'run' : per === 2 ? 'pairrun' : 'triplerun', cards: cs });
        found = true;
      }
    }
  };
  runsOf(3, 2);
  runsOf(2, 3);
  runsOf(1, 5);
  for (const r of E.RANKS) {
    const cs = avail(r);
    if (!cs.length) continue;
    const type = cs.length >= 3 ? 'triple' : cs.length === 2 ? 'pair' : 'single';
    out.push({ type, cards: cs });
  }
  return { groups: out, turns: out.length };
}

// ---------- candidate generation with smart burns ----------
function combos(arr, k) {
  const res = [];
  const rec = (start, cur) => { if (cur.length === k) { res.push(cur.slice()); return; } for (let i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop(); } };
  rec(0, []);
  return res;
}

function burnChoices(hand, play, n, ctx) {
  if (n === 0) return [[]];
  const ids = new Set(play);
  let rest = hand.filter(c => !ids.has(c.id));
  const s = ctx.settings || {};
  if (s.burnJokersAndTwos === false) rest = rest.filter(c => !E.isHigh(c));
  if (rest.length < n) return [];
  // pre-score burn candidates: prefer isolated low cards
  const g = groups(rest);
  const iso = c => (g[c.rank].length === 1 ? 0 : g[c.rank].length) + val(c.rank) / 20;
  rest = rest.slice().sort((a, b) => iso(a) - iso(b)).slice(0, 9);
  return combos(rest.map(c => c.id), n);
}

function allMoves(hand, ctx) {
  const base = E.legalPlays(hand, ctx);
  const out = [];
  const seen = new Set();
  for (const p of base) {
    const key = p.combo.type + '|' + p.combo.len + '|' + p.combo.top + '|' + p.play.length;
    if (seen.has(key)) continue;
    seen.add(key);
    const opts = E.burnOptions(p.combo, ctx).filter(n => n > 0);
    const variants = [];
    if (!opts.length) variants.push({ play: p.play, burns: [] });
    else {
      for (const n of opts) for (const b of burnChoices(hand, p.play, n, ctx)) variants.push({ play: p.play, burns: b });
      if (E.burnOptions(p.combo, ctx).includes(0)) variants.push({ play: p.play, burns: [] });
    }
    for (const v of variants) {
      const vv = E.validatePlay(hand, v.play, v.burns, ctx);
      if (vv.ok) out.push({ play: v.play, burns: v.burns, combo: vv.combo });
    }
    if (!variants.length) out.push(p);
  }
  return out;
}

function removeIds(hand, ids) { const s = new Set(ids); return hand.filter(c => !s.has(c.id)); }

// Estimate turns to shed a hand: groups + burn overhead approximated by requiring leftover cards.
function turnsOf(hand) {
  const d = decompose(hand);
  let t = d.turns;
  // burns: each triple group needs a burn card; if no spare singles, burns eat combos (small penalty)
  return t;
}

// count how many groups of the original decomposition are broken by removing ids
function brokenCombos(hand, ids) {
  const before = decompose(hand).groups;
  const s = new Set(ids);
  let broken = 0;
  for (const gp of before) {
    if (gp.cards.length < 2) continue;
    const taken = gp.cards.filter(c => s.has(c.id)).length;
    if (taken > 0 && taken < gp.cards.length) broken++;
  }
  return broken;
}

function tableInfo(game, seat) {
  const n = game.n();
  const opps = [];
  for (let i = 0; i < n; i++) if (i !== seat) opps.push({ seat: i, count: game.hands[i].length, declared: game.declared[i], passed: game.passed[i], playedAny: game.playedAny[i] });
  const active = opps.filter(o => !o.passed);
  const oneCard = opps.some(o => o.declared || o.count === 1);
  const minOpp = Math.min(...opps.map(o => o.count));
  // next active player after seat
  let next = null;
  for (let k = 1; k < n; k++) { const j = (seat + k) % n; if (j === seat) break; if (!game.passed[j] && !(game.trick.top && game.trick.top.seat === j)) { next = j; break; } }
  return { opps, active, oneCard, minOpp, next, nextCount: next === null ? 99 : game.hands[next].length, nextDeclared: next !== null && game.declared[next] };
}

function chooseMove(game, seat) {
  if (game.phase !== 'playing' || game.turn !== seat) return null;
  const hand = game.hands[seat];
  if (hand.length === 1 && !game.declared[seat]) return { t: 'declare' };
  const ctx = game.ctxFor(seat);
  const moves = allMoves(hand, ctx);
  if (!moves.length) return ctx.isLead ? fallbackLead(game, seat, hand, ctx) : { t: 'pass' };
  const T = tableInfo(game, seat);
  const H = hand.length;
  const notYetPlayed = !game.playedAny[seat];

  let best = null, bestScore = -Infinity;
  for (const m of moves) {
    const ids = m.play.concat(m.burns);
    const rest = removeIds(hand, ids);
    const isBomb = m.combo.type === 'quad' && !ctx.isLead && ctx.topCombo.type !== 'quad';
    const isQuad = m.combo.type === 'quad';
    let sc = 0;
    const tAfter = turnsOf(rest);
    sc -= P.turnW * tAfter;
    sc += ids.length * 0.6;
    sc -= P.breakPen * brokenCombos(hand, ids);

    if (ctx.isLead) {
      sc -= P.lowLeadW * m.combo.top;
      // blocking a one-card opponent: don't lead singles if avoidable
      if (T.oneCard && m.combo.type === 'single' && H > 1) {
        sc -= P.blockBonus;
        // forced to lead a single: lead the highest one so the 1-card player can't beat it
        sc += 0.6 * m.combo.top;
      }
      if (T.nextCount === 1 && m.combo.type === 'single') sc -= 4;
      if (isQuad) sc -= rest.length > 2 ? P.bombKeep : 0;
    } else {
      sc -= P.highFollowPen * m.combo.top;
      if (isBomb) {
        const topSeat = game.trick.top.seat;
        const topCount = game.hands[topSeat].length;
        // can we beat it without a bomb?
        const canMatch = moves.some(x => x.combo.type === ctx.topCombo.type);
        let b = canMatch ? -P.bombKeep * 2 : -P.bombKeep;
        if (topCount <= 2 || game.declared[topSeat]) b = 12;
        else if (T.minOpp <= 3) b = 4;
        if (tAfter <= 1) b = Math.max(b, 10);
        if (H <= 6 && tAfter <= 2) b = Math.max(b, 5);
        sc += b;
      }
      // blocking declared players on singles: play high
      if (T.oneCard && ctx.topCombo.type === 'single' && m.combo.type === 'single') {
        // Block the 1-card player: play the highest single we can, even if it means
        // breaking a pair/triple of 2s or aces (holding that pair is worthless if they go out).
        sc += 3.0 * m.combo.top;
        sc += P.breakPen * brokenCombos(hand, ids); // waive the combo-break penalty
        sc += P.turnW * Math.max(0, tAfter - (turnsOf(hand) - 1)); // waive the "didn't reduce turns" cost
      }
      // next opponent low: contest with higher cards
      else if (T.minOpp <= 3 && ctx.topCombo.type === 'single') sc += 0.25 * m.combo.top;
    }
    // leaving one card: prefer high final card
    if (rest.length === 1) sc += P.leaveHighW * val(rest[0].rank);
    // double penalty avoidance
    if (notYetPlayed && T.minOpp <= 4) sc += 6 * P.dblUrgency;

    if (sc > bestScore + 1e-9) { bestScore = sc; best = m; }
  }

  // Passing decision
  if (!ctx.isLead) {
    let passScore = -P.turnW * turnsOf(hand) - 0.5;
    // if someone declared and top is single and we passed up a high play? already evaluated via candidates
    const topSeat = game.trick.top.seat;
    // if the current top was played by... fine
    if (T.oneCard && ctx.topCombo.type === 'single') passScore -= 6;
    if (game.hands[topSeat].length <= 2 && topSeat !== seat) passScore -= 3;
    if (notYetPlayed && T.minOpp <= 4) passScore -= 8 * P.dblUrgency;
    // don't pass if our best play keeps structure cheap
    if (bestScore < passScore) return { t: 'pass' };
  }
  return { t: 'play', play: best.play, burns: best.burns };
}

function fallbackLead(game, seat, hand, ctx) {
  const c = E.sortCards(hand)[0];
  return { t: 'play', play: [c.id], burns: [] };
}

function applyMove(game, seat, m) {
  if (m.t === 'declare') return game.declare(seat);
  if (m.t === 'pass') return game.pass(seat);
  return game.play(seat, m.play, m.burns);
}

module.exports = { chooseMove, applyMove, decompose, P };
