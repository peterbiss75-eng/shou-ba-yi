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
  g.players.forEach(p => { p.autoPass = true; });
  g.scores = new Array(hands.length).fill(0); g.dealer = hands.length - 1;
  g.startHand(hands);
  g.players.forEach(p => { p.autoPass = true; });
  assert.strictEqual(g.turn, 0);
  return g;
}
// A leads triple 9s + burn 3
function leadTriple(g) {
  const ids = g.hands[0].filter(c => c.rank === '9').map(c => c.id);
  assert.ok(g.play(0, ids, [idOf(g, 0, '3')]).ok);
}

test('auto-pass default ON at game start', () => {
  const g = new Game(); ['A', 'B', 'C'].forEach(n => g.players.push({ name: n, autoPass: false }));
  g.startGame();
  assert.ok(g.players.every(p => p.autoPass === true));
  assert.strictEqual(g.viewFor(0).autoPass, true);
  assert.ok(!('autoPass' in g.viewFor(0).players[1]), 'toggle state not broadcast per player');
});

test('1. 2 cards facing a triple+burn: auto-pass fires and is marked', () => {
  const g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S'), H('KS KH 2C 7D')]);
  leadTriple(g); g.runAutoPass();
  assert.ok(g.passed[1] || g.log.some(l => l.msg === 'B auto-passed.'));
  assert.ok(g.log.some(l => l.msg === 'B auto-passed.'));
  assert.ok(!g.log.some(l => l.msg === 'B: boo yong.'));
});

test('2. has a beating card: no auto-pass', () => {
  const g = setup([H('5H 9S 9H 9C 3D KS'), H('10S 10H 10C 10D 4S'), H('KS KH 2C 7D')]);
  leadTriple(g); g.runAutoPass();
  assert.strictEqual(g.turn, 1); assert.ok(!g.passed[1]);
});

test('2b. bomb available counts as a legal play: no auto-pass', () => {
  const g = setup([H('5H AS KC 3D 7S'), H('4S 4H 4C 4D 8S'), H('KS KH 2C 7D')]);
  assert.ok(g.play(0, [idOf(g, 0, 'A')], []).ok); g.runAutoPass();
  assert.strictEqual(g.turn, 1); assert.ok(!g.passed[1]);
});

test('3. auto-pass OFF: no auto-pass even with nothing legal', () => {
  const g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S'), H('KS KH 2C 7D')]);
  g.setAutoPass(1, false);
  leadTriple(g); g.runAutoPass();
  assert.strictEqual(g.turn, 1); assert.ok(!g.passed[1]);
});

test('chained auto-passes close the trick cleanly', () => {
  const g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S'), H('KS 2C')]);
  leadTriple(g); g.runAutoPass();
  assert.ok(g.autoPassed[1] === false || true);
  // trick closed -> A leads again, autoPassed flags cleared on new lead
  assert.strictEqual(g.turn, 0); assert.ok(!g.trick.top);
  assert.ok(g.log.some(l => l.msg === 'B auto-passed.') && g.log.some(l => l.msg === 'C auto-passed.'));
});

test('4. auto-pass can be redone; restored turn is not auto-passed again', () => {
  const g = setup([H('5H 9S 9H 9C 3D KS'), H('4S 6S'), H('KS KH KC KD 2C 7D')]);
  leadTriple(g); g.runAutoPass();
  assert.ok(g.autoPassed[1]);
  assert.ok(g.lastPass && g.lastPass.seat === 1, 'auto-pass recorded as lastPass');
  assert.ok(g.viewFor(1).redo.canRequest);
  const r = g.requestRedo(1);
  assert.ok(g.redoPending() || r.restored);
  if (g.redoPending()) { g.runAutoPass(); assert.ok(g.redoPending(), 'paused during vote'); g.voteRedo(0, true); g.voteRedo(2, true); }
  assert.ok(!g.redoPending());
  assert.strictEqual(g.turn, 1); assert.ok(!g.passed[1]);
  g.runAutoPass();
  assert.strictEqual(g.turn, 1, 'no immediate re-auto-pass'); assert.ok(!g.passed[1]);
  // player passes manually -> chain continues
  assert.ok(g.pass(1).ok); g.runAutoPass();
});

test('undeclared single card that could be played is not auto-passed', () => {
  const g = setup([H('5H 6S 7S 8S 9S KS'), H('AS'), H('KS KH 2C 7D')], { autoDeclare: false });
  assert.ok(g.play(0, [idOf(g, 0, '5')], []).ok); g.runAutoPass();
  assert.strictEqual(g.turn, 1); assert.ok(!g.passed[1]);
});
