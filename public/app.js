(function () {
  'use strict';
  const $app = document.getElementById('app');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let ws, S = null, code = null, isHost = false, lastErr = '';
  let sel = new Set();            // selected card ids (to play)
  let burnMode = null;            // {opts:[..], play:[ids]}
  let burnSel = new Set();
  let showScores = false;
  let showLog = false;
  const pathCode = (location.pathname.match(/^\/r\/([A-Za-z]{4})/) || [])[1];
  const stored = k => localStorage.getItem('sby_' + k);
  const store = (k, v) => localStorage.setItem('sby_' + k, v);

  function toast(msg, ms = 3200) {
    const t = document.getElementById('toast'); t.textContent = msg; t.style.display = 'block';
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.style.display = 'none'; }, ms);
  }
  const handKey = st => (st && st.hand ? st.hand.map(c => c.id).slice().sort().join(',') + '#' + st.handNo : '');
  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      const c = code || pathCode;
      if (c && stored('tok_' + c.toUpperCase())) send({ t: 'join', code: c, token: stored('tok_' + c.toUpperCase()), name: stored('name') });
      render();
    };
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'joined') { code = m.code; store('tok_' + m.code, m.token); if (location.pathname !== '/r/' + m.code) history.replaceState(null, '', '/r/' + m.code); }
      else if (m.t === 'state') {
        const prevTurn = S && S.turn, prevHand = S && S.handNo;
        const prevKey = S ? handKey(S) : null;
        S = m.state; isHost = m.isHost; code = m.code;
        // Only leave the burn picker / clear the selection once our cards actually changed (play accepted)
        // or a new hand began. Other players' updates while we are choosing burns leave the picker alone.
        if (prevHand !== S.handNo || (prevKey !== null && prevKey !== handKey(S))) { burnMode = null; burnSel.clear(); sel.clear(); }
        else if (prevTurn !== S.turn && S.turn !== S.you) { burnMode = null; burnSel.clear(); }
        const ids = new Set((S.hand || []).map(c => c.id));
        sel = new Set([...sel].filter(id => ids.has(id)));
        if (S.turn === S.you && prevTurn !== S.you && navigator.vibrate) navigator.vibrate(60);
        render();
      } else if (m.t === 'error') {
        toast(m.error, 5000);
        // Stay where we are (e.g. in the burn picker) and redraw so the buttons match the in-memory state.
        if (S) render(); else { lastErr = m.error; render(); }
      }
    };
    ws.onclose = () => { setTimeout(connect, 1500); };
  }
  function send(m) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(m)); return true; } toast('Reconnecting…', 5000); return false; }
  // Send a play. Selections are only cleared when the server accepts it and the updated state arrives.
  function sendPlay(play, burns) {
    return send({ t: 'play', play, burns: burns || [] });
  }

  function cardHTML(c, cls = '') {
    if (c.rank === 'RJ' || c.rank === 'BJ') return `<div class="c joker ${c.rank === 'RJ' ? 'red' : ''} ${cls}" data-id="${c.id}"><span class="s">★</span>${c.rank === 'RJ' ? 'BIG' : 'SMALL'}<br>JOKER</div>`;
    const sym = { H: '♥', S: '♠', C: '♣', D: '♦' }[c.suit];
    return `<div class="c ${c.suit === 'H' || c.suit === 'D' ? 'red' : ''} ${cls}" data-id="${c.id}">${c.rank}<span class="s">${sym}</span></div>`;
  }
  const scoreCls = v => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  const fmt = v => (v > 0 ? '+' + v : '' + v);

  // ---------- screens ----------
  function renderHome() {
    const nm = esc(stored('name') || '');
    $app.innerHTML = `<div class="wrap">
      <h1>🃏 Shou Ba Yi</h1><div class="muted">The family climbing card game. 3–6 players, each on their own phone or laptop.</div>
      ${lastErr ? `<div class="card-panel" style="background:#5a1f1a">${esc(lastErr)}</div>` : ''}
      <div class="card-panel"><h2>Your name</h2><input id="nm" maxlength="16" placeholder="e.g. Peter" value="${nm}" autocomplete="nickname"></div>
      <div class="card-panel"><h2>Join a game</h2>
        <div class="row"><input id="cd" maxlength="4" placeholder="Room code" value="${esc(pathCode || '')}" style="text-transform:uppercase;letter-spacing:4px;font-weight:700"><button id="join" class="primary">Join</button></div></div>
      <div class="card-panel"><h2>Or host a new game</h2><button id="create" style="width:100%">Create a room</button>
        <div class="muted" style="margin-top:8px">You'll get a 4-letter code and a link to send the family.</div></div>
      ${rulesHTML()}</div>`;
    const name = () => { const v = document.getElementById('nm').value.trim(); if (!v) { toast('Enter your name first.'); return null; } store('name', v); return v; };
    document.getElementById('create').onclick = () => { const n = name(); if (n) send({ t: 'create', name: n }); };
    document.getElementById('join').onclick = () => {
      const n = name(); const c = document.getElementById('cd').value.trim().toUpperCase(); if (!n) return;
      if (c.length !== 4) return toast('Room codes are 4 letters.');
      lastErr = ''; send({ t: 'join', code: c, name: n, token: stored('tok_' + c) });
    };
  }

  function settingsHTML(editable) {
    const s = S.settings; const d = editable ? '' : 'disabled';
    return `<div class="setting"><label>Who leads the first trick</label><select data-k="firstLead" ${d}>
        <option value="dealerLeft" ${s.firstLead === 'dealerLeft' ? 'selected' : ''}>Left of dealer</option>
        <option value="fiveHearts" ${s.firstLead === 'fiveHearts' ? 'selected' : ''}>Holder of the 5♥</option></select></div>
      <div class="setting"><label>First lead must include the 5♥</label><input type="checkbox" data-k="mustLeadFiveHearts" ${s.mustLeadFiveHearts ? 'checked' : ''} ${d}></div>
      <div class="setting"><label>Decks for 6 players</label><select data-k="sixPlayerDecks" ${d}>
        <option value="1.75" ${s.sixPlayerDecks != 2 ? 'selected' : ''}>1¾ decks (93 cards)</option><option value="2" ${s.sixPlayerDecks == 2 ? 'selected' : ''}>2 decks (105 cards)</option></select></div>
      <div class="setting"><label>No score (casual play, no points)</label><input type="checkbox" data-k="noScore" ${s.noScore ? 'checked' : ''} ${d}></div>
      <div class="setting"><label>Auto-declare Shou Ba Yi at one card</label><input type="checkbox" data-k="autoDeclare" ${s.autoDeclare ? 'checked' : ''} ${d}></div>
      <div class="setting"><label>Runs with a low 2 can be led</label><input type="checkbox" data-k="leadRunsWithTwo" ${s.leadRunsWithTwo ? 'checked' : ''} ${d}></div>
      <div class="setting"><label>2s and jokers can be burned</label><input type="checkbox" data-k="burnJokersAndTwos" ${s.burnJokersAndTwos ? 'checked' : ''} ${d}></div>
      <div class="setting"><label>Beating a bomb with a higher quad may burn 2</label><input type="checkbox" data-k="quadOnBombBurn" ${s.quadOnBombBurn ? 'checked' : ''} ${d}></div>`;
  }
  function bindSettings() {
    $app.querySelectorAll('[data-k]').forEach(el => {
      el.onchange = () => {
        const k = el.dataset.k; let v = el.type === 'checkbox' ? el.checked : el.value;
        if (k === 'sixPlayerDecks') v = +v;
        send({ t: 'settings', settings: { [k]: v } });
      };
    });
  }

  function renderLobby() {
    const link = `${location.origin}/r/${code}`;
    const n = S.players.length;
    $app.innerHTML = `<div class="wrap">
      <h1>🃏 Shou Ba Yi</h1>
      <div class="card-panel" style="text-align:center"><div class="muted">Room code</div><div class="code">${code}</div>
        <div class="muted" style="word-break:break-all">${esc(link)}</div>
        <div class="row" style="margin-top:8px"><button id="copy" class="ghost">Copy invite link</button>${navigator.share ? '<button id="share" class="ghost">Share…</button>' : ''}</div></div>
      <div class="card-panel"><h2>Players (${n}/6)</h2><ul class="plist">
        ${S.players.map((p, i) => `<li><span>${esc(p.name)}${i === S.you ? ' (you)' : ''}${i === 0 ? ' 👑' : ''}${p.isBot ? ' 🤖' : ''}${!p.isBot && !p.connected ? ' <span class="badge off">offline</span>' : ''}</span>
          ${isHost && i !== 0 ? `<button class="small danger" data-rm="${i}">Remove</button>` : ''}</li>`).join('')}
        </ul>
        ${isHost ? `<div class="row" style="margin-top:10px"><button id="bot" class="ghost" ${n >= 6 ? 'disabled' : ''}>+ Add a bot</button></div>` : ''}
        <div class="muted" style="margin-top:8px">${n < 3 ? `Need ${3 - n} more player${3 - n > 1 ? 's' : ''}.` : `${S.decks} deck${S.decks > 1 ? 's' : ''} will be used.`}</div></div>
      <div class="card-panel"><h2>Table rules ${isHost ? '' : '<span class="muted">(host sets these)</span>'}</h2>${settingsHTML(isHost)}</div>
      ${isHost ? `<button id="start" class="primary" style="width:100%;padding:16px" ${n < 3 ? 'disabled' : ''}>Start game</button>` : '<div class="status">Waiting for the host to start…</div>'}
      ${rulesHTML()}</div>`;
    document.getElementById('copy').onclick = () => { navigator.clipboard.writeText(link).then(() => toast('Link copied!'), () => prompt('Copy this link', link)); };
    const sh = document.getElementById('share'); if (sh) sh.onclick = () => navigator.share({ title: 'Shou Ba Yi', text: `Join my Shou Ba Yi game! Code ${code}`, url: link }).catch(() => {});
    if (isHost) {
      document.getElementById('bot').onclick = () => send({ t: 'addBot' });
      document.getElementById('start').onclick = () => send({ t: 'start' });
      $app.querySelectorAll('[data-rm]').forEach(b => { b.onclick = () => send({ t: 'remove', seat: +b.dataset.rm }); });
      bindSettings();
    }
  }

  function currentHint() {
    const myTurn = S.phase === 'playing' && S.turn === S.you;
    if (!myTurn || !S.ctx) return { text: '', ok: false };
    if (burnMode) {
      const need = burnMode.opts.filter(x => x > 0)[0];
      if (burnSel.size === need) {
        // Check the chosen burns against the rules so an illegal choice is explained inline and Confirm stays disabled.
        const vb = SBY.validatePlay(S.hand, burnMode.play, [...burnSel], S.ctx);
        if (!vb.ok) return { text: vb.error, ok: false, warn: true };
        return { text: `${SBY.describe(vb.combo)} + ${need} burn card${need > 1 ? 's' : ''}. Tap Confirm.`, ok: true, warn: true };
      }
      return { text: `Tap ${need} burn card${need > 1 ? 's' : ''} (orange), then Confirm. ${burnSel.size}/${need} chosen.`, ok: false, warn: true };
    }
    if (!sel.size) return { text: S.ctx.isLead ? 'You lead: tap cards, then Play.' : `Beat the ${SBY.describe(S.trick.top.combo)} or pass.`, ok: false };
    let picked = [...sel];
    // Allow selecting a combination together with its burn cards (e.g. four of a kind + 2 burners).
    const sp = SBY.splitSelection(S.hand, picked, S.ctx);
    if (sp) {
      const v2 = SBY.validatePlay(S.hand, sp.play, sp.burns, S.ctx);
      if (v2.ok) return { text: `${SBY.describe(v2.combo)} + ${sp.burns.length} burn card${sp.burns.length > 1 ? 's' : ''}`, ok: true, split: sp };
      return { text: v2.error, ok: false, warn: true };
    }
    const v = SBY.validatePlay(S.hand, picked, [], S.ctx);
    if (v.ok) return { text: `${SBY.describe(v.combo)}${v.combo.type === 'quad' && !S.ctx.isLead && S.trick.top.combo.type !== 'quad' ? ' — BOMB!' : ''}`, ok: true };
    if (v.needBurns) return { text: `${SBY.describe(SBY.classify(selCards()))}: needs ${v.needBurns.filter(x => x > 0)[0]} burn card(s) next.`, ok: true, needBurns: v.needBurns };
    const optional = SBY.classify(selCards());
    return { text: v.error, ok: false, warn: true, combo: optional };
  }
  const selCards = () => S.hand.filter(c => sel.has(c.id));

  function renderGame() {
    const n = S.players.length; const me = S.you;
    const myTurn = S.phase === 'playing' && S.turn === me;
    const turnName = S.turn >= 0 ? S.players[S.turn].name : '';
    const seats = S.players.map((p, i) => `<div class="seat ${i === S.turn ? 'turn' : ''} ${i === me ? 'me' : ''}">
        <div class="nm">${esc(p.name)}${i === me ? ' (you)' : ''}${p.isBot ? ' 🤖' : ''}</div>
        <div class="seatrow"><div class="cnt ${S.counts[i] <= 1 ? 'low' : ''}" title="${S.counts[i]} card${S.counts[i] === 1 ? '' : 's'}" aria-label="${S.counts[i]} cards"><span class="cnticon">🂠</span><b>${S.counts[i]}</b><span class="cntlbl">card${S.counts[i] === 1 ? '' : 's'}</span></div>
        <div class="meta">${S.settings.noScore ? '' : `<span class="score ${scoreCls(S.scores[i])}">${fmt(S.scores[i])}</span>`}
          ${S.declared[i] ? '<span class="badge sby">SHOU BA YI</span>' : ''}
          ${S.passed[i] && S.phase === 'playing' ? (S.autoPassed && S.autoPassed[i] ? '<span class="badge auto">auto-passed</span>' : '<span class="badge pass">boo yong</span>') : ''}
          ${i === S.dealer ? '<span class="badge deal">D</span>' : ''}
          ${!p.isBot && !p.connected ? '<span class="badge off">offline</span>' : ''}
          ${isHost && !p.isBot && i !== me && !p.connected ? `<button class="small ghost" data-ap="${i}">autopilot</button>` : ''}</div></div></div>`).join('');
    const t = S.trick;
    const plays = t && t.plays.length ? t.plays.map((pl, k) => `<div class="play ${k === t.plays.length - 1 ? 'top' : ''}"><div class="who">${esc(S.players[pl.seat].name)}${pl.bomb ? ' 💣' : ''}</div>
        <div class="cards">${pl.cards.map(c => cardHTML(c)).join('')}${pl.burns.map(c => cardHTML(c, 'burn')).join('')}</div></div>`).join('')
      : `<div class="muted" style="text-align:center;padding:30px 0">${t ? esc(S.players[t.leader].name) + ' to lead a new trick' : ''}</div>`;
    const status = S.phase === 'playing' ? (myTurn ? (S.ctx && S.ctx.isLead ? 'Your lead!' : 'Your turn!') : `${esc(turnName)}'s turn${t && !t.top ? ' to lead' : ''}`) : '';
    const h = currentHint();
    const canDeclare = S.phase === 'playing' && S.hand.length === 1 && !S.declared[me];
    let actions;
    const rd = S.redo;
    if (S.phase !== 'playing' || me < 0) actions = '';
    else if (burnMode) {
      const optional = burnMode.opts.includes(0);
      actions = `<button class="ghost" id="cancel">Cancel</button>${optional ? '<button id="noburn">Play, no burns</button>' : ''}<button class="primary" id="confirm" ${h.ok ? '' : 'disabled'}>Confirm</button>`;
    } else {
      actions = `${canDeclare ? '<button class="danger" id="declare">Shou Ba Yi!</button>' : ''}
        <button class="ghost" id="clear" ${sel.size ? '' : 'disabled'}>Clear</button>
        <button id="pass" ${myTurn && S.ctx && !S.ctx.isLead && !(rd && rd.pending) ? '' : 'disabled'}>Pass</button>
        <button class="primary" id="play" ${myTurn && h.ok && !(rd && rd.pending) ? '' : 'disabled'}>Play</button>`;
    }
    let redoBox = '';
    if (rd && S.phase === 'playing' && me >= 0) {
      if (rd.pending) {
        const approved = Object.values(rd.votes || {}).filter(Boolean).length;
        const need = S.players.length - 1;
        if (rd.seat === me) redoBox = `<div class="redo"><div>Waiting for other players to approve your redo... (${approved}/${need})</div></div>`;
        else if (rd.canVote) redoBox = `<div class="redo"><div><b>${esc(S.players[rd.seat].name)} requests a redo of their pass.</b></div>
            <div class="row" style="margin-top:8px"><button class="primary" id="redoYes">Approve</button><button class="danger" id="redoNo">Deny</button></div></div>`;
        else redoBox = `<div class="redo"><div>${esc(S.players[rd.seat].name)} requests a redo of their pass.</div><div class="muted">Waiting on the other players' votes… (${approved}/${need})</div></div>`;
      } else if (rd.canRequest) {
        redoBox = `<div class="redo"><span>You passed (boo yong).</span><button class="ghost" id="redoReq">Misclick — request redo</button></div>`;
      }
    }
    const handCls = c => burnMode ? (burnMode.play.includes(c.id) ? 'locked' : burnSel.has(c.id) ? 'bsel' : '') : (sel.has(c.id) ? 'sel' : '');
    $app.innerHTML = `<div class="wrap">
      <div class="topbar"><span>Room <b style="color:var(--gold)">${code}</b> · Hand ${S.handNo} · ${S.decks} decks</span>
        <span>${S.settings.noScore ? '' : '<button class="small ghost" id="sc">Scores</button>'} <button class="small ghost" id="lg">Log</button> ${isHost ? '<button class="small ghost" id="menu">Host</button>' : ''}</span></div>
      <div class="seats">${seats}</div>
      <div class="table"><div class="status ${myTurn ? 'mine' : ''}">${status}</div>${plays}</div>
      ${me >= 0 ? `<div class="hand" id="hand">${S.hand.map(c => cardHTML(c, handCls(c))).join('')}</div>
      <div class="hint ${h.warn ? 'warn' : ''}">${rd && rd.pending ? 'Waiting on redo vote.' : esc(h.text)}</div>
      ${redoBox}
      <div class="actions">${actions}</div>` : '<div class="status">Watching</div>'}
      <details class="card-panel"><summary>Game log</summary><div class="log">${S.log.slice().reverse().map(l => `<div>${esc(l.msg)}</div>`).join('')}</div></details>
      ${rulesHTML()}</div>
      ${showScores && !S.settings.noScore ? scoresOverlay() : ''}${S.phase === 'handOver' ? handOverOverlay() : ''}${showLog ? logOverlay() : ''}`;
    bindGame();
  }

  function scoreTable() {
    const P = S.players;
    return `<table class="sc"><tr><th>Hand</th>${P.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr>
      ${S.history.map((h, i) => `<tr><td>${i + 1}</td>${h.map(d => `<td class="${scoreCls(d)}">${fmt(d)}</td>`).join('')}</tr>`).join('')}
      <tr><th>Total</th>${S.scores.map(s => `<th class="${scoreCls(s)}">${fmt(s)}</th>`).join('')}</tr></table>
      <div class="muted" style="margin-top:6px">Totals always add up to 0 (check: ${S.scores.reduce((a, b) => a + b, 0)}).</div>`;
  }
  function scoresOverlay() {
    return `<div class="overlay" id="ov"><div class="card-panel"><h2>Scoreboard</h2>${scoreTable()}<button id="closeSc" style="width:100%;margin-top:10px">Close</button></div></div>`;
  }
  function handOverOverlay() {
    const r = S.lastResult; const P = S.players;
    const rows = P.map((p, i) => {
      const ns = S.settings.noScore;
      if (i === r.winner) return `<li><span>🏆 <b>${esc(p.name)}</b> went out</span>${ns ? '' : `<b class="pos">${fmt(r.deltas[i])}</b>`}</li>`;
      const d = r.detail[i];
      return `<li style="display:block"><div style="display:flex;justify-content:space-between"><span>${esc(p.name)} <span class="muted">${ns ? '' : esc(d.note)}</span></span>${ns ? '' : `<b class="${scoreCls(r.deltas[i])}">${fmt(r.deltas[i])}</b>`}</div>
        <div class="cards" style="margin-top:4px">${r.hands[i].map(c => cardHTML(c)).join('')}</div></li>`;
    }).join('');
    return `<div class="overlay"><div class="card-panel"><h2>Hand ${S.handNo} over</h2><ul class="plist">${rows}</ul>
      ${S.settings.noScore ? '' : `<h2>Running totals</h2>${scoreTable()}`}
      <div class="row" style="margin-top:12px">${S.you >= 0 ? '<button class="primary" id="next">Deal next hand</button>' : ''}<button class="ghost" id="holog">Game log</button>${isHost ? `<button class="ghost" id="newgame">${S.settings.noScore ? 'New game' : 'New game (reset scores)'}</button>` : ''}</div></div></div>`;
  }

  function logOverlay() {
    return `<div class="overlay logtop" id="logov"><div class="card-panel"><div class="loghead"><h2 style="margin:0">Game log</h2><button class="small" id="closeLog">Close</button></div>
      <div class="log big">${S.log.slice().reverse().map(l => `<div>${esc(l.msg)}</div>`).join('')}</div>
      <button id="closeLog2" class="primary" style="width:100%;margin-top:10px">${S.phase === 'handOver' ? 'Back to summary' : 'Close'}</button></div></div>`;
  }

  function bindGame() {
    const logBtn = document.getElementById('holog'); if (logBtn) logBtn.onclick = () => { showLog = true; render(); };
    ['closeLog', 'closeLog2'].forEach(id => { const el = document.getElementById(id); if (el) el.onclick = () => { showLog = false; render(); }; });
    const on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; };
    const hand = document.getElementById('hand');
    if (hand) hand.onclick = e => {
      const el = e.target.closest('.c'); if (!el) return; const id = el.dataset.id;
      if (burnMode) {
        if (burnMode.play.includes(id)) return;
        const need = burnMode.opts.filter(x => x > 0)[0];
        if (burnSel.has(id)) burnSel.delete(id); else if (burnSel.size < need) burnSel.add(id); else toast(`Only ${need} burn card${need > 1 ? 's' : ''}.`);
      } else { sel.has(id) ? sel.delete(id) : sel.add(id); }
      render();
    };
    on('clear', () => { sel.clear(); render(); });
    on('pass', () => { sel.clear(); send({ t: 'pass' }); });
    on('declare', () => send({ t: 'declare' }));
    on('redoReq', () => send({ t: 'redoRequest' }));
    on('redoYes', () => send({ t: 'redoVote', approve: true }));
    on('redoNo', () => send({ t: 'redoVote', approve: false }));
    on('play', () => {
      const h = currentHint();
      if (h.split) { sendPlay(h.split.play, h.split.burns); return; }
      if (h.needBurns) { burnMode = { opts: h.needBurns, play: [...sel] }; burnSel.clear(); return render(); }
      // Optional burns (higher quad on a quad lead): ask
      const v = SBY.validatePlay(S.hand, [...sel], [], S.ctx);
      if (v.ok) {
        const opts = SBY.burnOptions(v.combo, S.ctx);
        if (opts.includes(2) && S.hand.length - sel.size > 2) { burnMode = { opts, play: [...sel] }; burnSel.clear(); return render(); }
      }
      sendPlay([...sel], []);
    });
    on('cancel', () => { burnMode = null; burnSel.clear(); render(); });
    on('noburn', () => { if (!burnMode) return render(); sendPlay(burnMode.play, []); });
    on('confirm', () => {
      if (!burnMode) return render();               // stale button: redraw instead of throwing
      if (!currentHint().ok) return render();
      sendPlay(burnMode.play, [...burnSel]);
    });
    on('sc', () => { showScores = true; render(); });
    on('closeSc', () => { showScores = false; render(); });
    on('lg', () => { showLog = true; render(); });
    on('next', () => send({ t: 'next' }));
    on('newgame', () => { if (confirm('Reset all scores and go back to the lobby?')) send({ t: 'newGame' }); });
    on('menu', () => {
      const v = prompt('Host menu:\n1 = New game (reset scores, back to lobby)\n\nTip: tap "autopilot" on an offline player to let a bot play for them until they return.');
      if (v === '1' && confirm('Reset all scores and go back to the lobby?')) send({ t: 'newGame' });
    });
    $app.querySelectorAll('[data-ap]').forEach(b => { b.onclick = () => send({ t: 'autopilot', seat: +b.dataset.ap }); });
  }

  function rulesHTML() {
    return `<details class="card-panel rules"><summary>Quick rules</summary>
      <p><b>Goal:</b> get rid of all your cards first. Ranks: Big Joker › Small Joker › 2 › A › K … › 3. Suits don't matter.</p>
      <p><b>Plays:</b> single, pair, three of a kind (+1 burn card), four of a kind (+2 burns when leading), runs of 5+ singles, runs of 3+ pairs, runs of 2+ triples (+1 burn per triple). Follow with the same shape, but higher. Runs must be the same length and end higher. 2s only go low in a run (2-3-4-5-6); aces go high or low.</p>
      <p><b>Bombs:</b> four of a kind beats anything except a higher four of a kind (no burns when bombing).</p>
      <p><b>Leads:</b> no leading 2s or jokers unless the player on your left has declared Shou Ba Yi. If you only hold 2s/jokers, the lead passes left.</p>
      <p><b>Boo yong:</b> pass, and you're out until the next lead. Highest play takes the lead.</p>
      <p><b>Shou Ba Yi:</b> declared at one card. You can only go out from one card. Declared players lose nothing.</p>
      <p><b>Scoring:</b> 1 point per card left (Big Joker 10, Small Joker 5), doubled if you never played. The winner collects it all.</p></details>`;
  }

  function render() {
    if (!S) return renderHome();
    if (S.phase === 'lobby') return renderLobby();
    renderGame();
  }
  render(); connect();
})();
