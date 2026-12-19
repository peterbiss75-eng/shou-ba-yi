'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../public/engine');
const { Game } = require('../game');
const bot = require('../bot');

let uid = 0;
const C = s => (s === 'RJ' || s === 'BJ') ? { id: s, rank: s, suit: 'J' } : { id: s + '#' + (uid++), rank: s.slice(0, -1), suit: s.slice(-1) };
const H = str => str.split(' ').map(C);
const ids = cs => cs.map(c => c.id);
const lead = (o = {}) => Object.assign({ isLead: true, topCombo: null, trickLedQuad: false, leftDeclared: false, declared: false, settings: E.DEFAULT_SETTINGS }, o);
const follow = (cards, o = {}) => Object.assign({ isLead: false, topCombo: E.classify(cards), trickLedQuad: false, leftDeclared: false, declared: false, settings: E.DEFAULT_SETTINGS }, o);

// Game with fixed hands; seat 0 leads.
function mk(hands, settings) {
  const g = new Game({ settings });
  hands.forEach((_, i) => g.players.push({ name: 'P' + i, token: 't' + i }));
  g.startGame();
  g.startHand(hands.map(H));
  g.firstLead = false;
  g.newLead(0);
  return g;
}
const pick = (g, seat, ranks) => {
  const left = g.hands[seat].slice(); const out = [];
  for (const r of ranks) { const k = left.findIndex(c => c.rank === r); assert.ok(k >= 0, `seat ${seat} lacks ${r}`); out.push(left[k].id); left.splice(k, 1); }
  return out;
};

test('splitSelection: four of a kind + 2 burners selected together is split into play + burns', () => {
  const h = H('7S 7H 7C 7D 3S 9H KS 4D');
  const sp = E.splitSelection(h, ids(h.slice(0, 6)), lead());
  assert.ok(sp && sp.split);
  assert.deepStrictEqual(sp.play.map(id => h.find(c => c.id === id).rank), ['7', '7', '7', '7']);
  assert.strictEqual(sp.burns.length, 2);
  assert.ok(E.validatePlay(h, sp.play, sp.burns, lead()).ok);
});

test('splitSelection: three of a kind + 1 burn and triple runs + burns selected together', () => {
  const h = H('7S 7H 7C 3S 9H KS 8S 8H 8C');
  let sp = E.splitSelection(h, ids([h[0], h[1], h[2], h[3]]), lead());
  assert.ok(sp); assert.strictEqual(sp.play.length, 3); assert.strictEqual(sp.burns.length, 1);
  sp = E.splitSelection(h, ids([h[0], h[1], h[2], h[6], h[7], h[8], h[3], h[4]]), lead());
  assert.ok(sp, 'triple run 777888 + 2 burns'); assert.strictEqual(sp.play.length, 6); assert.strictEqual(sp.burns.length, 2);
  assert.strictEqual(E.classify(sp.play.map(id => h.find(c => c.id === id))).type, 'triplerun');
});

test('splitSelection: leaves real combinations and invalid selections alone', () => {
  const h = H('7S 7H 7C 7D 3S 9H KS 4D 5C 6C');
  assert.strictEqual(E.splitSelection(h, ids(h.slice(0, 4)), lead()), null, 'quad alone: UI asks for burns as before');
  assert.strictEqual(E.splitSelection(h, ids(h.slice(0, 5)), lead()), null, 'quad + 1 extra is not a valid split');
  const run = H('3S 4S 5S 6S 7S 9H');
  assert.strictEqual(E.splitSelection(run, ids(run.slice(0, 5)), lead()), null, 'a run is a combination itself');
  const pr = H('3S 3H 4S 4H 5S 5H');
  assert.strictEqual(E.splitSelection(pr, ids(pr), lead()), null, 'pair run is a combination itself');
});

test('splitSelection: bombing with a quad takes no burns, so quad + 2 extras is not split', () => {
  const h = H('9S 9H 9C 9D 3S 4H KS');
  assert.strictEqual(E.splitSelection(h, ids(h.slice(0, 6)), follow(H('KS'))), null);
  assert.strictEqual(E.splitSelection(h, ids(h.slice(0, 6)), follow(H('KS KH'))), null);
});

test('splitSelection: higher quad on a quad lead may include 2 burners', () => {
  const h = H('9S 9H 9C 9D 3S 4H KS');
  const sp = E.splitSelection(h, ids(h.slice(0, 6)), follow(H('7S 7H 7C 7D'), { trickLedQuad: true }));
  assert.ok(sp); assert.strictEqual(sp.burns.length, 2);
});

test('game: leading four of a kind + 2 burners sent as one list works', () => {
  const g = mk(['7S 7H 7C 7D 3S 9H KS 4D 5C', '8S 8H 8C 8D 3H 9S KS KH 4H', '5S 6S 6H JS JH QC QD AC 2C']);
  assert.strictEqual(g.turn, 0);
  const r = g.play(0, pick(g, 0, ['7', '7', '7', '7', '3', '9']), []);
  assert.ok(r.ok, r.error);
  assert.strictEqual(g.hands[0].length, 3);
  assert.strictEqual(g.trick.ledQuad, true);
  assert.strictEqual(g.trick.top.combo.type, 'quad');
  assert.strictEqual(g.trick.top.burns.length, 2);
  assert.match(g.log.at(-1).msg, /leads .*\(\+2 burns\)/);
  assert.strictEqual(g.turn, 1);
});

test('game: leading four of a kind with separate burns still works; without burns still rejected', () => {
  let g = mk(['7S 7H 7C 7D 3S 9H KS 4D 5C', '8S 8H 8C 8D 3H 9S KS KH 4H', '5S 6S 6H JS JH QC QD AC 2C']);
  assert.ok(!g.play(0, pick(g, 0, ['7', '7', '7', '7']), []).ok, 'lead needs 2 burns');
  assert.ok(g.play(0, pick(g, 0, ['7', '7', '7', '7']), pick(g, 0, ['3', '9'])).ok);
  assert.strictEqual(g.hands[0].length, 3);
});

test('game: burners may be a pair, two different ranks, 2s or jokers', () => {
  for (const burns of [['3', '3'], ['4', 'K'], ['2', 'RJ'], ['BJ', '5']]) {
    const g = mk(['7S 7H 7C 7D 3S 3H 4D KS 2C RJ BJ 5C', '8S 8H 8C 8D 3D 9S QS QH 4H 6D 6C 10S', '5S 6S 6H JS JH QC QD AC 9C 9D 10C 10H']);
    const r = g.play(0, pick(g, 0, ['7', '7', '7', '7', ...burns]), []);
    assert.ok(r.ok, burns.join(',') + ': ' + r.error);
    assert.strictEqual(g.trick.top.burns.length, 2);
  }
});

test('game: leading four 2s + burns is blocked until the left player declared Shou Ba Yi', () => {
  let g = mk(['2S 2H 2C 2D 3S 9H KS 4D 5C', '8S 8H 8C 8D 3H 9S KS KH 4H', '5S 6S 6H JS JH QC QD AC 2C']);
  let r = g.play(0, pick(g, 0, ['2', '2', '2', '2', '3', '9']), []);
  assert.ok(!r.ok); assert.match(r.error, /can't lead 2s/);
  g.declared[1] = true;
  r = g.play(0, pick(g, 0, ['2', '2', '2', '2', '3', '9']), []);
  assert.ok(r.ok, r.error);
});

test('game: quad + 2 burners cannot empty the hand (must get down to one card first)', () => {
  let g = mk(['7S 7H 7C 7D 3S 9H', '8S 8H 8C 8D 3H 9S KS KH 4H', '5S 6S 6H JS JH QC QD AC 2C']);
  let r = g.play(0, pick(g, 0, ['7', '7', '7', '7', '3', '9']), []);
  assert.ok(!r.ok); assert.match(r.error, /can't go out/);
  assert.strictEqual(g.hands[0].length, 6);
  // leaving exactly one card is fine and triggers Shou Ba Yi
  g = mk(['7S 7H 7C 7D 3S 9H KS', '8S 8H 8C 8D 3H 9S KS KH 4H', '5S 6S 6H JS JH QC QD AC 2C']);
  r = g.play(0, pick(g, 0, ['7', '7', '7', '7', '3', '9']), []);
  assert.ok(r.ok, r.error);
  assert.strictEqual(g.hands[0].length, 1);
  assert.strictEqual(g.declared[0], true);
});

test('game: following a quad lead with a higher quad + 2 burners (one list), or with no burns', () => {
  let g = mk(['7S 7H 7C 7D 3S 9H KS 4D 5C', '8S 8H 8C 8D 3H 9S KS KH 4H', '5S 6S 6H JS JH QC QD AC 2C']);
  assert.ok(g.play(0, pick(g, 0, ['7', '7', '7', '7']), pick(g, 0, ['3', '9'])).ok);
  assert.strictEqual(g.turn, 1);
  let r = g.play(1, pick(g, 1, ['8', '8', '8', '8', '3', '9']), []);
  assert.ok(r.ok, r.error);
  assert.strictEqual(g.hands[1].length, 3);
  assert.strictEqual(g.trick.top.burns.length, 2);
  assert.strictEqual(g.trick.top.bomb, false);

  g = mk(['7S 7H 7C 7D 3S 9H KS 4D 5C', '8S 8H 8C 8D 3H 9S KS KH 4H', '5S 6S 6H JS JH QC QD AC 2C']);
  assert.ok(g.play(0, pick(g, 0, ['7', '7', '7', '7']), pick(g, 0, ['3', '9'])).ok);
  r = g.play(1, pick(g, 1, ['8', '8', '8', '8']), []);
  assert.ok(r.ok, r.error);
  assert.strictEqual(g.hands[1].length, 5);

});

test('game: a lower four of a kind cannot follow a higher quad lead', () => {
  const g = mk(['KS KH KC KD 3S 9H QS 4D 5C', '8S 8H 8C 8D 3H 9S 6S 6H 4H', '5S 6D 6C JS JH QC QD AC 2C']);
  assert.ok(g.play(0, pick(g, 0, ['K', 'K', 'K', 'K']), pick(g, 0, ['3', '9'])).ok);
  const r = g.play(1, pick(g, 1, ['8', '8', '8', '8']), []);
  assert.ok(!r.ok);
});

test('game: bombing a non-quad lead with quad + 2 extras in one list is rejected (no burns when bombing)', () => {
  const g = mk(['KS 3S 9H QS 4D 5C 6D', '8S 8H 8C 8D 3H 9S 6S 6H 4H', '5S 6S 6C JS JH QC QD AC 2C']);
  assert.ok(g.play(0, pick(g, 0, ['K']), []).ok);
  let r = g.play(1, pick(g, 1, ['8', '8', '8', '8', '3', '9']), []);
  assert.ok(!r.ok);
  r = g.play(1, pick(g, 1, ['8', '8', '8', '8']), []);
  assert.ok(r.ok, r.error);
  assert.strictEqual(g.trick.top.bomb, true);
});

test('auto-pass: facing a quad lead, a player who cannot possibly hold a higher quad passes by count',
  () => {
    const g = mk(['7S 7H 7C 7D 3S 9H KS 4D 5C', '8S 3H 9S', '5S 6S 6H JS JH QC QD AC 2C']);
    assert.ok(g.play(0, pick(g, 0, ['7', '7', '7', '7']), pick(g, 0, ['3', '9'])).ok);
    assert.strictEqual(g.turn, 1);
    assert.strictEqual(g.mustAutoPass(1), true, '3 cards cannot make a four of a kind');
  });

test('bot: can lead a four of a kind with 2 burns, and answer one legally', () => {
  const g = mk(['7S 7H 7C 7D 3S 9H KS 4D 5C', '8S 8H 8C 8D 3H 9S KS KH 4H', '5S 6S 6H JS JH QC QD AC 2C']);
  g.players.forEach(p => { p.isBot = true; });
  // force the quad lead through the engine as a bot would send it
  const moves = [];
  const ctx = g.ctxFor(0);
  for (const p of E.legalPlays(g.hands[0], ctx)) moves.push(p);
  assert.ok(moves.some(m => m.combo.type === 'quad' && m.burns.length === 2), 'quad lead with 2 burns generated');
  assert.ok(g.play(0, pick(g, 0, ['7', '7', '7', '7', '3', '9']), []).ok);
  const m = bot.chooseMove(g, 1);
  assert.ok(m);
  const r = bot.applyMove(g, 1, m);
  assert.ok(r.ok, r.error);
});
