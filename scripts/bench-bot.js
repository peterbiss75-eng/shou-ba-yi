// Head-to-head benchmark: Smart Bot (bot.js) vs Old Bot (frozen baseline below).
// Usage: node scripts/bench-bot.js [hands=500] [--swap]
'use strict';
const { Game } = require('../game');
const Smart = require('../bot');
const E = require('../public/engine');

// ---- Baseline: exact copy of the bot as of commit 1969433 ----
const Old = (() => {
  function chooseMove(game, seat) {
    if (game.phase !== 'playing' || game.turn !== seat) return null;
    const hand = game.hands[seat];
    if (hand.length === 1 && !game.declared[seat]) return { t: 'declare' };
    const ctx = game.ctxFor(seat);
    const plays = E.legalPlays(hand, ctx);
    if (ctx.isLead) {
      if (!plays.length) throw new Error('bot has no legal lead: ' + JSON.stringify(hand));
      const score = p => (p.combo.type === 'quad' && hand.length > 6 ? 100 : 0) + p.combo.top * 2 - p.combo.size - p.burns.length;
      plays.sort((a, b) => score(a) - score(b));
      return { t: 'play', play: plays[0].play, burns: plays[0].burns };
    }
    const nonBomb = plays.filter(p => p.combo.type === ctx.topCombo.type);
    if (nonBomb.length) {
      nonBomb.sort((a, b) => a.combo.top - b.combo.top);
      const p = nonBomb[0];
      if (E.VALUE[p.combo.ranks[0]] >= 15 && hand.length > 5 && ctx.topCombo.top < 12) return { t: 'pass' };
      return { t: 'play', play: p.play, burns: p.burns };
    }
    const bombs = plays.filter(p => p.combo.type === 'quad');
    if (bombs.length && hand.length <= 8) return { t: 'play', play: bombs[0].play, burns: bombs[0].burns };
    return { t: 'pass' };
  }
  return { chooseMove, applyMove: Smart.applyMove };
})();

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// kind[seat] = 'smart' | 'old'
function playHand(g, kind, stats) {
  let steps = 0;
  while (g.phase === 'playing') {
    const seat = g.turn;
    const bot = kind[seat] === 'smart' ? Smart : Old;
    let m;
    const t0 = process.hrtime.bigint();
    try { m = bot.chooseMove(g, seat); } catch (e) { stats[kind[seat]].throws++; throw e; }
    const dt = Number(process.hrtime.bigint() - t0) / 1e6;
    const s = stats[kind[seat]]; s.ms += dt; s.moves++; s.maxMs = Math.max(s.maxMs, dt);
    if (!m) { stats[kind[seat]].stalls++; throw new Error('bot returned no move'); }
    const r = bot.applyMove(g, seat, m);
    if (!r.ok) { stats[kind[seat]].illegal++; throw new Error(`illegal ${kind[seat]} move: ${r.error}`); }
    if (++steps > 5000) throw new Error('hand did not finish');
  }
}

function bench(nPlayers, hands, kind, seedBase, settings = {}) {
  const stats = { smart: { wins: 0, pts: 0, dbl: 0, seats: 0, ms: 0, moves: 0, maxMs: 0, illegal: 0, throws: 0, stalls: 0 },
                  old: { wins: 0, pts: 0, dbl: 0, seats: 0, ms: 0, moves: 0, maxMs: 0, illegal: 0, throws: 0, stalls: 0 } };
  for (let h = 0; h < hands; h++) {
    const g = new Game({ settings, rng: mulberry32(seedBase + h) });
    for (let i = 0; i < nPlayers; i++) g.players.push({ name: `${kind[i]}${i}`, isBot: true });
    g.scores = new Array(nPlayers).fill(0); g.handNo = 0; g.dealer = h % nPlayers; g.history = [];
    g.startHand();
    playHand(g, kind, stats);
    const w = g.lastResult.winner;
    for (let i = 0; i < nPlayers; i++) {
      const s = stats[kind[i]]; s.seats++;
      s.pts += g.lastResult.deltas[i];
      if (i === w) s.wins++;
      else if (!g.playedAny[i] && !g.declared[i]) s.dbl++;
    }
  }
  return stats;
}

function report(label, st, hands) {
  const f = s => `wins ${s.wins} (${(100 * s.wins / hands).toFixed(1)}% of hands) | net/hand ${(s.pts / hands).toFixed(2)} | double-penalty ${(100 * s.dbl / (s.seats - s.wins)).toFixed(1)}% of losses | ${(s.ms / s.moves).toFixed(3)} ms/move (max ${s.maxMs.toFixed(1)}) | illegal ${s.illegal} throws ${s.throws} stalls ${s.stalls}`;
  console.log(`\n${label} (${hands} hands)`);
  console.log('  Smart: ' + f(st.smart));
  console.log('  Old:   ' + f(st.old));
}

if (require.main === module) {
  const hands = +process.argv[2] || 500;
  // 4p: seats 0,2 smart; 1,3 old. Second run swaps to cancel seat effects.
  report('4 players, seats 0&2 Smart, 1&3 Old', bench(4, hands, ['smart', 'old', 'smart', 'old'], 1000), hands);
  report('4 players, seats 0&2 Old, 1&3 Smart (swapped)', bench(4, hands, ['old', 'smart', 'old', 'smart'], 1000), hands);
  for (const [n, kind] of [[3, ['smart', 'old', 'old']], [3, ['smart', 'smart', 'old']], [5, ['smart', 'old', 'smart', 'old', 'old']], [6, ['smart', 'old', 'smart', 'old', 'smart', 'old']]]) {
    const st = bench(n, Math.max(100, Math.round(hands / 2)), kind, 5000 + n);
    const hs = Math.max(100, Math.round(hands / 2));
    console.log(`\n${n} players sanity [${kind.join(', ')}] (${hs} hands): Smart wins ${st.smart.wins}, Old wins ${st.old.wins}; Smart net/seat ${(st.smart.pts / st.smart.seats).toFixed(2)}, Old net/seat ${(st.old.pts / st.old.seats).toFixed(2)}; illegal ${st.smart.illegal + st.old.illegal}`);
  }
}
module.exports = { bench, Old, Smart };
