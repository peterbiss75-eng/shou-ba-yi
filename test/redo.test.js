'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Game } = require('../game');

let uid = 0;
const C = s => ({ id: s + '#' + (uid++), rank: s.slice(0, -1), suit: s.slice(-1) });
const H = str => str.split(' ').map(C);
const idOf = (g, seat, rank) => g.hands[seat].find(c => c.rank === rank).id;

// Seat 0 leads 5H, seat 1 is next.
function setup(extra = []) {
  const g = new Game({ settings: { firstLead: 'fiveHearts' } });
  ['A', 'B', 'C', ...extra].forEach(n => g.players.push({ name: n }));
  g.scores = new Array(g.players.length).fill(0); g.dealer = g.players.length - 1;
  g.startHand([H('5H 9S KS'), H('6S 7S 8S'), H('3C 4C QC'), ...extra.map(() => H('3D 4D QD'))]);
  assert.strictEqual(g.turn, 0);
  assert.ok(g.play(0, [idOf(g, 0, '5')], []).ok);
  assert.strictEqual(g.turn, 1);
  return g;
}
const state = g => JSON.stringify({ hands: g.hands, passed: g.passed, trick: g.trick, turn: g.turn, declared: g.declared, log: g.log.filter(l => !/redo|undone/i.test(l.msg)) });

test('redo approved by all: pass undone, turn and state restored', () => {
  const g = setup();
  const before = state(g);
  assert.ok(g.pass(1).ok);
  assert.ok(g.passed[1]); assert.notStrictEqual(g.turn, 1);
  assert.ok(g.viewFor(1).redo.canRequest);
  assert.ok(!g.viewFor(0).redo.canRequest && !g.viewFor(2).redo.canRequest);
  assert.ok(g.requestRedo(1).ok);
  assert.ok(g.redoPending());
  assert.strictEqual(g.play(g.turn, [], []).error, 'Waiting on redo vote.');
  assert.strictEqual(g.pass(g.turn).error, 'Waiting on redo vote.');
  assert.ok(g.voteRedo(2, true).pending);
  const r = g.voteRedo(0, true);
  assert.ok(r.restored);
  assert.strictEqual(g.turn, 1);
  assert.ok(!g.passed[1]);
  assert.strictEqual(state(g), before);
  assert.strictEqual(g.lastPass, null);
  assert.ok(/B's pass was undone\./.test(g.log.at(-1).msg));
});

test('redo when the pass closed the trick: lead and trick restored', () => {
  const g = setup();
  assert.ok(g.pass(1).ok);
  const before = state(g);
  assert.ok(g.pass(2).ok); // closes trick, A leads again
  assert.strictEqual(g.turn, 0); assert.ok(!g.trick.top);
  assert.ok(g.requestRedo(2).ok);
  g.voteRedo(0, true); g.voteRedo(1, true);
  assert.strictEqual(state(g), before);
  assert.strictEqual(g.turn, 2); assert.ok(g.trick.top);
});

test('redo denied: pass stands, re-request rejected', () => {
  const g = setup();
  g.pass(1);
  const after = state(g); const turn = g.turn;
  g.requestRedo(1);
  const r = g.voteRedo(0, false);
  assert.ok(r.denied);
  assert.ok(!g.redoPending());
  assert.strictEqual(g.turn, turn); assert.ok(g.passed[1]);
  assert.strictEqual(state(g), after);
  assert.ok(/A denied B's redo request\./.test(g.log.at(-1).msg));
  assert.strictEqual(g.requestRedo(1).ok, false);
  assert.ok(!g.viewFor(1).redo.canRequest);
});

test('card play cannot be redone; lastPass cleared by later play or pass', () => {
  const g = setup();
  assert.ok(g.play(1, [idOf(g, 1, '6')], []).ok);
  assert.strictEqual(g.lastPass, null);
  assert.strictEqual(g.requestRedo(1).ok, false);
  g.pass(2);
  assert.strictEqual(g.lastPass.seat, 2);
  g.pass(0); // subsequent pass replaces
  assert.strictEqual(g.requestRedo(2).ok, false);
});

test('non-acting player cannot request; requester cannot vote; one request per pass', () => {
  const g = setup();
  g.pass(1);
  assert.strictEqual(g.requestRedo(0).ok, false);
  assert.strictEqual(g.requestRedo(2).ok, false);
  assert.ok(g.requestRedo(1).ok);
  assert.strictEqual(g.requestRedo(1).ok, false);
  assert.strictEqual(g.voteRedo(1, true).ok, false);
});

test('bots auto-approve so practice games work', () => {
  const g = setup();
  g.players[0].isBot = true; g.players[2].isBot = true;
  g.pass(1);
  const r = g.requestRedo(1);
  assert.ok(r.restored);
  assert.strictEqual(g.turn, 1);
});

test('new hand clears lastPass; snapshot survives JSON persistence', () => {
  const g = setup();
  g.pass(1); g.requestRedo(1);
  const g2 = Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
  assert.ok(g2.voteRedo(0, true).pending);
  assert.ok(g2.voteRedo(2, true).restored);
  assert.strictEqual(g2.turn, 1);
  g.startHand();
  assert.strictEqual(g.lastPass, null);
});
