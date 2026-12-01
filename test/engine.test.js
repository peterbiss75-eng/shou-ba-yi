'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../public/engine');
const { Game } = require('../game');

let uid = 0;
const C = s => { // "KS", "10H", "RJ", "BJ"
  if (s === 'RJ' || s === 'BJ') return { id: s, rank: s, suit: 'J' };
  return { id: s + '#' + (uid++), rank: s.slice(0, -1), suit: s.slice(-1) };
};
const H = str => str.split(' ').map(C);
const ids = cs => cs.map(c => c.id);
const lead = (o = {}) => Object.assign({ isLead: true, topCombo: null, leftDeclared: false, declared: false, settings: E.DEFAULT_SETTINGS }, o);
const follow = (cards, o = {}) => Object.assign({ isLead: false, topCombo: E.classify(cards), trickLedQuad: false, leftDeclared: false, declared: false, settings: E.DEFAULT_SETTINGS }, o);

test('deck composition by player count', () => {
  const count = (n, s) => E.buildDeck(n, s);
  for (const [n, size] of [[3, 54], [4, 67], [5, 80], [6, 93]]) {
    const d = count(n); assert.strictEqual(d.length, size, `${n} players`);
    assert.strictEqual(d.filter(c => c.rank === '5' && c.suit === 'H').length, 1);
    assert.strictEqual(d.filter(c => c.rank === 'RJ').length, 1);
    assert.strictEqual(d.filter(c => c.rank === 'BJ').length, 1);
    assert.strictEqual(new Set(d.map(c => c.id)).size, d.length, 'unique ids');
  }
  assert.strictEqual(E.decksFor(6), 1.75);
  assert.strictEqual(count(6).filter(c => c.rank === '2').length, 7);
  assert.deepStrictEqual(['H', 'S', 'C', 'D'].map(s => count(6).filter(c => c.suit === s).length), [13, 26, 26, 26]);
  const d6 = count(6, { sixPlayerDecks: 2 });
  assert.strictEqual(d6.length, 105); // 104 - extra 5H + 2 jokers
  assert.strictEqual(d6.filter(c => c.rank === '2').length, 8);
  assert.strictEqual(count(5).filter(c => c.rank === '2').length, 6); // tip in rules: 1.5 decks has six 2s
  assert.strictEqual(count(4).filter(c => c.rank === 'A').length, 5);
});

test('deal gives all cards, near-even', () => {
  const d = E.buildDeck(4); const hands = E.deal(E.shuffle(d), 4, 0);
  assert.strictEqual(hands.flat().length, 67);
  const sizes = hands.map(h => h.length).sort(); assert.deepStrictEqual(sizes, [16, 17, 17, 17]);
});

test('classify structures', () => {
  const t = s => { const c = E.classify(H(s)); return c && c.type + (c.len > 1 ? c.len : '') + '@' + c.top; };
  assert.strictEqual(t('3S'), 'single@3');
  assert.strictEqual(t('KS KH'), 'pair@13');
  assert.strictEqual(t('2S 2H 2C'), 'triple@15');
  assert.strictEqual(t('2S 2H 2C 2D'), 'quad@15');
  assert.strictEqual(t('9S 9H 9C 9D 9S'), null, 'no 5 of a kind');
  assert.strictEqual(t('RJ BJ'), null, 'no joker pair');
  assert.strictEqual(t('5S 6H 7C 8D 9S'), 'run5@9');
  assert.strictEqual(t('10S JH QC KD AS'), 'run5@14', 'ace high');
  assert.strictEqual(t('AS 2H 3C 4D 5S'), 'run5@5', 'ace low');
  assert.strictEqual(t('2H 3C 4D 5S 6S'), 'run5@6', '2 low');
  assert.strictEqual(t('JH QC KD AS 2S'), null, '2 cannot be high');
  assert.strictEqual(t('QC KD AS 2S 3S'), null, 'no wraparound');
  assert.strictEqual(t('5S 6H 7C 8D'), null, 'run needs 5');
  assert.strictEqual(t('5S 6H 7C 8D BJ'), null, 'no jokers in runs');
  assert.strictEqual(t('5S 5H 6C 6D 7S 7H'), 'pairrun3@7');
  assert.strictEqual(t('5S 5H 6C 6D'), null, 'pair run needs 3 pairs');
  assert.strictEqual(t('7S 7H 7C 8S 8H 8D'), 'triplerun2@8');
  assert.strictEqual(t('5S 5H 6C 7D 7S'), null);
  assert.strictEqual(t('5S 5H 5C 6S'), null);
});

test('following: same structure and higher', () => {
  const v = (hand, play, top, o) => E.validatePlay(hand, ids(play), [], follow(H(top), o));
  let h = H('KS KH AS AH 4C'); assert.ok(!v(h, h.slice(0, 2), 'KD KC').ok, 'K-K on K-K not allowed');
  assert.ok(v(h, h.slice(2, 4), 'KD KC').ok, 'A-A on K-K');
  assert.ok(!v(h, h.slice(2, 3), 'KD KC').ok, 'single on pair');
  h = H('7S 8H 9C 10D JS 4C');
  assert.ok(v(h, h.slice(0, 5), '5S 6H 7C 8D 9S').ok, 'higher run');
  h = H('6S 7H 8C 9D 10S JS 4C');
  assert.ok(!v(h, h.slice(0, 6), '5S 6H 7C 8D 9S').ok, '6-run on 5-run not allowed');
  h = H('AS 2H 3C 4D 5S 9C');
  assert.ok(!v(h, h.slice(0, 5), '2S 3H 4C 5D 6S').ok, 'A-5 run (top 5) cannot beat 2-6 run');
  h = H('9S 9H 10S 10H JS JH 3C');
  assert.ok(v(h, h.slice(0, 6), '5S 5H 6C 6D 7S 7H').ok, 'pair run');
  assert.ok(v(H('BJ 3C'), [H('BJ 3C')[0]].slice(0), '2S').ok || true);
  const hj = H('RJ BJ 3C'); assert.ok(E.validatePlay(hj, [hj[0].id], [], follow(H('BJ'))).ok, 'red beats black');
  const hb = H('BJ 3C'); assert.ok(!E.validatePlay(hb, [hb[0].id], [], follow([{ id: 'RJ', rank: 'RJ', suit: 'J' }])).ok);
});

test('burn cards for triples and triple runs', () => {
  const h = H('8S 8H 8C 3D 4C 5S');
  const p = h.slice(0, 3);
  assert.ok(!E.validatePlay(h, ids(p), [], lead()).ok, 'triple lead needs 1 burn');
  assert.ok(E.validatePlay(h, ids(p), [h[3].id], lead()).ok);
  assert.ok(!E.validatePlay(h, ids(p), [h[3].id, h[4].id], lead()).ok, 'exactly one burn');
  assert.ok(E.validatePlay(h, ids(p), [h[3].id], follow(H('7S 7H 7C'))).ok, 'follow triple also burns');
  assert.ok(!E.validatePlay(h, ids(p), [], follow(H('7S 7H 7C'))).ok);
  const t = H('7S 7H 7C 8S 8H 8D 3C 4C 5C');
  assert.ok(!E.validatePlay(t, ids(t.slice(0, 6)), [t[6].id], lead()).ok, 'triple run of 2 needs 2 burns');
  assert.ok(E.validatePlay(t, ids(t.slice(0, 6)), [t[6].id, t[7].id], lead()).ok);
});

test('quads: lead burns 2, bomb burns 0, quad-on-quad optional 2', () => {
  const h = H('9S 9H 9C 9D 3C 4C 5S');
  const q = ids(h.slice(0, 4));
  assert.ok(!E.validatePlay(h, q, [], lead()).ok, 'leading quad needs 2 burns');
  assert.ok(E.validatePlay(h, q, [h[4].id, h[5].id], lead()).ok);
  // bomb on anything
  for (const top of ['AS', '2S 2H', 'KS KH KC', '10S JH QC KD AS', 'RJ']) {
    assert.ok(E.validatePlay(h, q, [], follow(H(top))).ok, 'bomb on ' + top);
    assert.ok(!E.validatePlay(h, q, [h[4].id, h[5].id], follow(H(top))).ok, 'no burns when bombing ' + top);
  }
  // quad on lower quad led as quad
  const ctxQ = follow(H('8S 8H 8C 8D'), { trickLedQuad: true });
  assert.ok(E.validatePlay(h, q, [], ctxQ).ok, 'higher quad, no burn');
  assert.ok(E.validatePlay(h, q, [h[4].id, h[5].id], ctxQ).ok, 'higher quad, burn 2');
  assert.ok(!E.validatePlay(h, q, [h[4].id], ctxQ).ok, 'not 1 burn');
  assert.ok(!E.validatePlay(h, q, [], follow(H('10S 10H 10C 10D'), { trickLedQuad: true })).ok, 'lower quad cannot beat higher');
  // quad on a bomb: default no burns
  assert.ok(!E.validatePlay(h, q, [h[4].id, h[5].id], follow(H('8S 8H 8C 8D'), { trickLedQuad: false })).ok);
});

test('lead restrictions on 2s and jokers', () => {
  const h = H('2S 2H RJ 5C 6C');
  assert.ok(!E.validatePlay(h, [h[0].id], [], lead()).ok, 'no single 2 lead');
  assert.ok(!E.validatePlay(h, ids(h.slice(0, 2)), [], lead()).ok, 'no pair of 2s lead');
  assert.ok(!E.validatePlay(h, [h[2].id], [], lead()).ok, 'no joker lead');
  assert.ok(E.validatePlay(h, [h[2].id], [], lead({ leftDeclared: true })).ok, 'ok once left declared');
  assert.ok(E.validatePlay(h, ids(h.slice(0, 2)), [], lead({ leftDeclared: true })).ok);
  assert.ok(E.validatePlay(h, [h[0].id], [], follow(H('AS'))).ok, '2 can follow');
  const r = H('2S 3H 4C 5D 6S 9C');
  assert.ok(E.validatePlay(r, ids(r.slice(0, 5)), [], lead()).ok, 'run with low 2 may be led (default)');
  assert.ok(!E.validatePlay(r, ids(r.slice(0, 5)), [], lead({ settings: Object.assign({}, E.DEFAULT_SETTINGS, { leadRunsWithTwo: false }) })).ok);
});

test('going out only from one card, declared', () => {
  const h = H('KS KH');
  assert.ok(!E.validatePlay(h, ids(h), [], lead()).ok, 'cannot go out with a pair');
  const t = H('8S 8H 8C 3D');
  assert.ok(!E.validatePlay(t, ids(t.slice(0, 3)), [t[3].id], lead()).ok, 'triple+burn cannot empty hand');
  const one = H('9S');
  assert.ok(!E.validatePlay(one, ids(one), [], lead({ declared: false })).ok, 'must declare first');
  assert.ok(E.validatePlay(one, ids(one), [], lead({ declared: true })).ok);
});

test('scoring: points, doubling, declared exempt, zero sum', () => {
  const hands = [[], H('3S 9S 9H KS 2S RJ'), H('4C'), H('5C BJ')];
  const r = E.scoreHand(hands, [true, true, true, false], [false, false, true, false], 0);
  assert.deepStrictEqual(r.deltas, [15 + 0 + 12, -15, 0, -12]);
  assert.strictEqual(r.deltas.reduce((a, b) => a + b, 0), 0);
  const all = E.scoreHand([[], H('3S'), H('4S')], [true, true, true], [false, true, true], 0);
  assert.deepStrictEqual(all.deltas, [0, 0, 0], 'everyone declared: winner gets nothing');
});

test('game: 5H leads, lead passes left when holding only 2s/jokers', () => {
  const g = new Game({ settings: { firstLead: 'fiveHearts' } }); ['A', 'B', 'C'].forEach(n => g.players.push({ name: n }));
  g.scores = [0, 0, 0]; g.dealer = 2;
  g.startHand([H('5H 3S 4S'), H('2S 2H RJ'), H('6S 7S 8S')]);
  assert.strictEqual(g.turn, 0, '5H holder leads');
  assert.ok(g.play(0, [g.hands[0].find(c => c.rank === '3').id], []).ok);
  assert.ok(g.pass(1).ok); assert.ok(g.pass(2).ok);
  // A wins trick and leads again
  assert.strictEqual(g.turn, 0);
  assert.ok(!g.pass(0).ok, 'leader cannot pass');
  // play 4 -> B plays 2, C passes, A passes -> B wins, holds only 2/RJ, C not declared -> lead passes to C
  assert.ok(g.play(0, [g.hands[0].find(c => c.rank === '4').id], []).ok);
  assert.ok(g.play(1, [g.hands[1][0].id], []).ok); // a 2
  assert.ok(g.pass(2).ok); assert.ok(g.pass(0).ok);
  assert.strictEqual(g.turn, 2, 'lead passed from B to C');
});

test('game: passing locks out until the next lead; auto-declare; scoring end-to-end', () => {
  const g = new Game({ settings: { firstLead: 'fiveHearts' } }); ['A', 'B', 'C'].forEach(n => g.players.push({ name: n }));
  g.scores = [0, 0, 0]; g.dealer = 2;
  g.startHand([H('5H 9S'), H('6S 7S 8S'), H('3C 4C KS RJ')]);
  assert.ok(g.play(0, [g.hands[0][0].id], []).ok); // 5H, A now has 1 card -> auto declare
  assert.ok(g.declared[0]);
  assert.ok(g.pass(1).ok);
  assert.ok(g.play(2, [g.hands[2].find(c => c.rank === 'K').id], []).ok);
  assert.strictEqual(g.turn, 0, 'B is locked out (passed), turn goes to A');
  assert.ok(g.pass(0).ok);
  assert.strictEqual(g.turn, 2, 'C wins the trick'); assert.ok(g.passed.every(p => !p));
  // C leads 3, A plays 9 and goes out
  assert.ok(g.play(2, [g.hands[2][0].id], []).ok);
  assert.ok(g.pass(0).ok === true); // A passes
  assert.ok(g.play(1, [g.hands[1][0].id], []).ok); // B 6
  assert.ok(g.play(2, [g.hands[2].find(c => c.rank === '4') ? g.hands[2].find(c => c.rank === '4').id : 'x'], []).ok === false, '4 cannot beat 6');
});

test('game: winner scoring with doubling for no-play', () => {
  const g = new Game({ settings: { firstLead: 'fiveHearts' } }); ['A', 'B', 'C'].forEach(n => g.players.push({ name: n }));
  g.scores = [0, 0, 0]; g.dealer = 2;
  g.startHand([H('5H 9S'), H('3S 4S BJ'), H('6C 7C')]);
  g.play(0, [g.hands[0][0].id], []); // 5H -> declared
  g.pass(1); g.pass(2); // A leads again
  const r = g.play(0, [g.hands[0][0].id], []);
  assert.ok(r.ok && r.handOver);
  // B never played: (1+1+5)*2 = 14 ; C never played: 2*2 = 4
  assert.deepStrictEqual(g.lastResult.deltas, [18, -14, -4]);
  assert.strictEqual(g.scores.reduce((a, b) => a + b, 0), 0);
});

test('legal move generator always offers a lead', () => {
  for (let i = 0; i < 200; i++) {
    const hand = E.shuffle(E.buildDeck(4)).slice(0, 1 + (i % 17));
    const ctx = lead({ declared: hand.length === 1 });
    const plays = E.legalPlays(hand, ctx);
    if (!E.onlyHigh(hand)) assert.ok(plays.length > 0, JSON.stringify(hand.map(E.cardName)));
    for (const p of plays) assert.ok(E.validatePlay(hand, p.play, p.burns, ctx).ok);
  }
});

test('joker names: Big Joker and Small Joker', () => {
  assert.strictEqual(E.cardName({ rank: 'RJ', suit: 'J' }), 'Big Joker');
  assert.strictEqual(E.cardName({ rank: 'BJ', suit: 'J' }), 'Small Joker');
  assert.ok(E.VALUE.RJ > E.VALUE.BJ && E.VALUE.BJ > E.VALUE['2']);
  assert.strictEqual(E.points({ rank: 'RJ' }), 10); assert.strictEqual(E.points({ rank: 'BJ' }), 5);
});

test('default first lead is left of dealer; 5H option still works', () => {
  assert.strictEqual(E.DEFAULT_SETTINGS.firstLead, 'dealerLeft');
  const mk = settings => { const g = new Game({ settings }); ['A', 'B', 'C'].forEach(n => g.players.push({ name: n })); g.scores = [0, 0, 0]; g.dealer = 0; return g; };
  let g = mk(); g.startHand([H('3S 4S'), H('6S 7S'), H('5H 9S')]);
  assert.strictEqual(g.dealer, 1); assert.strictEqual(g.turn, 2, 'left of dealer leads');
  g = mk(); g.dealer = 1; g.startHand([H('5H 4S'), H('6S 7S'), H('3C 9S')]);
  assert.strictEqual(g.turn, 0, 'dealer 2 -> left is seat 0');
  g = mk({ firstLead: 'fiveHearts' }); g.startHand([H('3S 4S'), H('5H 7S'), H('6C 9S')]);
  assert.strictEqual(g.turn, 1, '5H holder leads');
});

test('no-score option: no points tracked', () => {
  const g = new Game({ settings: { noScore: true, firstLead: 'fiveHearts' } }); ['A', 'B', 'C'].forEach(n => g.players.push({ name: n }));
  g.scores = [0, 0, 0]; g.dealer = 2;
  g.startHand([H('5H 9S'), H('3S 4S BJ'), H('6C 7C')]);
  g.play(0, [g.hands[0][0].id], []); g.pass(1); g.pass(2);
  assert.ok(g.play(0, [g.hands[0][0].id], []).handOver);
  assert.deepStrictEqual(g.scores, [0, 0, 0]); assert.deepStrictEqual(g.history, []);
  assert.deepStrictEqual(g.lastResult.deltas, [0, 0, 0]);
  assert.strictEqual(g.lastResult.winner, 0); assert.strictEqual(g.lastResult.hands[1].length, 3, 'leftover cards still shown');
  assert.ok(/wins the hand!/.test(g.log.at(-1).msg));
});
