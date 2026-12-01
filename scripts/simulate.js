// Simulate full bot games end to end through the real Game engine and check invariants.
'use strict';
const { Game } = require('../game');
const Bot = require('../bot');
const E = require('../public/engine');

function runGame(nPlayers, hands, settings, verbose) {
  const g = new Game({ settings });
  for (let i = 0; i < nPlayers; i++) g.players.push({ name: 'Bot' + (i + 1), isBot: true });
  g.startGame();
  const total = E.buildDeck(nPlayers, g.settings).length;
  for (let h = 0; h < hands; h++) {
    let steps = 0;
    while (g.phase === 'playing') {
      const seat = g.turn;
      const m = Bot.chooseMove(g, seat);
      const r = Bot.applyMove(g, seat, m);
      if (!r.ok) throw new Error(`hand ${g.handNo}: bot move rejected: ${r.error} ${JSON.stringify(m)}`);
      if (++steps > 5000) throw new Error('hand did not finish');
      const held = g.hands.reduce((s, x) => s + x.length, 0);
      if (held > total) throw new Error('card count grew');
    }
    const sum = g.scores.reduce((a, b) => a + b, 0);
    if (sum !== 0) throw new Error('scores do not sum to zero');
    if (verbose) console.log(`hand ${g.handNo}: ${g.players[g.lastResult.winner].name} wins ${g.lastResult.deltas[g.lastResult.winner]} in ${steps} moves | totals ${g.scores.join(' ')}`);
    if (h < hands - 1) g.startHand();
  }
  return g;
}

if (require.main === module) {
  const g = runGame(4, 10, {}, true);
  console.log('\nSample log (last hand):'); g.log.slice(-15).forEach(l => console.log('  ' + l.msg));
  let games = 0;
  for (const n of [3, 4, 5, 6]) for (const s of [{}, { firstLead: 'fiveHearts', sixPlayerDecks: 2, autoDeclare: false, mustLeadFiveHearts: true }, { noScore: true }]) { for (let k = 0; k < 25; k++) runGame(n, 6, s); games++; }
  console.log(`\nStress: ${games * 25} games x 6 hands across 3-6 players and settings: OK`);
}
module.exports = { runGame };
