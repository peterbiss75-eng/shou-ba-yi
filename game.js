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
    this.autoPassed = [];
    this.autoPassHold = -1;
  }
  autoPassEligible(i) { const p = this.players[i]; return !!p && !p.isBot && !p.autopilot; }

  // Can a play of `need` cards be made from a hand of H without illegally emptying it?
  feasibleByCount(need, H, seat) {
    if (H > need) return true;
    if (need === 1 && H === 1) return true; // last single card: may declare (if needed) and go out
    return false;
  }

  // Auto-pass only when following is impossible by card count (ranks ignored).
  mustAutoPass(seat) {
    if (this.phase !== 'playing' || !this.trick || !this.trick.top) return false;
    if (!this.autoPassEligible(seat)) return false;
    const top = this.trick.top.combo;
    const H = this.hands[seat].length;
    const ctx = this.ctxFor(seat);
    const minBurn = combo => Math.min(...E.burnOptions(combo, ctx));
    const matchNeed = top.size + minBurn(top);
    const quad = { type: 'quad', len: 1, size: 4 };
    const bombNeed = 4 + (top.type === 'quad' ? minBurn(quad) : 0);
    return !this.feasibleByCount(matchNeed, H, seat) && !this.feasibleByCount(bombNeed, H, seat);
  }

  // True if the current turn should be auto-passed (and isn't held after a redo).
  autoPassCandidate() {
    if (this.phase !== 'playing' || this.redoPending()) return false;
    const s = this.turn;
    if (s < 0 || this.autoPassHold === s) return false;
    return this.mustAutoPass(s);
  }

  // Execute one pending auto-pass. Returns true if a pass happened. Server calls this after a delay.
  doAutoPass() {
    if (!this.autoPassCandidate()) return false;
    return this.pass(this.turn, true).ok;
  }

  // Immediate version (tests / simulations): chain auto-passes with no delay.
  runAutoPass() {
    for (let k = 0; k < 4 * this.n() + 4; k++) if (!this.doAutoPass()) return;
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
    this.lastPass = null;
    this.autoPassed = new Array(n).fill(false);
    this.autoPassHold = -1;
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
    if (this.redoPending()) return { ok: false, error: 'Waiting on redo vote.' };
    if (seat !== this.turn) return { ok: false, error: "It's not your turn." };
    const ctx = this.ctxFor(seat);
    playIds = playIds || []; burnIds = burnIds || [];
    if (!burnIds.length) {
      // Tolerate a client that sends the combination and its burn cards together in one list.
      const sp = E.splitSelection(this.hands[seat], playIds, ctx);
      if (sp) { playIds = sp.play; burnIds = sp.burns; }
    }
    const v = E.validatePlay(this.hands[seat], playIds, burnIds, ctx);
    if (!v.ok) return v;
    const used = new Set(playIds.concat(burnIds || []));
    this.lastPass = null;
    if (this.autoPassHold === seat) this.autoPassHold = -1;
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

  pass(seat, auto = false) {
    if (this.phase !== 'playing') return { ok: false, error: 'No hand in progress.' };
    if (this.redoPending()) return { ok: false, error: 'Waiting on redo vote.' };
    if (seat !== this.turn) return { ok: false, error: "It's not your turn." };
    if (!this.trick.top) return { ok: false, error: "You have the lead, so you can't pass." };
    const snapshot = this.snapshot();
    this.passed[seat] = true;
    this.addLog(auto ? `${this.name(seat)} auto-passed.` : `${this.name(seat)}: boo yong.`);
    this.autoPassed[seat] = !!auto;
    if (this.autoPassHold === seat) this.autoPassHold = -1;
    this.actionSeq = (this.actionSeq || 0) + 1;
    this.lastPass = { seat, actionId: this.actionSeq, snapshot, redoRequested: false, redoDenied: false };
    this.advance(seat);
    return { ok: true };
  }

  snapshot() {
    const o = {};
    for (const k of Game.SNAP_KEYS) o[k] = this[k] === undefined ? undefined : JSON.parse(JSON.stringify(this[k]));
    return o;
  }

  redoPending() { return !!(this.lastPass && this.lastPass.request); }

  // Only the player who made the most recent pass may ask to redo it, once.
  requestRedo(seat) {
    const lp = this.lastPass;
    if (this.phase !== 'playing') return { ok: false, error: 'No hand in progress.' };
    if (!lp) return { ok: false, error: 'There is no recent pass to redo.' };
    if (seat !== lp.seat) return { ok: false, error: 'Only the player who passed can request a redo.' };
    if (lp.request) return { ok: false, error: 'A redo request is already pending.' };
    if (lp.redoRequested) return { ok: false, error: lp.redoDenied ? 'That redo request was denied and cannot be asked again.' : 'Redo was already requested for that pass.' };
    lp.redoRequested = true;
    lp.request = { votes: {}, auto: [] };
    for (let i = 0; i < this.n(); i++) {
      if (i === seat) continue;
      const p = this.players[i];
      if (p.isBot || p.autopilot) { lp.request.votes[i] = true; lp.request.auto.push(i); }
    }
    this.addLog(`${this.name(seat)} requests a redo of their pass.`);
    lp.request.auto.forEach(i => this.addLog(`${this.name(i)} (bot) approves the redo.`));
    return this.settleRedo();
  }

  voteRedo(seat, approve) {
    const lp = this.lastPass;
    if (!lp || !lp.request) return { ok: false, error: 'No redo request is pending.' };
    if (seat === lp.seat) return { ok: false, error: 'You cannot vote on your own redo request.' };
    if (seat < 0 || seat >= this.n()) return { ok: false, error: 'Spectators cannot vote.' };
    if (seat in lp.request.votes) return { ok: false, error: 'You already voted.' };
    lp.request.votes[seat] = !!approve;
    if (!approve) {
      const who = this.name(lp.seat);
      lp.request = null; lp.redoDenied = true;
      this.addLog(`${this.name(seat)} denied ${who}'s redo request.`);
      return { ok: true, denied: true };
    }
    this.addLog(`${this.name(seat)} approves the redo.`);
    return this.settleRedo();
  }

  settleRedo() {
    const lp = this.lastPass;
    const others = [...Array(this.n()).keys()].filter(i => i !== lp.seat);
    if (!others.every(i => lp.request.votes[i] === true)) return { ok: true, pending: true };
    const who = this.name(lp.seat);
    for (const k of Game.SNAP_KEYS) this[k] = lp.snapshot[k] === undefined ? undefined : JSON.parse(JSON.stringify(lp.snapshot[k]));
    this.lastPass = null;
    this.autoPassHold = this.turn; // don't immediately auto-pass the restored turn again
    this.addLog(`${who}'s pass was undone.`);
    return { ok: true, restored: true };
  }

  // If a voter drops offline mid-vote, count them as approving so the table isn't stuck.
  autoApproveOffline() {
    const lp = this.lastPass;
    if (!lp || !lp.request) return false;
    let changed = false;
    for (let i = 0; i < this.n(); i++) {
      if (i === lp.seat || i in lp.request.votes) continue;
      if (this.players[i].connected === false) { lp.request.votes[i] = true; this.addLog(`${this.name(i)} is offline; counted as approving the redo.`); changed = true; }
    }
    if (changed) this.settleRedo();
    return changed;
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
        this.autoPassed.fill(false);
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
      counts: this.hands.map(h => h.length), declared: this.declared, passed: this.passed, playedAny: this.playedAny, autoPassed: this.autoPassed,
      trick: this.trick && { leader: this.trick.leader, ledQuad: this.trick.ledQuad, plays: this.trick.plays.slice(-6), top: this.trick.top },
      hand: seat >= 0 && this.hands[seat] ? this.hands[seat] : [],
      ctx: seat >= 0 && this.phase === 'playing' && seat === this.turn ? this.ctxFor(seat) : null,
      lastResult: this.lastResult,
      redo: this.redoView(seat),
    });
  }

  redoView(seat) {
    const lp = this.lastPass;
    if (!lp || this.phase !== 'playing') return null;
    const req = lp.request;
    return {
      seat: lp.seat, actionId: lp.actionId, denied: !!lp.redoDenied,
      canRequest: seat === lp.seat && !lp.redoRequested,
      pending: !!req,
      votes: req ? Object.assign({}, req.votes) : null,
      canVote: !!req && seat >= 0 && seat !== lp.seat && !(seat in req.votes),
    };
  }

  toJSON() {
    const o = Object.assign({}, this); delete o.rng; return o;
  }
  static fromJSON(o) { const g = new Game(); Object.assign(g, o); g.rng = Math.random; return g; }
}

Game.SNAP_KEYS = ['hands', 'declared', 'playedAny', 'passed', 'trick', 'turn', 'firstLead', 'leadOverride', 'phase', 'log', 'autoPassed'];

module.exports = { Game };
