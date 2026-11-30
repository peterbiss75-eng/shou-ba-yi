// Simple scripted bot: sheds low cards, saves bombs, never stalls.
'use strict';
const E = require('./public/engine');

function chooseMove(game, seat) {
  if (game.phase !== 'playing' || game.turn !== seat) return null;
  const hand = game.hands[seat];
  if (hand.length === 1 && !game.declared[seat]) return { t: 'declare' };
  const ctx = game.ctxFor(seat);
  const plays = E.legalPlays(hand, ctx);
  if (ctx.isLead) {
    if (!plays.length) throw new Error('bot has no legal lead: ' + JSON.stringify(hand));
    // Prefer shedding the most low cards: lowest top, then larger size; avoid leading quads unless few cards left.
    const score = p => (p.combo.type === 'quad' && hand.length > 6 ? 100 : 0) + p.combo.top * 2 - p.combo.size - p.burns.length;
    plays.sort((a, b) => score(a) - score(b));
    return { t: 'play', play: plays[0].play, burns: plays[0].burns };
  }
  const nonBomb = plays.filter(p => p.combo.type === ctx.topCombo.type);
  if (nonBomb.length) {
    nonBomb.sort((a, b) => a.combo.top - b.combo.top);
    const p = nonBomb[0];
    // Don't waste a 2/joker on a low single early unless close to out
    if (E.VALUE[p.combo.ranks[0]] >= 15 && hand.length > 5 && ctx.topCombo.top < 12) return { t: 'pass' };
    return { t: 'play', play: p.play, burns: p.burns };
  }
  const bombs = plays.filter(p => p.combo.type === 'quad');
  if (bombs.length && hand.length <= 8) return { t: 'play', play: bombs[0].play, burns: bombs[0].burns };
  return { t: 'pass' };
}

function applyMove(game, seat, m) {
  if (m.t === 'declare') return game.declare(seat);
  if (m.t === 'pass') return game.pass(seat);
  return game.play(seat, m.play, m.burns);
}

module.exports = { chooseMove, applyMove };
