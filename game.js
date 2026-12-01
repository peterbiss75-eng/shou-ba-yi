// Authoritative game state for one room.
'use strict';
const E = require('./public/engine');

class Game {
  constructor(opts = {}) {
    this.settings = Object.assign({}, E.DEFAULT_SETTINGS, opts.settings || {});
    this.players = []; // {id, name, token, isBot}
    this.phase = 'lobby'; // lobby | playing | handOver
    this.scores = [];
    this.handNo = 0;
    this.dealer = -1;
    this.log = [];
    this.history = []; // per-hand score deltas
    this.rng = opts.rng || Math.random;
  }

  addLog(msg) { this.log.push({ t: Date.now(), msg }); if (this.log.length > 200) this.log.shift(); }
  name(i) { return this.players[i] ? this.players[i].name : '?'; }
  n() { return this.players.length; }
  left(i) { return (i + 1) % this.n(); }

  startGame() {
    if (this.n() < 3 || this.n() > 6) throw new Error('Shou Ba Yi needs 3 to 6 players.');
    this.scores = new Array(this.n()).fill(0);
    this.history = [];
    this.handNo = 0;
    this.dealer = Math.floor(this.rng() * this.n());
    this.startHand();
  }

  startHand(deckOverride) {
    const n = this.n();
    if (this.scores.length !== n) this.scores = new Array(n).fill(0);
    this.handNo++;
    this.dealer = (this.dealer + 1) % n;
    const deck = deckOverride || E.shuffle(E.buildDeck(n, this.settings), this.rng);
    this.hands = deckOverride && Array.isArray(deckOverride[0]) ? deckOverride.map(E.sortCards) : E.deal(deck, n, this.dealer);
    this.declared = new Array(n).fill(false);
    this.playedAny = new Array(n).fill(false);
    this.passed = new Array(n).fill(false);
    this.trick = null;
    this.lastResult = null;
    this.firstLead = true;
    this.phase = 'playing';
    let leader;
    if (this.settings.firstLead === 'dealerLeft') leader = this.left(this.dealer);
    else leader = this.hands.findIndex(h => h.some(c => c.rank === '5' && c.suit === 'H'));
    const total = this.hands.reduce((s, h) => s + h.length, 0);
    this.addLog(`Hand ${this.handNo}: ${this.name(this.dealer)} deals ${total} cards (${E.decksFor(n, this.settings)} decks).`);
    this.addLog(this.settings.firstLead === 'dealerLeft' ? `${this.name(leader)} (left of dealer) leads.` : `${this.name(leader)} has the 5♥ and leads.`);
    this.newLead(leader);
  }

  // Start a new trick led by `seat`; if they hold only 2s/jokers and the player to their left
  // hasn't declared, the lead passes left (repeat). If it would loop all the way round, the
  // original leader is allowed to lead anything.
  newLead(seat) {
    this.passed.fill(false);
    let s = seat;
    this.leadOverride = false;
    for (let k = 0; k < this.n(); k++) {
      if (E.onlyHigh(this.hands[s]) && !this.declared[this.left(s)]) {
        this.addLog(`${this.name(s)} holds only 2s/jokers and can't lead; the lead passes left.`);
        s = this.left(s);
      } else { this.leadOverride = false; break; }
      if (k === this.n() - 1) { s = seat; this.leadOverride = true; this.addLog(`Nobody can lead legally; ${this.name(s)} may lead anything.`); }
    }
    this.trick = { leader: s, plays: [], top: null, ledQuad: false };
    this.turn = s;
  }

  ctxFor(seat) {
    const isLead = !this.trick.top;
    return {
      isLead,
      topCombo: this.trick.top ? this.trick.top.combo : null,
      trickLedQuad: this.trick.ledQuad,
      leftDeclared: this.declared[this.left(seat)] || this.leadOverride,
      declared: this.declared[seat],
      mustInclude5H: isLead && this.firstLead && this.settings.mustLeadFiveHearts && this.settings.firstLead === 'fiveHearts' && this.hands[seat].some(c => c.rank === '5' && c.suit === 'H'),
      settings: this.settings,
    };
  }

  play(seat, playIds, burnIds) {
    if (this.phase !== 'playing') return { ok: false, error: 'No hand in progress.' };
    if (seat !== this.turn) return { ok: false, error: "It's not your turn." };
    const ctx = this.ctxFor(seat);
    const v = E.validatePlay(this.hands[seat], playIds, burnIds, ctx);
    if (!v.ok) return v;
    const used = new Set(playIds.concat(burnIds || []));
    this.hands[seat] = this.hands[seat].filter(c => !used.has(c.id));
    this.playedAny[seat] = true;
    const isBomb = !ctx.isLead && v.combo.type === 'quad' && ctx.topCombo.type !== 'quad';
    if (ctx.isLead && v.combo.type === 'quad') this.trick.ledQuad = true;
    const entry = { seat, cards: v.cards, burns: v.burns, combo: v.combo, bomb: isBomb };
    this.trick.plays.push(entry);
    this.trick.top = entry;
    this.firstLead = false;
    this.leadOverride = false;
    const what = v.cards.map(E.cardName).join(' ');
    this.addLog(`${this.name(seat)} ${ctx.isLead ? 'leads' : isBomb ? 'BOMBS with' : 'plays'} ${what}${v.burns.length ? ` (+${v.burns.length} burn${v.burns.length > 1 ? 's' : ''})` : ''}.`);
    const left = this.hands[seat].length;
    if (left === 0) return this.endHand(seat), { ok: true, handOver: true };
    if (left === 1 && this.settings.autoDeclare && !this.declared[seat]) this.declare(seat);
    this.advance(seat);
    return { ok: true };
  }

  pass(seat) {
    if (this.phase !== 'playing') return { ok: false, error: 'No hand in progress.' };
    if (seat !== this.turn) return { ok: false, error: "It's not your turn." };
    if (!this.trick.top) return { ok: false, error: "You have the lead, so you can't pass." };
    this.passed[seat] = true;
    this.addLog(`${this.name(seat)}: boo yong.`);
    this.advance(seat);
    return { ok: true };
  }

  declare(seat) {
    if (this.phase !== 'playing') return { ok: false, error: 'No hand in progress.' };
    if (this.declared[seat]) return { ok: false, error: 'Already declared.' };
    if (this.hands[seat].length !== 1) return { ok: false, error: 'You can only declare Shou Ba Yi with exactly one card.' };
    this.declared[seat] = true;
    this.addLog(`${this.name(seat)} declares SHOU BA YI!`);
    return { ok: true };
  }

  advance(from) {
    const n = this.n();
    const topSeat = this.trick.top.seat;
    let s = from;
    for (let k = 0; k < n; k++) {
      s = (s + 1) % n;
      if (s === topSeat) {
        this.addLog(`${this.name(s)} wins the trick and leads.`);
        this.newLead(s);
        return;
      }
      if (!this.passed[s]) { this.turn = s; return; }
    }
  }

  endHand(winner) {
    const r = E.scoreHand(this.hands, this.playedAny, this.declared, winner);
    if (this.settings.noScore) { r.deltas = r.deltas.map(() => 0); r.detail = r.detail.map(d => d && Object.assign({}, d, { pts: 0, note: '' })); }
    else { r.deltas.forEach((d, i) => { this.scores[i] += d; }); this.history.push(r.deltas); }
    this.lastResult = { winner, deltas: r.deltas, detail: r.detail, hands: this.hands.map(h => h.slice()) };
    this.phase = 'handOver';
    this.turn = -1;
    this.addLog(this.settings.noScore ? `${this.name(winner)} goes out and wins the hand!` : `${this.name(winner)} goes out and wins ${r.deltas[winner]} point${r.deltas[winner] === 1 ? '' : 's'}!`);
  }

  // State visible to one seat (hands hidden except your own; all hands revealed at hand end).
  viewFor(seat) {
    const n = this.n();
    const base = {
      phase: this.phase, settings: this.settings, handNo: this.handNo,
      players: this.players.map((p, i) => ({ name: p.name, isBot: !!p.isBot, connected: p.connected !== false, seat: i })),
      scores: this.scores, history: this.history, log: this.log.slice(-40), you: seat,
      decks: n >= 3 ? E.decksFor(n, this.settings) : null,
    };
    if (this.phase === 'lobby') return base;
    return Object.assign(base, {
      dealer: this.dealer, turn: this.turn,
      counts: this.hands.map(h => h.length), declared: this.declared, passed: this.passed, playedAny: this.playedAny,
      trick: this.trick && { leader: this.trick.leader, ledQuad: this.trick.ledQuad, plays: this.trick.plays.slice(-6), top: this.trick.top },
      hand: seat >= 0 && this.hands[seat] ? this.hands[seat] : [],
      ctx: seat >= 0 && this.phase === 'playing' && seat === this.turn ? this.ctxFor(seat) : null,
      lastResult: this.lastResult,
    });
  }

  toJSON() {
    const o = Object.assign({}, this); delete o.rng; return o;
  }
  static fromJSON(o) { const g = new Game(); Object.assign(g, o); g.rng = Math.random; return g; }
}

module.exports = { Game };
