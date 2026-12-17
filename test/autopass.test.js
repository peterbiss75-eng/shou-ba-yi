'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Game } = require('../game');

let uid = 0;
const C = s => ({ id: s + '#' + (uid++), rank: s.slice(0, -1), suit: s.slice(-1) });
const H = str => str.split(' ').map(C);
const idOf = (g, seat, rank) => g.hands[seat].find(c => c.rank === rank).id;

// Seat 0 (A) leads. hands given per seat.
function setup(hands, settings = {}) {
  const g = new Game({ settings: Object.assign({ firstLead: 'fiveHearts' }, settings) });
  hands.forEach((_, i) => g.players.push({ name: 'ABC'[i] }));
  g.scores = new Array(hands.length).fill(0); g.dealer = hands.length - 1;
  g.startHand(hands);
  assert.strictEqual(g.turn, 0);
  return g;
}
// A leads triple 9s + burn 3
function leadTriple(g) {
  const ids = g.hands[0].filter(c => c.rank === '9').map(c => c.id);
  assert.ok(g.play(0, ids, [idOf(g, 0, '3')]).ok);
}

test('no toggle: autoPass flag is not sent to clients; always on for humans', () => {
  const g = new Game(); ['A', 'B', 'C'].forEach(n => g.players.push({ name: n, autoPass: false }));
  g.startGame();
  assert.ok(!('autoPass' in g.viewFor(0)));
  assert.strictEqual(g.setAutoPass, undefined);
});

test('2 cards facing a triple+burn: auto-pass fires and is marked', () => {
  const g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S'), H('KS KH KC KD 2C 7D')]);
  leadTriple(g);
  assert.ok(g.autoPassCandidate());
  g.runAutoPass();
  assert.ok(g.passed[1] && g.autoPassed[1]);
  assert.ok(g.log.some(l => l.msg === 'B auto-passed.'));
  assert.strictEqual(g.turn, 2);
});

test('2 cards facing a pair: auto-pass (pair needs 2, leaving 0)', () => {
  const g = setup([H('5H 9S 9H KS 3D 4C'), H('KS KC'), H('AS AH 2C 7D 8D')]);
  assert.ok(g.play(0, g.hands[0].filter(c => c.rank === '9').map(c => c.id), []).ok);
  assert.ok(g.autoPassCandidate()); g.runAutoPass();
  assert.ok(g.log.some(l => l.msg === 'B auto-passed.'));
});

test('3 cards facing a triple: auto-pass; 5 cards facing a triple: no auto-pass', () => {
  let g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S 7S'), H('KS KH KC KD 2C 7D')]);
  leadTriple(g); assert.ok(g.autoPassCandidate());
  g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S 7S 8C JD'), H('KS KH KC KD 2C 7D')]);
  leadTriple(g); assert.ok(!g.autoPassCandidate()); g.runAutoPass();
  assert.strictEqual(g.turn, 1);
});

test('5-run: H=5 no auto-pass (bomb possible by count), H=4 auto-pass', () => {
  const lead5 = g => { const ids = ['5', '6', '7', '8', '9'].map(r => g.hands[0].find(c => c.rank === r && c.id !== g.hands[0].find(x => x.rank === '5' && x.suit === 'H').id || r !== '5').id); return ids; };
  let g = setup([H('5H 5S 6S 7S 8S 9S KS'), H('3S 3H 4C JD QD'), H('AS AH 2C 7D KD')]);
  let ids = ['5S', '6S', '7S', '8S', '9S'].map(x => g.hands[0].find(c => c.id.startsWith(x)).id);
  assert.ok(g.play(0, ids, []).ok, 'lead run');
  assert.strictEqual(g.hands[1].length, 5);
  assert.ok(!g.autoPassCandidate(), 'H=5 vs 5-run');
  g = setup([H('5H 5S 6S 7S 8S 9S KS'), H('3S 3H 4C JD'), H('AS AH 2C 7D KD')]);
  ids = ['5S', '6S', '7S', '8S', '9S'].map(x => g.hands[0].find(c => c.id.startsWith(x)).id);
  assert.ok(g.play(0, ids, []).ok);
  assert.strictEqual(g.hands[1].length, 4);
  assert.ok(g.autoPassCandidate(), 'H=4 vs 5-run');
});

test('ranks ignored: enough cards but nothing beats it -> no auto-pass', () => {
  const g = setup([H('5H AS KC 3D 7S 8S'), H('4S 6S 7C'), H('KS KH 2C 7D')]);
  assert.ok(g.play(0, [idOf(g, 0, 'A')], []).ok); g.runAutoPass();
  assert.strictEqual(g.turn, 1); assert.ok(!g.passed[1]);
});

test('single card: facing a single -> no auto-pass (can declare and go out); facing a pair -> auto-pass', () => {
  let g = setup([H('5H 6S 7S 8S 9S KS'), H('3S'), H('KS KH 2C 7D')], { autoDeclare: false });
  assert.ok(g.play(0, [idOf(g, 0, '5')], []).ok);
  assert.ok(!g.autoPassCandidate());
  g = setup([H('5H 9S 9H KS 3D 4C'), H('AS'), H('KS KH 2C 7D 8D')]);
  assert.ok(g.play(0, g.hands[0].filter(c => c.rank === '9').map(c => c.id), []).ok);
  assert.ok(g.autoPassCandidate());
});

test('bots are not auto-passed', () => {
  const g = setup([H('5H 6S 7S'), H('KS'), H('KS KH 2C')]);
  assert.ok(!g.autoPassCandidate());
  g.players[1].isBot = true;
  assert.ok(g.play(0, [idOf(g, 0, '5')], []).ok);
  // B has 1 card vs single: could follow by count, fine; check eligibility directly
  assert.ok(!g.autoPassEligible(1));
});

test('chained auto-passes close the trick cleanly', () => {
  const g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S'), H('KS 2C')]);
  leadTriple(g); g.runAutoPass();
  assert.strictEqual(g.turn, 0); assert.ok(!g.trick.top);
  assert.ok(g.log.some(l => l.msg === 'B auto-passed.') && g.log.some(l => l.msg === 'C auto-passed.'));
});

test('auto-pass can be redone; restored turn is not auto-passed again', () => {
  const g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S'), H('KS KH KC KD 2C 7D')]);
  leadTriple(g); g.runAutoPass();
  assert.ok(g.autoPassed[1]);
  assert.ok(g.lastPass && g.lastPass.seat === 1);
  assert.ok(g.viewFor(1).redo.canRequest);
  g.requestRedo(1);
  assert.ok(g.redoPending());
  assert.ok(!g.autoPassCandidate(), 'paused during vote');
  g.voteRedo(0, true); g.voteRedo(2, true);
  assert.ok(!g.redoPending());
  assert.strictEqual(g.turn, 1); assert.ok(!g.passed[1]);
  g.runAutoPass();
  assert.strictEqual(g.turn, 1, 'no immediate re-auto-pass'); assert.ok(!g.passed[1]);
  assert.ok(g.pass(1).ok); g.runAutoPass();
});
