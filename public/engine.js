// Shou Ba Yi rules engine. Shared by server (authoritative) and browser (UI hints only).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBY = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', 'BJ', 'RJ'];
  const VALUE = {}; RANKS.forEach((r, i) => { VALUE[r] = i + 3; }); // 3..17
  const SUITS = ['H', 'S', 'C', 'D']; // extra quarter-decks are added in the order S, C, D, H
  const SUIT_SYMBOL = { H: '♥', S: '♠', C: '♣', D: '♦', J: '' };
  // Position of a rank inside a run: A can be 1 (low) or 14 (high), 2 only low (=2)
  const SEQ_POS = { '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, J: 11, Q: 12, K: 13 };

  const DEFAULT_SETTINGS = {
    sixPlayerDecks: 1.75,         // 1.75 (one extra suit per player above 3) or 2 decks for 6 players
    firstLead: 'dealerLeft',      // 'dealerLeft' (family default) | 'fiveHearts' (written rules)
    noScore: false,               // casual play: no points tracked or shown
    mustLeadFiveHearts: false,    // first lead of a hand must include the 5 of hearts
    autoDeclare: true,            // auto-call Shou Ba Yi when a player reaches 1 card
    leadRunsWithTwo: true,        // a run/pair-run that contains a low 2 may be led
    burnJokersAndTwos: true,      // 2s and jokers may be used as burn cards
    quadOnBombBurn: false,        // after a bomb (quad on a non-quad lead), may the next higher quad burn 2?
  };

  function cardName(c) {
    if (c.rank === 'RJ') return 'Big Joker';
    if (c.rank === 'BJ') return 'Small Joker';
    return c.rank + SUIT_SYMBOL[c.suit];
  }
  function points(c) { return c.rank === 'RJ' ? 10 : c.rank === 'BJ' ? 5 : 1; }
  function isHigh(c) { return c.rank === '2' || c.rank === 'BJ' || c.rank === 'RJ'; }
  function sortCards(cards) {
    const so = { S: 0, H: 1, C: 2, D: 3, J: 4 };
    return cards.slice().sort((a, b) => VALUE[a.rank] - VALUE[b.rank] || so[a.suit] - so[b.suit] || (a.id < b.id ? -1 : 1));
  }

  function decksFor(n, settings) {
    settings = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    // One full suit (a quarter deck) added for every player above 3.
    if (n <= 3) return 1;
    if (n === 6 && settings.sixPlayerDecks == 2) return 2;
    return 1 + 0.25 * (n - 3);
  }

  // Build the deck: N quarter-decks (each one full 13-card suit), exactly 2 jokers, exactly one 5 of hearts.
  function buildDeck(numPlayers, settings) {
    const quarters = Math.round(decksFor(numPlayers, settings) * 4);
    const order = [];
    for (let q = 0; q < quarters; q++) order.push(['H', 'S', 'C', 'D', 'S', 'C', 'D', 'H', 'S', 'C', 'D', 'H'][q]);
    const deck = []; const seen = {};
    let fiveHearts = false;
    for (const suit of order) {
      seen[suit] = (seen[suit] || 0) + 1;
      for (const rank of RANKS.slice(0, 13)) {
        if (rank === '5' && suit === 'H') { if (fiveHearts) continue; fiveHearts = true; }
        deck.push({ id: rank + suit + seen[suit], rank, suit });
      }
    }
    deck.push({ id: 'BJ', rank: 'BJ', suit: 'J' });
    deck.push({ id: 'RJ', rank: 'RJ', suit: 'J' });
    return deck;
  }

  function shuffle(arr, rng) {
    rng = rng || Math.random;
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // Deal all cards one at a time starting with the player to the dealer's left.
  function deal(deck, n, dealer) {
    const hands = Array.from({ length: n }, () => []);
    deck.forEach((c, i) => hands[(dealer + 1 + i) % n].push(c));
    return hands.map(sortCards);
  }

  // Check that a list of grouped ranks forms consecutive run positions.
  // Returns the top position (for comparison) or null. Ace may be low (1) or high (14); 2 is low only.
  function seqTop(ranks) {
    if (ranks.some(r => r === 'BJ' || r === 'RJ')) return null;
    const hasA = ranks.includes('A');
    const tryPos = (aPos) => {
      const pos = ranks.map(r => (r === 'A' ? aPos : SEQ_POS[r])).sort((a, b) => a - b);
      for (let i = 1; i < pos.length; i++) if (pos[i] !== pos[i - 1] + 1) return null;
      return pos[pos.length - 1];
    };
    if (!hasA) return tryPos(0);
    const hi = tryPos(14); if (hi !== null) return hi;
    return tryPos(1);
  }

  // Classify a set of played cards (excluding burns). Returns null if not a legal structure.
  // {type, len (number of rank groups), size (cards), top (comparison value)}
  function classify(cards) {
    const n = cards.length;
    if (!n) return null;
    const counts = {};
    cards.forEach(c => { counts[c.rank] = (counts[c.rank] || 0) + 1; });
    const ranks = Object.keys(counts);
    if (ranks.length === 1) {
      const r = ranks[0];
      if ((r === 'BJ' || r === 'RJ') && n > 1) return null; // only one of each joker anyway
      const type = { 1: 'single', 2: 'pair', 3: 'triple', 4: 'quad' }[n];
      if (!type) return null; // no 5 or 6 of a kind
      return { type, len: 1, size: n, top: VALUE[r], ranks: [r] };
    }
    const per = counts[ranks[0]];
    if (!ranks.every(r => counts[r] === per)) return null;
    const top = seqTop(ranks);
    if (top === null) return null;
    if (per === 1 && ranks.length >= 5) return { type: 'run', len: ranks.length, size: n, top, ranks };
    if (per === 2 && ranks.length >= 3) return { type: 'pairrun', len: ranks.length, size: n, top, ranks };
    if (per === 3 && ranks.length >= 2) return { type: 'triplerun', len: ranks.length, size: n, top, ranks };
    return null;
  }

  const TYPE_LABEL = { single: 'single', pair: 'pair', triple: 'three of a kind', quad: 'four of a kind', run: 'run', pairrun: 'pair run', triplerun: 'triple run' };
  function describe(combo) {
    if (!combo) return '';
    if (combo.type === 'run' || combo.type === 'pairrun' || combo.type === 'triplerun') return `${combo.len}-long ${TYPE_LABEL[combo.type]}`;
    return TYPE_LABEL[combo.type];
  }

  // Can `combo` be played on the current top play (`top` = {combo}), given trick context?
  function beats(combo, topCombo) {
    if (combo.type === 'quad') return topCombo.type !== 'quad' || combo.top > topCombo.top;
    return combo.type === topCombo.type && combo.len === topCombo.len && combo.top > topCombo.top;
  }

  // Allowed burn counts for this play. ctx: {isLead, topCombo, trickLedQuad, settings}
  function burnOptions(combo, ctx) {
    const s = Object.assign({}, DEFAULT_SETTINGS, ctx.settings || {});
    if (combo.type === 'triple') return [1];
    if (combo.type === 'triplerun') return [combo.len];
    if (combo.type === 'quad') {
      if (ctx.isLead) return [2];
      if (ctx.topCombo && ctx.topCombo.type === 'quad' && (ctx.trickLedQuad || s.quadOnBombBurn)) return [0, 2];
      return [0];
    }
    return [0];
  }

  // Full validation. hand: array of cards; ctx: {isLead, topCombo, trickLedQuad, leftDeclared, declared, settings, mustInclude5H}
  // Returns {ok:true, combo} or {ok:false, error}
  function validatePlay(hand, playIds, burnIds, ctx) {
    const s = Object.assign({}, DEFAULT_SETTINGS, ctx.settings || {});
    playIds = playIds || []; burnIds = burnIds || [];
    const all = playIds.concat(burnIds);
    if (new Set(all).size !== all.length) return { ok: false, error: 'A card was selected twice.' };
    const byId = {}; hand.forEach(c => { byId[c.id] = c; });
    if (!all.every(id => byId[id])) return { ok: false, error: "You don't hold those cards." };
    const cards = playIds.map(id => byId[id]);
    const burns = burnIds.map(id => byId[id]);
    const combo = classify(cards);
    if (!combo) return { ok: false, error: 'That is not a legal combination.' };
    if (ctx.isLead) {
      if (ctx.mustInclude5H && !cards.some(c => c.rank === '5' && c.suit === 'H')) return { ok: false, error: 'The first lead must include the 5♥.' };
      if (!ctx.leftDeclared) {
        const isSet = ['single', 'pair', 'triple', 'quad'].includes(combo.type);
        if (isSet && isHigh(cards[0])) return { ok: false, error: "You can't lead 2s or jokers until the player on your left has declared Shou Ba Yi." };
        if (!isSet && !s.leadRunsWithTwo && cards.some(c => c.rank === '2')) return { ok: false, error: "House setting: runs containing a 2 can't be led." };
      }
    } else {
      if (!ctx.topCombo) return { ok: false, error: 'No trick to follow.' };
      if (!beats(combo, ctx.topCombo)) {
        if (combo.type !== ctx.topCombo.type || combo.len !== ctx.topCombo.len) return { ok: false, error: `You must play a higher ${describe(ctx.topCombo)} (or a four of a kind).` };
        return { ok: false, error: 'That play is not higher than the current one.' };
      }
    }
    const opts = burnOptions(combo, ctx);
    if (!opts.includes(burns.length)) {
      const want = opts.filter(x => x > 0);
      if (!opts.includes(0)) return { ok: false, error: `This play needs ${opts[0]} burn card${opts[0] > 1 ? 's' : ''}.`, needBurns: opts };
      if (want.length && burns.length) return { ok: false, error: `Burn exactly ${want[0]} cards or none.`, needBurns: opts };
      return { ok: false, error: 'This play takes no burn cards.' };
    }
    if (!s.burnJokersAndTwos && burns.some(isHigh)) return { ok: false, error: "House setting: 2s and jokers can't be burned." };
    const remaining = hand.length - all.length;
    if (remaining === 0) {
      if (!(hand.length === 1 && combo.type === 'single')) return { ok: false, error: "You can't go out from 2 or more cards. Get down to one card first." };
      if (!ctx.declared) return { ok: false, error: 'Declare Shou Ba Yi before playing your last card.' };
    }
    return { ok: true, combo, cards, burns };
  }

  // Interpret a raw card selection (e.g. the UI sending four of a kind together with its 2 burn cards
  // in one list, with no separate burns). If the selection is not itself a legal combination but is a
  // legal combination plus exactly the burn cards that play requires/allows, split it into play + burns.
  // Returns {play, burns, split:true} or null if no (unique) split applies.
  function splitSelection(hand, ids, ctx) {
    ids = ids || [];
    if (new Set(ids).size !== ids.length) return null;
    const byId = {}; hand.forEach(c => { byId[c.id] = c; });
    if (!ids.every(id => byId[id])) return null;
    const cards = ids.map(id => byId[id]);
    if (classify(cards)) return null; // already a combination on its own
    const opts = new Map();
    for (const cand of candidatePlays(cards)) {
      const combo = classify(cand);
      if (!combo) continue;
      const playIds = cand.map(c => c.id);
      const inPlay = new Set(playIds);
      const burns = ids.filter(id => !inPlay.has(id));
      if (!burns.length) continue;
      const allowed = burnOptions(combo, ctx);
      if (!allowed.includes(burns.length)) continue;
      const key = combo.type + '|' + combo.top + '|' + playIds.slice().sort().join(',');
      if (!opts.has(key)) opts.set(key, { play: playIds, burns, combo });
    }
    const list = [...opts.values()];
    if (!list.length) return null;
    // Prefer a split that is actually legal; otherwise return the first so the caller can show its error.
    const legal = list.filter(o => validatePlay(hand, o.play, o.burns, ctx).ok);
    const pick = legal.length ? legal : list;
    const kinds = new Set(pick.map(o => o.combo.type + '|' + o.combo.top));
    if (kinds.size > 1) return null;
    return { play: pick[0].play, burns: pick[0].burns, split: true };
  }

  // True if every card is a 2 or joker (used for "lead passes left").
  function onlyHigh(hand) { return hand.length > 0 && hand.every(isHigh); }

  // ---- Move generation (bots, tests, hints) ----
  function groupByRank(hand) {
    const g = {}; hand.forEach(c => { (g[c.rank] = g[c.rank] || []).push(c); });
    return g;
  }
  // Run position sequences: lists of ranks from low to high, ace low is 'A' at position 1.
  const RUN_ORDER = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  function candidatePlays(hand, filter) {
    const g = groupByRank(hand);
    const out = [];
    for (const r of RANKS) {
      const cs = g[r] || [];
      for (let k = 1; k <= Math.min(4, cs.length); k++) {
        if (k > 1 && (r === 'BJ' || r === 'RJ')) break;
        out.push(cs.slice(0, k));
      }
    }
    for (const per of [1, 2, 3]) {
      const minLen = { 1: 5, 2: 3, 3: 2 }[per];
      for (let start = 0; start < RUN_ORDER.length; start++) {
        const seq = [];
        for (let i = start; i < RUN_ORDER.length; i++) {
          const r = RUN_ORDER[i];
          if (i > start && r === 'A' && seq.includes('A')) break;
          if (r === '2' && i !== start && !(i === 1 && start === 0)) break; // 2 only as the low end
          const cs = g[r] || [];
          if (cs.length < per) break;
          seq.push(r);
          if (seq.length >= minLen) out.push(seq.flatMap(x => (g[x]).slice(0, per)));
        }
      }
    }
    return filter ? out.filter(filter) : out;
  }
  function legalPlays(hand, ctx) {
    const res = [];
    const seen = new Set();
    for (const cards of candidatePlays(hand)) {
      const combo = classify(cards);
      if (!combo) continue;
      const key = combo.type + combo.len + ':' + combo.top + ':' + cards.length;
      if (seen.has(key)) continue;
      const opts = burnOptions(combo, ctx);
      const ids = new Set(cards.map(c => c.id));
      const rest = sortCards(hand.filter(c => !ids.has(c.id)));
      for (const nb of opts) {
        const burns = rest.slice(0, nb).map(c => c.id);
        const v = validatePlay(hand, cards.map(c => c.id), burns, ctx);
        if (v.ok) { res.push({ play: cards.map(c => c.id), burns, combo }); seen.add(key); break; }
      }
    }
    return res;
  }

  // Scoring. hands: arrays of remaining cards; playedAny[i]; declared[i]; winner index.
  function scoreHand(hands, playedAny, declared, winner) {
    const n = hands.length;
    const deltas = new Array(n).fill(0);
    const detail = [];
    for (let i = 0; i < n; i++) {
      if (i === winner) { detail.push(null); continue; }
      const base = hands[i].reduce((s, c) => s + points(c), 0);
      let pts = 0, note = '';
      if (declared[i]) { note = 'declared Shou Ba Yi'; }
      else { pts = playedAny[i] ? base : base * 2; note = playedAny[i] ? '' : 'played no cards: doubled'; }
      deltas[i] = pts ? -pts : 0; deltas[winner] += pts;
      detail.push({ base, pts, note });
    }
    return { deltas, detail };
  }

  return { RANKS, VALUE, SUITS, DEFAULT_SETTINGS, cardName, points, isHigh, sortCards, decksFor, buildDeck, shuffle, deal, seqTop, classify, describe, beats, burnOptions, validatePlay, onlyHigh, legalPlays, scoreHand, splitSelection };
});
