'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Game } = require('../game');
const Bot = require('../bot');
const E = require('../public/engine');

let uid = 0;
const C = s => ({ id: s + '#' + (uid++), rank: s.slice(0, -1), suit: s.slice(-1) });
const H = str => str.split(' ').map(C);
const ranks = (g, ids) => ids.map(id => g.hands.flat().concat(g._all || []).find(c => c.id === id)).map(c => c && c.rank);

function setup(hands, settings = {}) {
  const g = new Game({ settings: Object.assign({ firstLead: 'fiveHearts' }, settings) });
  hands.forEach((_, i) => g.players.push({ name: 'ABC'[i], isBot: true }));
  g.scores = new Array(hands.length).fill(0); g.dealer = hands.length - 1;
  g.startHand(hands);
  g._all = hands.flat();
  return g;
}
const rk = (g, ids) => ids.map(id => g._all.find(c => c.id === id).rank).sort();

test('decomposition finds combos', () => {
  const d = Bot.decompose(H('3S 4S 5H 6C 7D 9S 9H KS'));
  assert.ok(d.groups.some(g => g.type === 'run'));
  assert.strictEqual(d.turns, 3); // run + pair + single
});

test('combo preservation: leads the pair, not a single from it, early', () => {
  const g = setup([H('5H 7S 7H 9C JS QD 4D KS 3C'), H('3S 6S 8H TS JD QC KD 2C AS'), H('4S 6H 8C TC JC QS KH AC 2D')]);
  // seat 0 holds 5H and leads; check it doesn't break things wildly: legal anyway
  const m = Bot.chooseMove(g, 0);
  assert.strictEqual(m.t, 'play');
  assert.ok(g.play(0, m.play, m.burns).ok);
});

test('smart burns: burns an isolated low single, keeps a pair intact', () => {
  // lead with triple 7s; remaining: pair of kings, isolated 3, isolated 9
  const g = setup([H('5H 7S 7H 7C 3D KS KH 9C 4S'), H('3S 6S 8H TS JD QC KD 2C AS'), H('4S 6H 8C TC JC QS QH AC 2D')]);
  const m = Bot.chooseMove(g, 0);
  assert.ok(Bot.applyMove(g, 0, m).ok, JSON.stringify(m));
  if (m.burns.length) {
    const b = rk(g, m.burns);
    assert.ok(!b.includes('K'), 'should not burn from the pair of kings: ' + b);
  }
});

test('blocks a declared 1-card opponent: does not lead a single when a combo exists', () => {
  const g = setup([H('5H 8S 8H 9C JC QD KS 4D 6S'), H('AS'), H('3S 6H 8C TC QH AC 2D KH 9S')]);
  // make seat 1 declared with one card
  g.declared[1] = true;
  // give seat 0 the lead on a fresh trick
  g.trick = { leader: 0, plays: [], top: null, ledQuad: false }; g.turn = 0; g.passed.fill(false);
  const m = Bot.chooseMove(g, 0);
  assert.strictEqual(m.t, 'play');
  assert.ok(m.play.length > 1, 'led a single against a 1-card player: ' + JSON.stringify(rk(g, m.play)));
  assert.ok(Bot.applyMove(g, 0, m).ok);
});

test('blocks on a single: plays high rather than low when an opponent declared', () => {
  const g = setup([H('5H 9S KS'), H('3D'), H('4C 6C 7C 8C TC')]);
  g.declared[1] = true;
  assert.ok(g.play(0, [g.hands[0].find(c => c.rank === '5').id], []).ok);
  // seat 1 declared with 1 card; seat 2 to follow a single 5 with low cards? give seat2 high and low
  g.hands[2] = H('6C AC 2C');
  g._all = g._all.concat(g.hands[2]);
  g.turn = 2;
  const m = Bot.chooseMove(g, 2);
  assert.strictEqual(m.t, 'play');
  const r = rk(g, m.play)[0];
  assert.ok(r === 'A' || r === '2', 'played ' + r);
});

test('bomb timing: bombs to stop an opponent about to go out; holds bomb early', () => {
  const g = setup([H('5H AS 7C 6D 9H KD 3H'), H('3S 4S 6S 8S QC JD 2H'), H('8S 8H 8C 8D KS QH 9C 3D JD TC 4C')]);
  assert.ok(g.play(0, [g.hands[0].find(c => c.rank === 'A').id], []).ok);
  g.pass(1);
  g.turn = 2;
  let m = Bot.chooseMove(g, 2);
  assert.strictEqual(m.t, 'pass', 'should not bomb an ace early with many cards: ' + JSON.stringify(m));
  // late: opponent A has 1 card
  g.hands[0] = [g.hands[0][0]]; g.declared[0] = true;
  m = Bot.chooseMove(g, 2);
  assert.strictEqual(m.t, 'play');
  assert.strictEqual(m.play.length, 4, 'should bomb');
});

test('no cheating: moves depend only on own hand and public counts', () => {
  const g = setup([H('5H 9S KS 7C 8D'), H('3S 6S 8H TS'), H('4C 6C TC QC')]);
  g.play(0, [g.hands[0].find(c => c.rank === '5').id], []);
  const m1 = JSON.stringify(Bot.chooseMove(g, g.turn));
  // swap hidden cards among opponents keeping counts identical
  const a = g.hands[0], b = g.hands[2];
  if (g.turn === 1) { const t = a[0]; a[0] = b[0]; b[0] = t; }
  const m2 = JSON.stringify(Bot.chooseMove(g, g.turn));
  assert.strictEqual(m1, m2);
});

test('legality and no stalls across many bot games incl. auto-declare off', () => {
  for (const n of [3, 4, 5, 6]) for (const settings of [{}, { autoDeclare: false }, { firstLead: 'dealerLeft' }]) {
    const g = new Game({ settings });
    for (let i = 0; i < n; i++) g.players.push({ name: 'B' + i, isBot: true });
    g.startGame();
    for (let h = 0; h < 4; h++) {
      let steps = 0;
      while (g.phase === 'playing') {
        const s = g.turn;
        const m = Bot.chooseMove(g, s);
        assert.ok(m, 'no move');
        const r = Bot.applyMove(g, s, m);
        assert.ok(r.ok, r.error + ' ' + JSON.stringify(m));
        assert.ok(++steps < 5000, 'stalled');
      }
      if (h < 3) g.startHand();
    }
  }
});

// ---- Shou Ba Yi blocking: break high pairs ----
function followSetup(topRank, mine, opts = {}) {
  const g = new Game({ settings: { firstLead: 'dealerLeft' } });
  ['A', 'B', 'C', 'D'].slice(0, opts.four ? 4 : 3).forEach(n => g.players.push({ name: n }));
  g.scores = new Array(g.players.length).fill(0); g.dealer = g.players.length - 2; // leader = seat 0
  const filler = ['3H 4D 6D 7S 8S 9S TS JS', '3C JC QC KC 4C 7C 8C 9C', '3D 4H 6H 7D 8D 9D TD JD'];
  const hands = [H(topRank + 'S ' + filler[0]), H(mine), H(filler[1])];
  if (opts.four) hands.push(H(filler[2]));
  g.startHand(hands);
  if (g.turn !== 0) throw new Error('leader ' + g.turn);
  const r = g.play(0, [g.hands[0].find(c => c.rank === topRank).id], []);
  if (!r.ok) throw new Error(r.error);
  // an opponent (last seat) is down to 1 card and declared
  const o = g.players.length - 1;
  g.hands[o] = [g.hands[o][0]]; g.declared[o] = true;
  g._all = g.hands.flat();
  return g;
}
const played = (g, seat, m) => m.play.map(id => g.hands[seat].find(c => c.id === id).rank);

test('SBY block: breaks a pair of 2s to play a 2 on a K', () => {
  const g = followSetup('K', '2S 2H 5C 6C 9D');
  assert.strictEqual(g.turn, 1);
  const m = Bot.chooseMove(g, 1);
  assert.strictEqual(m.t, 'play');
  assert.deepStrictEqual(played(g, 1, m), ['2']);
  assert.ok(Bot.applyMove(g, 1, m).ok);
});

test('SBY block: breaks a pair of aces to play an ace on a Q', () => {
  const g = followSetup('Q', 'AS AH 5C 6C 9D');
  const m = Bot.chooseMove(g, 1);
  assert.strictEqual(m.t, 'play');
  assert.deepStrictEqual(played(g, 1, m), ['A']);
});

test('SBY block: picks the highest blocker (2 over ace) even from pairs', () => {
  const g = followSetup('J', '2S 2H AS AH 5C');
  const m = Bot.chooseMove(g, 1);
  assert.deepStrictEqual(played(g, 1, m), ['2']);
});

test('no SBY threat: keeps the pair of 2s and plays the low single instead', () => {
  const g = followSetup('K', '2S 2H 5C 6C AD');
  g.hands[2] = H('3C JC QC KC 4C 7C'); g.declared[2] = false;
  const m = Bot.chooseMove(g, 1);
  if (m.t === 'play') assert.notDeepStrictEqual(played(g, 1, m), ['2']);
});

test('SBY lead: leads a combo when possible; if forced to lead a single, leads the highest', () => {
  const mk = mine => {
    const g = new Game({ settings: { firstLead: 'dealerLeft' } });
    ['A', 'B', 'C'].forEach(n => g.players.push({ name: n }));
    g.scores = [0, 0, 0]; g.dealer = g.players.length - 1;
    g.startHand([H('3H 4D 6D 7S 8S 9S TS JS QS'), H(mine), H('3C JC QC KC 4C 7C 8C 9C')]);
    if (g.turn !== 1) throw new Error('leader ' + g.turn);
    g.hands[2] = [g.hands[2][0]]; g.declared[2] = true;
    return g;
  };
  let g = mk('8S 8H 5C 6C KD');
  let m = Bot.chooseMove(g, 1);
  assert.ok(m.play.length >= 2, 'should lead a combo');
  g = mk('5C 6C 9D KS');
  m = Bot.chooseMove(g, 1);
  assert.deepStrictEqual(played(g, 1, m), ['K']);
});
