/* decay — wallet transactions placed on the plate's own parts.
   Every call goes through Wallet (wallet.js) and its status line is shown verbatim.
   Account reads come from Me: account, chain, balances, slot, Lens userView per epoch and side, own bonds. */
'use strict';
const TxUI = (() => {
  const HOUR = 3600000, ELYSIUM_ID = 99901;
  const SIDES = ['DECAY', 'TREND'], SIDE_CLS = ['decay', 'trend'];
  const big = v => { try { return BigInt(v ?? 0); } catch (_) { return 0n; } };
  const u6 = v => Number(big(v)) / 1e6;
  const u18 = v => Number(big(v)) / 1e18;
  const usd = v => F.usd(u6(v));
  const dcy = v => F.int(Math.round(u18(v)));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const live = ep => ep && ['RUNNING', 'UNMATCHED'].includes(ep.phase);
  const bondRaw = () => big(Adapter.policy('marketBond'));
  const holdRaw = () => big(Adapter.policy('slotThreshold'));
  const marketOf = ep => DATA.epochs?.markets?.find(row => row.marketId === ep.marketId);
  const plateOf = row => row && MARKETS.find(m => Adapter.index(m) === row.index);
  const me = () => (Wallet.account && typeof Me !== 'undefined' ? Me : null);
  const tokenWaiting = acct => acct?.decayLinked == null ? Adapter.tokenWaiting() : !acct.decayLinked;
  const firstMiss = (ep, now = Date.now()) => ep.stamps.findIndex((s, i) => !s && now > ep.t0 + i * DAY + 2 * HOUR);
  // until the first account read lands, account values are unknown, not zero
  const READING = 'Reading from Elysium…', READ_FAIL = 'Elysium did not answer. Trying again.';
  const waitText = acct => acct.failed ? READ_FAIL : READING;
  const units18 = raw => { const v = big(raw).toString().padStart(19, '0'), f = v.slice(-18).replace(/0+$/, ''); return v.slice(0, -18) + (f ? '.' + f : ''); };
  const hhmm = t => { const d = new Date(t); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };

  /* ---------- transaction bars: a button, its sockets (approve → call), the wallet's status line ---------- */
  const TX = new Map(), RUN = new Map(), SCOPE = new Map(), LAST = new Map();
  const STATE = text => !text ? 'idle' : /^Confirm in wallet/.test(text) ? 'wallet' : /^Transaction pending/.test(text) ? 'pending'
    : /^Transaction included/.test(text) ? 'done' : /rejected/i.test(text) ? 'rejected' : /reverted/i.test(text) ? 'reverted' : 'blocked';
  const busy = s => s.state === 'wallet' || s.state === 'pending';
  const stepState = (s, i, n) => {
    if (s.state === 'done') return 'done';
    if (s.state === 'idle' || !s.step) return '';
    if (i < s.step - 1) return 'done';
    if (i === s.step - 1) return busy(s) ? 'on' : s.state === 'blocked' ? '' : 'fail';
    return '';
  };
  const stepsHtml = (id, steps) => {
    const s = TX.get(id) || { state: 'idle', step: 0 };
    return steps.length > 1 ? `<ol class="tx-steps mono">${steps.map((name, i) => `<li data-s="${stepState(s, i, steps.length)}"><i></i>${esc(name)}</li>`).join('')}</ol>` : '';
  };
  function bar(id, o) {
    const s = TX.get(id) || { state: 'idle', text: '', step: 0 };
    RUN.set(id, o.run); if (o.scope) SCOPE.set(id, o.scope);
    return `<div class="tx ${o.cls || ''}" data-txid="${id}" data-state="${s.state}" data-steps="${esc((o.steps || []).join('|'))}" data-note="${esc(o.note || '')}">`
      + `<button class="${o.btn || 'tx-btn'}" data-tx="${id}"${o.disabled ? ' data-lock="1"' : ''}${o.disabled || busy(s) ? ' disabled' : ''}>${o.label}</button>`
      + `${stepsHtml(id, o.steps || [])}<p class="tx-line mono" role="status">${esc(s.text || o.note || '')}</p></div>`;
  }
  /* a button and its sockets/status apart, for rows where the buttons sit side by side */
  function parts(id, o) {
    const s = TX.get(id) || { state: 'idle', text: '', step: 0 };
    RUN.set(id, o.run); if (o.scope) SCOPE.set(id, o.scope);
    return {
      btn: `<button class="${o.btn || 'tx-btn'}" data-tx="${id}"${o.disabled ? ' data-lock="1"' : ''}${o.disabled || busy(s) ? ' disabled' : ''}>${o.label}</button>`,
      meta: `<div class="tx ${o.cls || ''}" data-txid="${id}" data-state="${s.state}" data-steps="${esc((o.steps || []).join('|'))}" data-note="${esc(o.note || '')}">${stepsHtml(id, o.steps || [])}<p class="tx-line mono" role="status">${esc(s.text || o.note || '')}</p></div>`,
    };
  }
  /* the panels' existing button (#ep-go, #tk-post) keeps its place; sockets and the status line sit under it */
  function attach(button, id, o) {
    const s = TX.get(id) || { state: 'idle', text: '', step: 0 };
    RUN.set(id, o.run); if (o.scope) SCOPE.set(id, o.scope);
    button.dataset.tx = id; button.onclick = null;
    button.textContent = o.label;
    button.disabled = Boolean(o.disabled) || busy(s);
    button.dataset.lock = o.disabled ? '1' : '';
    let meta = button.nextElementSibling;
    if (!meta || !meta.classList.contains('tx-meta')) { meta = el('div', 'tx-meta'); button.after(meta); }
    meta.className = 'tx-meta tx'; meta.dataset.txid = id; meta.dataset.state = s.state;
    meta.dataset.steps = (o.steps || []).join('|'); meta.dataset.note = o.note || '';
    meta.innerHTML = `${stepsHtml(id, o.steps || [])}<p class="tx-line mono" role="status">${esc(s.text || o.note || '')}</p>`;
  }
  function detach(button, label, onclick) {
    delete button.dataset.tx; delete button.dataset.lock; button.disabled = false; button.textContent = label; button.onclick = onclick;
    const meta = button.nextElementSibling;
    if (meta && meta.classList.contains('tx-meta')) meta.remove();
  }
  function paint(id) {
    const s = TX.get(id);
    for (const node of $$(`[data-txid="${id}"]`)) {
      node.dataset.state = s.state;
      const steps = node.dataset.steps ? node.dataset.steps.split('|') : [];
      const ol = $('.tx-steps', node);
      if (ol) $$('li', ol).forEach((li, i) => { li.dataset.s = stepState(s, i, steps.length); });
      const line = $('.tx-line', node); if (line) line.textContent = s.text || node.dataset.note || '';
    }
    for (const b of $$(`[data-tx="${id}"]`)) {
      if (busy(s)) b.disabled = true;
      else if (b.dataset.lock !== '1') b.disabled = false;
      b.classList.toggle('is-busy', busy(s));
    }
  }
  function update(id, text) {
    const prev = TX.get(id) || { state: 'idle', step: 0 };
    const state = STATE(text);
    TX.set(id, { state, text, step: state === 'wallet' && prev.state !== 'wallet' ? prev.step + 1 : prev.step });
    paint(id);
  }
  function fire(id) {
    const run = RUN.get(id); if (!run) return;
    if (!Wallet.account) { Wallet.open(); return; }
    if (TX.get(id) && busy(TX.get(id))) return;
    let sink = $('#tx-sink'); if (!sink) { sink = el('div', 'tx-sink'); sink.id = 'tx-sink'; sink.hidden = true; document.body.append(sink); }
    const node = el('p'); sink.append(node);
    TX.set(id, { state: 'idle', text: '', step: 0 }); paint(id);
    if (SCOPE.has(id)) LAST.set(SCOPE.get(id), id);
    const watch = new MutationObserver(() => update(id, node.textContent));
    watch.observe(node, { childList: true, characterData: true, subtree: true });
    Promise.resolve(run(node)).catch(() => {}).finally(() => { update(id, node.textContent); watch.disconnect(); node.remove(); });
  }
  /* the status line of a place's last action, shown after that action's button has gone (a claim paid, a slot unlocked) */
  function trailing(scope, shown = '') {
    const id = LAST.get(scope), s = id && TX.get(id);
    if (!s || s.state === 'idle' || shown.includes(`data-txid="${id}"`)) return '';
    return `<div class="tx" data-txid="${id}" data-state="${s.state}" data-steps="" data-note=""><p class="tx-line mono" role="status">${esc(s.text)}</p></div>`;
  }
  // a new page starts without the last page's finished lines
  addEventListener('hashchange', () => { for (const [id, s] of TX) if (!busy(s)) TX.delete(id); LAST.clear(); }, true);
  document.addEventListener('click', event => {
    const b = event.target.closest?.('[data-tx]'); if (!b || b.disabled) return;
    event.preventDefault(); fire(b.dataset.tx);
  });

  /* ---------- what waits for the connected account ---------- */
  function claims() {
    const acct = me(); if (!acct || !Adapter.deployed()) return [];
    const out = [];
    for (const ep of DATA.epochs.items || []) {
      const row = marketOf(ep), m = plateOf(row);
      for (const side of [0, 1]) {
        const p = acct.pos(ep.epochId, side); if (!p) continue;
        if (ep.phase === 'VOIDED') { if (p.claimRefund > 0n) out.push({ ep, row, m, side, kind: 'refund', raw: p.claimRefund }); continue; }
        if (p.claimPayout > 0n) out.push({ ep, row, m, side, kind: 'payout', raw: p.claimPayout });
        if (p.claimExcess > 0n) out.push({ ep, row, m, side, kind: 'unmatched', raw: p.claimExcess });
      }
      const b = acct.bond(ep.epochId); if (b > 0n) out.push({ ep, row, m, kind: 'bond', raw: b });
    }
    return out;
  }

  /* ---------- the account: menu button and the tag that hangs from it ---------- */
  let tagOpen = false;
  const anchor = () => {
    const desk = $('#btn-connect'); if (desk && desk.offsetParent) return desk;
    return $('#btn-burger');
  };
  function account() {
    const acct = me(), list = claims(), wrong = acct && acct.chain != null && acct.chain !== ELYSIUM_ID;
    for (const b of $$('#btn-connect, [data-connect]')) {
      if (!acct) { b.classList.remove('acct', 'wrong'); b.textContent = 'Connect'; b.onclick = () => Wallet.open(); continue; }
      b.classList.add('acct'); b.classList.toggle('wrong', Boolean(wrong));
      // rewritten only when it changed: a read landing during a press must not swap the button's contents under it
      const html = `<i class="acct-pin"></i><span>${wrong ? 'Chain ' + esc(acct.chain) : esc(Wallet.short())}</span>${list.length ? `<em>${list.length}</em>` : ''}`;
      if (b.dataset.html !== html || !b.querySelector('.acct-pin')) { b.innerHTML = html; b.dataset.html = html; }
      b.onclick = event => { event.stopPropagation(); $('#menu-drawer').hidden = true; tagOpen = !tagOpen; drawTag(); };
    }
    const burger = $('#btn-burger');
    if (burger) { let dot = $('.acct-dot', burger); if (acct && (list.length || wrong)) { if (!dot) { dot = el('em', 'acct-dot'); burger.append(dot); } dot.textContent = wrong ? '!' : list.length; } else dot?.remove(); }
    const cw = $('#nw-cw');
    if (cw) { if (acct) { cw.textContent = Wallet.short(); cw.onclick = event => { event.stopPropagation(); tagOpen = true; drawTag(); }; } else { cw.textContent = 'Connect wallet'; cw.onclick = () => Wallet.open(); } }
    if (!acct) tagOpen = false;
    drawTag();
  }
  /* ---------- the account's positions: slot, every loaded epoch and side, bonds; each with its own claim ---------- */
  function phaseLine(ep, now = Date.now()) {
    if (ep.phase === 'LOADING') return now < ep.t0 ? `loading · plays from ${T.dShort(ep.t0)} 00:00 UTC` : 'loading closed';
    if (ep.phase === 'RUNNING') return `running · ${ep.stamps.filter(Boolean).length} / 8 stamps`;
    if (ep.phase === 'SETTLED') return 'settled · DECAY weight ' + (Number(big(ep.wDecay)) / 1e16).toFixed(2) + '%';
    if (ep.phase === 'VOIDED') return 'voided · every deposit comes back';
    return 'unmatched · nothing played';
  }
  function positions(acct) {
    if (!acct.ready) return acct.failed ? `<p class="acct-none heat">${READ_FAIL}</p>` : `<p class="acct-none acct-reading"><i class="acct-spin" aria-hidden="true"></i>${READING}</p>`;
    const now = Date.now(), out = [];
    const name = (ep, row) => esc(plateOf(row)?.label || Adapter.name(row?.index));
    if (acct.slot > 0n) {
      const locked = acct.unlock > now;
      const act = locked ? '' : bar('acct:unlock', { label: 'Unlock', btn: 'tx-btn ghost', scope: 'acct', run: node => Wallet.slotAction('unlockSlot', units18(acct.slot), node) });
      out.push(`<div class="acct-p"><a class="acct-pw" href="#token"><b>SLOT-30</b><span>registered</span><em>${locked ? `locked until ${T.dShort(acct.unlock)} ${hhmm(acct.unlock)} UTC` : 'free to unlock'}</em></a>
        <dl class="acct-pn"><div><dt>$DECAY</dt><dd>${dcy(acct.slot)}</dd></div></dl>${act ? `<div class="acct-pa">${act}</div>` : ''}</div>`);
    }
    const items = (DATA.epochs.items || []).slice().sort((a, b) => b.t0 - a.t0 || b.epochId - a.epochId);
    for (const ep of items) for (const side of [0, 1]) {
      const p = acct.pos(ep.epochId, side); if (!p) continue;
      const row = marketOf(ep), m = plateOf(row), id = ep.epochId, cls = SIDE_CLS[side], acts = [];
      if (ep.phase === 'VOIDED') {
        if (p.claimRefund > 0n) acts.push(bar(`acct:claimRefund:${id}:${side}`, { label: 'Claim refund ' + usd(p.claimRefund), btn: 'tx-btn ' + cls, scope: 'acct', run: node => Wallet.epochAction('claimRefund', id, side, node) }));
      } else {
        if (p.claimPayout > 0n) acts.push(bar(`acct:claimPayout:${id}:${side}`, { label: 'Claim payout ' + usd(p.claimPayout), btn: 'tx-btn ' + cls, scope: 'acct', run: node => Wallet.epochAction('claimPayout', id, side, node) }));
        if (p.claimExcess > 0n) acts.push(bar(`acct:claimExcess:${id}:${side}`, { label: 'Claim ' + usd(p.claimExcess) + ' unmatched', btn: 'tx-btn ghost', scope: 'acct', run: node => Wallet.epochAction('claimExcess', id, side, node) }));
      }
      const done = ep.phase === 'SETTLED' && p.claimPayout === 0n ? ' · nothing to claim' : '';
      out.push(`<div class="acct-p" data-ep="${id}"><a class="acct-pw" href="#epoch-${esc(m?.slug || '')}" data-t0="${ep.t0}"><b>${name(ep, row)} ${T.wk(ep.t0)}</b><span class="${cls}">${SIDES[side]}</span><em>${phaseLine(ep, now)}${done}</em></a>
        <dl class="acct-pn"><div><dt>SLOT-30</dt><dd>${usd(p.pri)}</dd></div><div><dt>regular</dt><dd>${usd(p.reg)}</dd></div><div><dt>matched</dt><dd>${usd(p.matched)}</dd></div></dl>${acts.length ? `<div class="acct-pa">${acts.join('')}</div>` : ''}</div>`);
    }
    for (const [epochId, b] of acct.posted) {
      const ep = items.find(e => e.epochId === epochId), row = ep && marketOf(ep); if (!row) continue;
      const act = b.ready ? bar(`acct:claimBond:${epochId}`, { label: 'Claim bond', btn: 'tx-btn', scope: 'acct', run: node => Wallet.epochAction('claimBond', epochId, null, node) }) : '';
      out.push(`<div class="acct-p"><a class="acct-pw" href="#token" data-bond="${row.index}:${row.leverage}"><b>${name(ep, row)} ${T.wk(ep.t0)}</b><span>bond</span><em>${b.ready ? 'single run ended · bond is back' : 'single run · comes back after ' + T.wk(ep.t0)}</em></a>
        <dl class="acct-pn"><div><dt>$DECAY</dt><dd>${dcy(b.amount)}</dd></div></dl>${act ? `<div class="acct-pa">${act}</div>` : ''}</div>`);
    }
    const list = out.length ? `<div class="acct-pos">${out.join('')}</div>` : `<p class="acct-none">No positions yet. Register $DECAY or load a side on an epoch.</p>`;
    const stale = acct.failed ? `<p class="acct-none acct-stale">Last read ${hhmm(acct.readAt)} UTC · the newest read failed</p>` : '';
    return list + trailing('acct', list) + stale;
  }
  function drawTag() {
    let layer = $('#acct-layer');
    const acct = me();
    if (!tagOpen || !acct) { layer?.remove(); return; }
    if (!layer) {
      layer = el('div', 'acct-layer'); layer.id = 'acct-layer';
      layer.innerHTML = `<svg aria-hidden="true"><path class="tag-cord"/></svg><div class="tag acct-tag right" role="dialog" aria-label="Your account"><i class="tag-hole"></i><div class="tag-body"></div></div>`;
      document.body.append(layer);
    }
    const wrong = acct.chain != null && acct.chain !== ELYSIUM_ID;
    const unlock = acct.unlock > Date.now() ? `to ${T.dShort(acct.unlock)} ${String(new Date(acct.unlock).getUTCHours()).padStart(2, '0')}:00` : acct.slot > 0n ? 'free' : '';
    let body = `<div class="t-code">YOU · ${esc(Wallet.short())} · ${wrong ? 'CHAIN ' + esc(acct.chain) : 'ELYSIUM 99901'}</div>`;
    if (wrong) {
      body += `<div class="t-big heat">Not on Elysium</div><div class="t-sub">decay runs on Elysium 99901. Gas is paid in HYPE.</div>
        <div class="acct-sw"><button class="tx-btn" data-switch>Switch to Elysium</button><p class="tx-line mono" role="status"></p></div>`;
    } else {
      const v = value => acct.ready ? `<b>${value}</b>` : '<b class="acct-wait">…</b>';
      body += `<div class="t-rows acct-bal"><span>USDC</span>${v(usd(acct.usdc))}<i></i><span>$DECAY</span>${v(dcy(acct.decay))}<i></i><span>Slot</span>${v(dcy(acct.slot))}<i>${acct.ready ? unlock : ''}</i></div>`;
      if (!Adapter.deployed()) body += `<p class="acct-none">Contracts are not deployed.</p>`;
      else body += `<div class="acct-h label">Your positions</div>` + positions(acct);
      const lk = Adapter.links();
      body += `<div class="ob-links mono acct-ob">${obLink(lk.bridge, 'Bridge')}<i>·</i>${obLink(lk.swapUsdc, 'Swap USDC')}${lk.swapDecay ? '<i>·</i>' + obLink(lk.swapDecay, 'Swap $DECAY') : ''}</div>`;
    }
    const tag = $('.acct-tag', layer), holder = $('.tag-body', tag);
    // rebuilt only when its markup changed, so a refresh never swaps a button under the pointer
    if (holder._html !== body) { holder.innerHTML = body; holder._html = body; }
    $$('.acct-pw', tag).forEach(a => a.onclick = () => {
      try {
        if (a.dataset.bond) sessionStorage.setItem('decay.bond', a.dataset.bond);
        else if (a.dataset.t0) sessionStorage.setItem('decay.focus', a.dataset.t0);
      } catch (_) {}
      tagOpen = false; drawTag();
      if (location.hash === a.getAttribute('href')) route();
    });
    const sw = $('[data-switch]', tag);
    if (sw) sw.onclick = () => { const line = sw.nextElementSibling; line.textContent = 'Confirm in wallet…'; Promise.resolve(Wallet.network()).then(() => Wallet.changed()).catch(error => { line.textContent = error?.message || 'Wallet request failed.'; }); };
    placeTag();
  }
  function placeTag() {
    const layer = $('#acct-layer'), a = anchor(); if (!layer || !a) return;
    const tag = $('.acct-tag', layer), r = a.getBoundingClientRect(), w = Math.min(320, innerWidth - 32);
    tag.style.width = w + 'px';
    const qx = r.left + r.width / 2, qy = r.bottom - 3;
    const x = clamp(qx + 14 - w, 16, innerWidth - w - 16), y = r.bottom + 30;
    // a long list scrolls inside the tag; the tag never runs past the bottom of the window
    tag.style.maxHeight = Math.max(180, innerHeight - y - 16) + 'px';
    tag.style.transform = `translate(${x}px,${y}px) rotate(1deg)`;
    const hx = x + w - 14, hy = y + 14;
    $('.tag-cord', layer).setAttribute('d', `M${qx},${qy} Q${(qx + hx) / 2 + 8},${(qy + hy) / 2} ${hx},${hy}`);
  }
  addEventListener('resize', placeTag);
  document.addEventListener('click', event => { if (tagOpen && !event.target.closest('.acct-tag, .acct, #nw-cw')) { tagOpen = false; drawTag(); } });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && tagOpen) { tagOpen = false; drawTag(); } });
  document.addEventListener('decay:wallet', () => account());
  addEventListener('hashchange', () => { if (tagOpen) { tagOpen = false; drawTag(); } });
  const startAccount = () => { account(); Adapter.on(() => account()); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(startAccount)); else setTimeout(startAccount);

  /* ---------- Epochs page: an open market's card leads to where you load it ---------- */
  const lev = m => Adapter.market(m)?.leverage || DATA.epochs?.markets?.find(row => row.index === Adapter.index(m))?.leverage || 3;
  function cardLink(m) {
    const L = lev(m), mk = Adapter.market(m, L);
    if (!mk) return '<a href="#token">Bond to open →</a>';
    if (Adapter.loading(m, L)) return `<a href="#epoch-${m.slug}">Load ${T.wk(LOAD_T0)} →</a>`;
    return mk.permanent ? `<a href="#epoch-${m.slug}">Open ${T.wk(Adapter.nextT0())} →</a>` : '<a href="#token">Bond to open →</a>';
  }

  /* ---------- Epoch page ---------- */
  function panelMode(m, L) {
    if (Adapter.loading(m, L)) return 'load';
    return Adapter.deployed() && Adapter.market(m, L)?.permanent ? 'next' : 'bond';
  }
  function nextPanel(m, L) {
    const mk = Adapter.market(m, L), idx = m.idx0807 != null ? m.idx0807 : Adapter.index(m), W = T.wk(Adapter.nextT0());
    return `
      <div class="ep-lh"><div><span class="label">Load ${W}</span><b>Not open yet</b></div></div>
      <p class="ep-lsub">${esc(m.label)} at ${L}× is listed permanently. Anyone can open ${W}. Deposits then load until ${T.dShort(Adapter.nextT0())} 00:00 UTC.</p>
      <pre class="ep-code mono"><span class="k">openNextEpoch</span>(${mk?.marketId ?? '—'})\n<span class="c">market</span> ${esc(m.name)} · ${L}× · permanent\n<span class="c">epoch</span>  ${T.dShort(Adapter.nextT0())} 00:00 UTC → ${T.dShort(Adapter.nextT0() + 7 * DAY)} 00:00 UTC</pre>
      <dl class="ep-out ep-bondout">
        <div><dt>Bond</dt><dd>none · it burned at listing</dd></div>
        <div><dt>Stamps</dt><dd class="mono">0x0807 · oraclePx(${idx})</dd></div>
      </dl>
      <button class="ep-go" id="ep-go">Connect to open ${W}</button>`;
  }
  function missed(ep, k) {
    if (!live(ep) || ep.stamps[k] || Date.now() <= ep.t0 + k * DAY + 2 * HOUR) return '';
    const id = 'void:' + ep.epochId;
    const act = k === firstMiss(ep) ? bar(id, { label: `Void ${T.wk(ep.t0)} at S${k}`, btn: 'tx-btn ghost', scope: 'row:' + ep.epochId, run: node => Wallet.epochAction('voidEpoch', ep.epochId, null, node) }) : '';
    return `<em class="mono">missed</em><small class="mono">02:00 passed</small>${act}`;
  }
  function epoch(o) {
    const { root, m } = o, off = [];
    let keyOn = true, perm = false, mode = o.panel, chainRowFn = null, lastLoad = null;
    const L = () => o.L();
    const panelId = () => 'panel:' + m.slug + ':' + L();
    const go = () => $('#ep-go', root);
    const ui = {
      load(c) {
        // keep the epoch this panel was loading: once its window closes, wallet.js answers "Deposits are closed."
        if (o.loading()) lastLoad = o.loading();
        const b = go(), side = o.side(), amt = o.amt(), ep = o.loading() || lastLoad, prio = $('#ep-prio', root);
        let box = $('.ep-keybox', root);
        if (!me()) {
          box?.remove(); prio.hidden = false; $('.ep-mine', root)?.remove(); $('#ep-ob', root)?.classList.remove('is-short');
          detach(b, side ? 'Connect to load ' + SIDES[side === 'decay' ? 0 : 1] : 'Connect to load', () => Wallet.open());
          return;
        }
        const acct = me(), th = holdRaw(), ok = acct.slot >= th, on = ok && keyOn, s = side === 'decay' ? 0 : side === 'trend' ? 1 : null;
        const pos = ep ? [acct.pos(ep.epochId, 0), acct.pos(ep.epochId, 1)] : [];
        // what you already loaded
        const mine = pos.map((p, i) => p && p.pri + p.reg > 0n ? `<span class="${SIDE_CLS[i]}">${SIDES[i]} ${usd(p.pri + p.reg)}</span>${p.pri > 0n ? ` · ${usd(p.pri)} SLOT-30` : ''}` : '').filter(Boolean);
        $('.ep-mine', root)?.remove();
        if (mine.length) $('#ep-out', root).insertAdjacentHTML('afterbegin', `<div class="ep-mine"><dt>Loaded by you</dt><dd class="mono">${mine.join('<br>')}</dd></div>`);
        // the SLOT-30 key: the same key the $DECAY load frame turns
        prio.hidden = true;
        if (!box) { box = el('div', 'ep-prio ep-keybox'); prio.after(box); }
        const up = ep && ok ? pos.map((p, i) => p && p.reg > 0n ? i : -1).filter(i => i >= 0) : [];
        const html = `<button class="tk-key ep-key${on ? ' on' : ''}${ok ? '' : ' locked'}" aria-pressed="${on}"${ok ? '' : ' disabled'}><i class="tk-knob"><i></i></i><span><b>Fill first · SLOT-30</b><em${acct.slot === 0n ? ' class="none"' : ''}>${tokenWaiting(acct) ? TOKEN_WAIT : !acct.ready ? waitText(acct) : ok ? dcy(acct.slot) + ' $DECAY registered' : acct.slot === 0n ? 'No $DECAY registered' : dcy(acct.slot) + ' of ' + dcy(th) + ' $DECAY registered'}</em></span></button>
          <span class="ep-ks">${prio.innerHTML}</span>
          ${on && ep ? `<span class="ep-lock mono">Loading with it locks your registered $DECAY until ${T.dShort(ep.t0)} 00:00 UTC.</span>` : ''}
          ${ok || !acct.ready ? '' : `<a class="ep-reg" href="#token">Register $DECAY →</a>${Adapter.links().swapDecay ? `<span class="ob-links mono">${obLink(Adapter.links().swapDecay, 'Swap $DECAY')}</span>` : ''}`}
          ${up.map(i => `<span class="ep-up"><span>Your ${usd(pos[i].reg)} on ${SIDES[i]} loads without SLOT-30.</span>${bar('up:' + m.slug + ':' + L() + ':' + i, { label: 'Move it into SLOT-30', btn: 'tx-btn ghost', scope: 'key:' + m.slug, run: node => Wallet.epochAction('upgradeToPriority', ep.epochId, i, node) })}</span>`).join('')}`;
        const after = trailing('key:' + m.slug, html), full = html + (after ? `<span class="ep-up">${after}</span>` : '');
        if (box._html !== full) { box.innerHTML = full; box._html = full; }
        $('.ep-key', box).onclick = () => { keyOn = !keyOn; ui.load(c); };
        // the load button
        const amount = $('#ep-amt', root)?.value ?? String(amt);
        const raw = BigInt(Math.round(Math.max(0, amt) * 1e6));
        // short of USDC for this amount: the line under the button says where Elysium USDC comes from
        $('#ep-ob', root)?.classList.toggle('is-short', Boolean(acct.ready && raw > 0n && acct.usdc < raw));
        const steps = acct.allow.usdc < raw ? ['approve USDC', 'deposit'] : ['deposit'];
        attach(b, panelId(), {
          label: s == null ? 'Pick a side' : `Load ${SIDES[s]} · ${F.usd(amt)} USDC${on ? ' · SLOT-30' : ''}`,
          disabled: s == null || !ep, steps,
          run: node => Wallet.deposit(ep?.epochId, s, $('#ep-amt', root)?.value ?? amount, on, node),
        });
      },
      next() {
        const b = go(), mk = Adapter.market(m, L()), W = T.wk(Adapter.nextT0());
        if (!me()) { detach(b, 'Connect to open ' + W, () => Wallet.open()); return; }
        attach(b, panelId(), { label: 'Open ' + W, steps: ['openNextEpoch'], run: node => Wallet.openNext(mk.marketId, node) });
      },
      bond() {
        const b = go(), dl = $('.ep-bondout', root), rows = dl ? $$(':scope > div', dl) : [];
        let pick = $('.ep-perm', root);
        if (!me()) {
          pick?.remove(); rows.forEach(r => { r.hidden = false; }); $('.ep-yours', dl || root)?.remove(); $('#ep-ob', root)?.classList.remove('is-short');
          const st = dl && $('dd[data-v]', dl); if (st) { st.textContent = st.dataset.v; delete st.dataset.v; }
          const waiting = Adapter.tokenWaiting();
          detach(b, waiting ? TOKEN_WAIT : 'Connect to open', waiting ? null : () => Wallet.open());
          b.disabled = waiting;
          return;
        }
        const acct = me(), idx = Adapter.index(m), verified = acct.verified(idx), bond = bondRaw(), short = acct.ready && acct.decay < bond;
        $('#ep-ob', root)?.classList.toggle('is-short', Boolean(short));
        const vmark = verified == null ? '' : ` · <span class="${verified ? '' : 'heat'}">${verified ? 'verified' : 'not verified'}</span>`;
        // single run or permanent: the same fork the $DECAY bond line draws
        if (rows[1]) rows[1].hidden = true; if (rows[2]) rows[2].hidden = true;
        if (!pick) { pick = el('div', 'ep-perm'); pick.setAttribute('role', 'radiogroup'); pick.setAttribute('aria-label', 'Listing'); dl.after(pick); }
        pick.innerHTML = `<button role="radio" aria-checked="${!perm}" class="${perm ? '' : 'on'}" data-p="0"><i class="tk-mk-pin"></i><b>Single run</b><span>bond comes back after its week</span></button>
          <button role="radio" aria-checked="${perm}" class="burn${perm ? ' on' : ''}" data-p="1"><i class="tk-mk-pin"></i><b>Permanent</b><span>bond burns · anyone opens each new week</span></button>`;
        $$('button', pick).forEach(x => x.onclick = () => { perm = x.dataset.p === '1'; ui.bond(); });
        const st = rows[3] && $('dd', rows[3]);
        if (st) { if (!st.dataset.v) st.dataset.v = st.textContent; st.innerHTML = Adapter.deployed() ? esc(st.dataset.v) + vmark : esc(st.dataset.v); }
        let yours = $('.ep-yours', dl);
        if (!yours) { yours = el('div', 'ep-yours'); dl.append(yours); }
        yours.innerHTML = `<dt>Your $DECAY</dt><dd class="mono${short ? ' heat' : ''}${acct.ready ? '' : ' acct-wait'}">${acct.ready ? dcy(acct.decay) : '…'}</dd>`;
        $('#ep-code', root).innerHTML = `<span class="k">createMarket</span>(${esc(m.name)}, ${L()}, ${perm})\n<span class="c">bond</span>  ${dcy(bond)} $DECAY · ${perm ? 'burned' : 'returned'}\n<span class="c">epoch</span> ${T.dShort(Adapter.nextT0())} 00:00 UTC → ${T.dShort(Adapter.nextT0() + 7 * DAY)} 00:00 UTC`;
        const note = !Adapter.deployed() ? 'Contracts are not deployed.' : tokenWaiting(acct) ? TOKEN_WAIT : !acct.ready ? waitText(acct) : verified === false ? 'Oracle index is not verified.' : short ? 'Insufficient token balance.' : '';
        attach(b, panelId(), {
          label: perm ? `List ${m.label} at ${L()}× · permanent` : `Open ${m.label} at ${L()}× · one run`,
          disabled: Boolean(note) || verified !== true, note, steps: acct.allow.decay < bond ? ['approve $DECAY', 'createMarket'] : ['createMarket'],
          run: node => Wallet.createMarket(idx, L(), perm, node),
        });
      },
      rows(chainRow) {
        if (chainRow) chainRowFn = chainRow;
        const hist = $('#ep-hist', root); if (!hist) return;
        const keep = new Set();
        // a node is replaced only when its markup changed, so a refresh never swaps a button under the pointer
        const place = (node, html, after) => {
          if (node && node._html === html) { if (node.previousElementSibling !== after) after.after(node); return node; }
          if (node) node.remove();
          after.insertAdjacentHTML('afterend', html);
          const made = after.nextElementSibling; made._html = html; return made;
        };
        if (Adapter.deployed()) {
          const ids = new Set((DATA.epochs.markets || []).filter(row => row.index === Adapter.index(m) && row.leverage === L()).map(row => row.marketId));
          const shown = o.actualEpoch();
          const eps = (DATA.epochs.items || []).filter(e => ids.has(e.marketId) && e.t0 <= Date.now()).sort((a, b) => b.t0 - a.t0 || b.epochId - a.epochId);
          for (const ep of eps) {
            const isLive = shown && ep.epochId === shown.epochId;
            let row = isLive ? $('.ep-live:not(.ep-chain)', hist) : $(`.ep-hrow[data-t0="${ep.t0}"]`, hist);
            if (!row && !isLive && chainRowFn) {
              const html = chainRowFn(ep, true), old = $(`.ep-chain[data-ep="${ep.epochId}"]`, hist);
              if (old && old._html === html) row = old;
              else {
                const older = $$('.ep-hrow[data-t0]', hist).find(r => +r.dataset.t0 < ep.t0);
                if (old) old.remove();
                if (older) older.insertAdjacentHTML('beforebegin', html); else hist.insertAdjacentHTML('beforeend', html);
                row = $(`.ep-chain[data-ep="${ep.epochId}"]`, hist); row._html = html;
              }
              keep.add(row);
            }
            const html = strip(ep, isLive);
            if (row && html) keep.add(place($(`.ep-act[data-ep="${ep.epochId}"]`, hist), html, row));
          }
        }
        $$('.ep-act, .ep-chain', hist).forEach(n => { if (!keep.has(n)) n.remove(); });
        focusRow();
      },
      destroy() { off.forEach(f => f()); },
    };
    function strip(ep, isLive) {
      const W = T.wk(ep.t0), chain = [], yours = [], acts = [], acct = me(), mk = marketOf(ep);
      const full = ep.stamps.every(Boolean), matched = big(ep.matched) > 0n;
      if (live(ep) && full && matched) {
        chain.push('8 / 8 stamps in · ready to settle');
        acts.push(bar('settle:' + ep.epochId, { label: 'Settle ' + W, btn: 'tx-btn', scope: 'row:' + ep.epochId, run: node => Wallet.epochAction('settle', ep.epochId, null, node) }));
      } else if (live(ep) && !isLive && firstMiss(ep) >= 0) {
        const k = firstMiss(ep);
        chain.push(`S${k} missed its 02:00 deadline`);
        acts.push(bar('void:' + ep.epochId, { label: `Void ${W} at S${k}`, btn: 'tx-btn ghost', scope: 'row:' + ep.epochId, run: node => Wallet.epochAction('voidEpoch', ep.epochId, null, node) }));
      } else if (ep.phase === 'VOIDED') chain.push(`Voided at S${ep.stamps.findIndex(s => !s)} · every deposit comes back in full`);
      else if (ep.phase === 'SETTLED' && !isLive) chain.push('Settled · DECAY weight ' + (Number(big(ep.wDecay)) / 1e16).toFixed(2) + '%');
      else if (ep.phase === 'UNMATCHED' && !isLive) chain.push('No matched deposits · nothing played');
      if (acct) {
        for (const side of [0, 1]) {
          const p = acct.pos(ep.epochId, side); if (!p || p.pri + p.reg === 0n) continue;
          const dep = p.pri + p.reg, cls = SIDE_CLS[side];
          if (ep.phase === 'VOIDED') {
            yours.push(`<b class="mono"><span class="${cls}">${SIDES[side]} ${usd(dep)}</span>${p.claimRefund > 0n ? '' : ' · refunded'}</b>`);
            if (p.claimRefund > 0n) acts.push(bar('claimRefund:' + ep.epochId + ':' + side, { label: 'Claim refund ' + usd(p.claimRefund), btn: 'tx-btn ' + cls, scope: 'row:' + ep.epochId, run: node => Wallet.epochAction('claimRefund', ep.epochId, side, node) }));
            continue;
          }
          const played = Date.now() >= ep.t0;
          yours.push(`<b class="mono"><span class="${cls}">${SIDES[side]} ${usd(dep)}</span>${played ? ` · plays ${usd(p.matched)}${p.excess > 0n ? ` · ${usd(p.excess)} unmatched` : ''}` : ''}${ep.phase === 'SETTLED' && p.claimPayout === 0n ? ' · nothing to claim' : ''}</b>`);
          if (p.claimPayout > 0n) acts.push(bar('claimPayout:' + ep.epochId + ':' + side, { label: 'Claim payout ' + usd(p.claimPayout), btn: 'tx-btn ' + cls, scope: 'row:' + ep.epochId, run: node => Wallet.epochAction('claimPayout', ep.epochId, side, node) }));
          if (p.claimExcess > 0n) acts.push(bar('claimExcess:' + ep.epochId + ':' + side, { label: 'Claim ' + usd(p.claimExcess) + ' unmatched', btn: 'tx-btn ghost', scope: 'row:' + ep.epochId, run: node => Wallet.epochAction('claimExcess', ep.epochId, side, node) }));
        }
        if (acct.bond(ep.epochId) > 0n) yours.push(`<b class="mono">Your bond ${dcy(acct.bond(ep.epochId))} $DECAY · <a href="#token" data-bond="${mk?.index}:${mk?.leverage}">claim on the bond line →</a></b>`);
      }
      const after = trailing('row:' + ep.epochId, acts.join(''));
      if (after) acts.push(after);
      if (!chain.length && !yours.length && !after) return '';
      return `<div class="ep-act" data-ep="${ep.epochId}">
        ${chain.length ? `<div class="ep-act-c"><span class="label">On chain · ${W}</span><b class="mono">${chain.join(' · ')}</b></div>` : '<div></div>'}
        ${yours.length ? `<div class="ep-act-y"><span class="label">Yours</span>${yours.join('')}</div>` : '<div></div>'}
        <div class="ep-act-go">${acts.join('')}</div></div>`;
    }
    function focusRow() {
      let t0 = null; try { t0 = sessionStorage.getItem('decay.focus'); sessionStorage.removeItem('decay.focus'); } catch (_) {}
      if (!t0) return;
      const ep = (DATA.epochs.items || []).find(e => String(e.t0) === t0 && $(`.ep-act[data-ep="${e.epochId}"]`, root));
      const node = ep && $(`.ep-act[data-ep="${ep.epochId}"]`, root);
      if (!node) return;
      requestAnimationFrame(() => { node.scrollIntoView({ block: 'center' }); node.classList.add('flash'); setTimeout(() => node.classList.remove('flash'), 1600); });
    }
    root.addEventListener('click', event => {
      const a = event.target.closest('a[data-bond]'); if (!a) return;
      try { sessionStorage.setItem('decay.bond', a.dataset.bond); } catch (_) {}
    });
    const changed = () => { ui.rows(); if (TxUI.panelMode(m, L()) !== mode) { const y = scrollY; route(); scrollTo(0, y); } };
    document.addEventListener('decay:wallet', changed); off.push(() => document.removeEventListener('decay:wallet', changed));
    off.push(Adapter.on(() => { if (TxUI.panelMode(m, L()) !== mode) changed(); else if (mode === 'bond') ui.bond(); }));
    return ui;
  }

  /* ---------- $DECAY page ---------- */
  function noRecord(m) {
    return `<div class="tk-tc tk-none"><span class="label">No record yet</span><em>${esc(m.label.replace(/^xyz:/, ''))} has no recorded weeks here. Its stamps start when it opens.</em></div>`;
  }
  function pseudo(idx) {
    const known = MARKETS.find(x => Adapter.index(x) === idx); if (known) return known;
    const name = Adapter.name(idx);
    return { name, label: name.replace(/^xyz:/, ''), slug: 'index-' + idx, kind: '', idx0807: idx, weeks: [], flagship: false, cur: { t0: RUN_T0, S0: null, now: null, hourly: [] }, pseudo: true };
  }
  function token(o) {
    const { root } = o, off = [];
    let perm = false, bench = null, setBench = () => {}, redraw = () => {};
    const ui = {
      register() {
        const plate = $('#tk-id', root), rig = $('#tk-frame', root);
        let row = $('.tk-yours', plate);
        const acct = me();
        if (!acct) { row?.remove(); rig.classList.remove('has-yours'); rig.style.removeProperty('--yh'); return; }
        if (!acct.ready) {
          if (!row) { row = el('div', 'tk-id-row tk-yours'); $('.tk-id-rows', plate).append(row); }
          const wait = `<b class="mono acct-wait">…</b><div class="tk-yd"><span>${waitText(acct)}</span></div>`;
          if (row._html !== wait) { row.innerHTML = wait; row._html = wait; }
          rig.classList.add('has-yours'); rig.style.setProperty('--yh', (row.offsetHeight + 10) + 'px');
          return;
        }
        const th = holdRaw(), ok = acct.slot >= th, locked = acct.unlock > Date.now(), top = Math.max(u18(th), u18(acct.slot), 1);
        const fill = u18(acct.slot) / top, mark = u18(th) / top;
        const field = $('#tk-yamt', plate), keep = field?.value, focused = document.activeElement === field;
        const deflt = acct.slot < th ? Math.ceil(u18(th - acct.slot)) : Math.round(u18(acct.slot));
        if (!row) { row = el('div', 'tk-id-row tk-yours'); $('.tk-id-rows', plate).append(row); }
        const amtRaw = (() => { try { return BigInt(Math.round(Number(String(keep ?? deflt).replace(/,/g, '')))) * 10n ** 18n; } catch (_) { return 0n; } })();
        const waiting = tokenWaiting(acct);
        const reg = parts('registerSlot', { label: 'Register', disabled: waiting, note: waiting ? TOKEN_WAIT : '',
          steps: acct.allow.decay < amtRaw ? ['approve $DECAY', 'registerSlot'] : ['registerSlot'],
          run: node => Wallet.slotAction('registerSlot', $('#tk-yamt', root).value.replace(/,/g, ''), node) });
        const unl = parts('unlockSlot', { label: 'Unlock', btn: 'tx-btn ghost', disabled: locked || acct.slot === 0n, run: node => Wallet.slotAction('unlockSlot', $('#tk-yamt', root).value.replace(/,/g, ''), node) });
        const html = `<b class="mono">${dcy(acct.slot)}</b>
          <div class="tk-yd">
            <span>Yours. ${ok ? `Clears the ${dcy(th)} line.` : `${dcy(th - acct.slot)} short of the ${dcy(th)} line.`} ${locked ? `Locked until ${T.dShort(acct.unlock)} 00:00 UTC.` : acct.slot > 0n ? 'Free to unlock.' : ''}${acct.slot + acct.decay < th && Adapter.links().swapDecay ? ` <span class="ob-links ob-in mono">${obLink(Adapter.links().swapDecay, 'Swap $DECAY')}</span>` : ''}</span>
            <i class="tk-ybar" aria-hidden="true" style="--mark:${(mark * 100).toFixed(2)}%"><i style="width:${(fill * 100).toFixed(1)}%"></i></i>
            <div class="tk-yact"><div class="ep-in tk-yin"><input id="tk-yamt" inputmode="decimal" autocomplete="off" aria-label="Amount of $DECAY" value="${deflt}"><span>$DECAY</span></div>${reg.btn}${unl.btn}</div>
            <div class="tk-ymeta">${reg.meta}${unl.meta}</div>
          </div>`;
        if (row._html !== html) {
          row.innerHTML = html; row._html = html;
          const input = $('#tk-yamt', row);
          if (keep != null) input.value = keep;
          if (focused) input.focus();
        }
        rig.classList.add('has-yours');
        rig.style.setProperty('--yh', (row.offsetHeight + 10) + 'px');
      },
      keys(b, sb, rd) {
        bench = b; setBench = sb; if (rd) redraw = rd;
        const host = $('#tk-keys', root); let any = $('.tk-any', host);
        if (!me()) {
          any?.remove();
          if (bench.m?.pseudo) { bench.m = MK['xyz:NVDA'] || MARKETS[0]; setBench(); }
          return;
        }
        if (!any) {
          host.insertAdjacentHTML('beforeend', `<label class="tk-mk tk-any"><i class="tk-mk-pin"></i><b>Any index</b><span class="mono"><i>oraclePx(</i><input class="mono" inputmode="numeric" maxlength="6" placeholder="00000" aria-label="0x0807 oracle index"><i>)</i></span><em></em></label>`);
          any = $('.tk-any', host);
          const input = $('input', any);
          input.oninput = () => {
            input.value = input.value.replace(/\D/g, '').slice(0, 6);
            const idx = input.value === '' ? null : Number(input.value);
            if (idx == null) return;
            bench.m = pseudo(idx); setBench();
          };
          input.onfocus = () => { if (input.value !== '') { bench.m = pseudo(Number(input.value)); setBench(); } };
        }
      },
      bond(b, open) {
        bench = b;
        const m = b.m, L = b.L, line = $('#tk-bondline', root), post = $('#tk-post', line), acct = me();
        const any = $('.tk-any', root);
        if (any) {
          const keyed = $$('#tk-keys .tk-mk[data-m]', root).some(k => k.dataset.m === m.name);
          const idx = keyed ? null : tkIdx(m); any.classList.toggle('on', idx != null);
          const v = idx == null ? null : acct?.verified(idx);
          $('em', any).innerHTML = idx == null ? '' : esc(Adapter.name(idx).replace(/^xyz:/, '')) + (v == null ? '' : ` · <span class="${v ? '' : 'heat'}">${v ? 'verified' : 'not verified'}</span>`);
        }
        if (!acct) {
          if (post) {
            const waiting = Adapter.tokenWaiting();
            detach(post, waiting ? TOKEN_WAIT : `Post ${dcy(bondRaw())} $DECAY`, waiting ? null : () => Wallet.open());
            post.disabled = waiting;
          }
          return;
        }
        const idx = tkIdx(m), bond = bondRaw();
        // a bond this account posted and can take back
        const mine = (DATA.epochs.items || []).map(ep => ({ ep, row: marketOf(ep) }))
          .filter(x => x.row && x.row.index === idx && x.row.leverage === L && acct.bond(x.ep.epochId) > 0n)[0];
        const steps = $$('.tk-bs', line);
        if (mine) {
          const ep = mine.ep, w = Number(big(ep.wDecay)) / 1e16;
          steps[0].classList.add('mine'); steps[1].classList.add('mine');
          steps[0].innerHTML = `<span class="label">1 · Posted by you</span><b class="mono">createMarket(${idx}, ${L}, false)</b><p>${dcy(acct.bond(ep.epochId))} $DECAY went into the bond for ${T.wk(ep.t0)}.</p>`;
          steps[1].innerHTML = `<span class="label">2 · Ran</span><b class="mono">${T.wk(ep.t0)} · ${T.range(ep.t0)}</b><p>${ep.phase === 'SETTLED' ? `Settled. DECAY weight ${w.toFixed(2)}%.` : ep.phase === 'VOIDED' ? 'Voided. Every deposit comes back in full.' : 'No matched deposits, so nothing played.'}</p>`;
          const ret = $('.tk-fork > div:not(.burn)', line);
          ret.classList.add('mine');
          ret.innerHTML = `<b class="mono">bond returned</b><p>Your ${dcy(acct.bond(ep.epochId))} $DECAY is ready.</p>${bar('claimBond:' + ep.epochId, { label: 'Claim bond', btn: 'tx-btn', scope: 'bond:' + idx + ':' + L, run: node => Wallet.epochAction('claimBond', ep.epochId, null, node) })}`;
        }
        const after = trailing('bond:' + idx + ':' + L, line.innerHTML);
        if (after) $('.tk-act', line).insertAdjacentHTML('beforeend', after);
        if (open || !post) return;
        // single run or permanent: pick a branch of the fork (after your own bond is back)
        if (!mine) $$('.tk-fork > div', line).forEach((cell, i) => {
          cell.classList.add('pickable'); cell.classList.toggle('pick', i === Number(perm));
          cell.setAttribute('role', 'radio'); cell.setAttribute('aria-checked', i === Number(perm)); cell.tabIndex = 0;
          cell.onclick = event => { if (event.target.closest('[data-tx]')) return; perm = i === 1; setBench(); };
          cell.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); perm = i === 1; setBench(); } };
        });
        const verified = acct.verified(idx), short = acct.ready && acct.decay < bond;
        const note = !Adapter.deployed() ? 'Contracts are not deployed.' : tokenWaiting(acct) ? TOKEN_WAIT : !acct.ready ? waitText(acct) : verified === false ? 'Oracle index is not verified.' : short ? 'Insufficient token balance.' : '';
        if (!mine && steps[0]) $(':scope > b', steps[0]).textContent = `createMarket(${idx}, ${L}, ${perm})`;
        attach(post, 'post:' + idx + ':' + L, {
          label: perm ? `Burn ${dcy(bond)} $DECAY · permanent` : `Post ${dcy(bond)} $DECAY · one run`,
          disabled: Boolean(note) || verified !== true, note, scope: 'bond:' + idx + ':' + L, steps: acct.allow.decay < bond ? ['approve $DECAY', 'createMarket'] : ['createMarket'],
          run: node => Wallet.createMarket(idx, L, perm, node),
        });
        // not enough $DECAY for the bond: the status line points to the pair
        if (short && Adapter.links().swapDecay) post.nextElementSibling?.insertAdjacentHTML('beforeend', `<p class="ob-links ob-in mono">${obLink(Adapter.links().swapDecay, 'Swap $DECAY')}</p>`);
        post.classList.toggle('burn', perm);
      },
      destroy() { off.forEach(f => f()); },
    };
    const refresh = () => { ui.register(); if (bench) { ui.keys(bench, setBench); redraw(); } };
    document.addEventListener('decay:wallet', refresh); off.push(() => document.removeEventListener('decay:wallet', refresh));
    off.push(Adapter.on(refresh));
    requestAnimationFrame(() => {
      ui.register();
      let want = null; try { want = sessionStorage.getItem('decay.bond'); sessionStorage.removeItem('decay.bond'); } catch (_) {}
      if (want && bench) {
        const [idx, lev] = want.split(':').map(Number);
        bench.m = pseudo(idx); bench.L = lev; setBench();
        requestAnimationFrame(() => $('#tk-bondline', root)?.scrollIntoView({ block: 'center' }));
      }
    });
    return ui;
  }

  return { panelMode, nextPanel, missed, epoch, token, noRecord, claims, account, bar, lev, cardLink, reset() { TX.clear(); } };
})();
