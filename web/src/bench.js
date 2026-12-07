/* decay home: one story on one pinned stage.
   1 Plate      Same start. Same finish. Different payout. Two real weeks are lit.
   2 Proof      Those two weeks lift into two instruments. Their pins stay; the seven midnights between them are scrubbed by scroll.
   3 Stamp      The last midnight's stamp lifts into the stamp path: how every midnight is written, shown with today's.
   4 Archive    Each market's stamp settles into its row and 104 weeks fill in. Then every week sorts onto the SAT-500 rule.
   5 Next week  This week's ten markets sit at 100 : 100. The opening plate returns as the decision: will next week chop or run? */
const BN = {
  ORDER,
  AC: 0.004, AB: 0.2,
  ss(p, a, b) { const t = clamp((p - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); },
  lin(p, a, b) { return clamp((p - a) / (b - a), 0, 1); },
  short(m) { return m.label === 'S&P 500' ? 'S&P' : m.label; },
  seg(a, b) { return b.y < a.y - 1e-9 ? 'heat' : b.y > a.y + 1e-9 ? 'cool' : 'ink'; },
  COL: { heat: '255,110,40', cool: '96,145,255', ink: '214,220,226' },
  word(m) { const o = DATA.chain.oracle_0807[m.name] || {}, v = o.raw ? parseInt(o.raw, 16) : 0; if (!v) return null; const div = Math.pow(10, Math.round(Math.log10(v / m.cur.now))); return { raw: o.raw.replace(/^0x0+/, '0x…'), px: v / div }; },
  rel(el, pin) { const a = el.getBoundingClientRect(), b = pin.getBoundingClientRect(); return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height }; },
  paid(k) { const p = DC.payout(k.D); return k.D > 0 ? 'DECAY ' + p.decay.toFixed(2) : 'TREND ' + p.trend.toFixed(2); },
};
BN.A0 = Math.asinh(-0.07 / BN.AC); BN.A1 = Math.asinh(0.115 / BN.AC);
const TL = {
  heroOut: [0.04, 0.09], t1: [0.05, 0.12], pfIn: [0.10, 0.13], day: [0.15, 0.34], pfOut: [0.40, 0.43],
  t2: [0.40, 0.46], spIn: [0.42, 0.46], travel: [0.47, 0.55], spOut: [0.59, 0.61],
  t3: [0.59, 0.67], arIn: [0.62, 0.66], w2: [0.71, 0.78], sat: [0.74, 0.80], arOut: [0.85, 0.88], drop: [0.86, 0.89], ruleOut: [0.89, 0.91], endIn: [0.89, 0.93],
  keys: [['Plate', 0], ['Proof', 0.37], ['Stamp', 0.57], ['Archive', 0.685], ['Rule', 0.825], ['Next week', 0.965]],
  bounds: [0.09, 0.42, 0.60, 0.71, 0.87],
};

/* the closed weeks of every market, and the pairs that prove the thesis */
class Specimens {
  constructor() {
    this.rows = BN.ORDER.filter(n => MK[n]);
    this.cols = [...new Set(this.rows.flatMap(n => MK[n].weeks.map(w => w.t0)))].sort((a, b) => a - b);
    this.K = [];
    this.rows.forEach((n, r) => MK[n].weeks.forEach(w => this.K.push({ i: this.K.length, m: MK[n], w, D: w.run.D, r, c: this.cols.indexOf(w.t0), route: { id: n + '@' + w.t0, market: n, w, pts: w.run.pts } })));
    const byD = this.K.slice().sort((a, b) => a.D - b.D), st = {};
    byD.forEach((k, j) => { k.rank = j / (this.K.length - 1); const b = Math.round(Math.asinh(clamp(k.D, -0.07, 0.115) / BN.AC) / BN.AB); k.bin = b; k.stack = st[b] = (st[b] || 0) + 1; });
    this.maxStack = Math.max(...Object.values(st));
    const n = this.K.length;
    this.stats = { n, decay: this.K.filter(k => k.D > 0).length, trend: this.K.filter(k => k.D < 0).length, cap: this.K.filter(k => Math.abs(k.D) >= 0.05).length, first: this.cols[0] };
    // proof pairs: two markets, opposite payouts, nearly the same finish; score = smaller gap minus 1.5 × finish distance
    const L = [], K = this.K;
    for (let i = 0; i < K.length; i++) for (let j = i + 1; j < K.length; j++) { const a = K[i], b = K[j]; if (a.m === b.m || a.D * b.D >= 0) continue; const dm = Math.abs(a.w.run.move - b.w.run.move); L.push({ s: Math.min(Math.abs(a.D), Math.abs(b.D)) * 100 - dm * 150, a, b, dm }); }
    L.sort((x, y) => y.s - x.s); const used = new Set(); this.pairs = [];
    for (const q of L) { if (used.has(q.a.i) || used.has(q.b.i)) continue; used.add(q.a.i); used.add(q.b.i); this.pairs.push({ trend: q.a.D < 0 ? q.a : q.b, decay: q.a.D < 0 ? q.b : q.a, dm: q.dm }); if (this.pairs.length >= 8) break; }
  }
}

/* proof: two real weeks, same pins, scrubbed through their seven midnights */
class Proof {
  constructor(node, S, cb) {
    this.node = node; this.S = S; this.cb = cb; this.pi = 0; this.d = -1;
    const panel = s => `<div class="pf" id="pf-${s}"><div class="pf-ph"><b class="pf-m"></b><span class="pf-w mono"></span><span class="pf-mv mono"></span></div>
      <div class="pf-plate plate"></div><div class="pf-strip"><canvas></canvas></div>
      <div class="pf-led mono"><div class="lh"><span></span><span>r<sub>k</sub></span><span>×(1+3r)</span><span>3× daily</span><span>3× ends</span><span>D</span></div>${[1, 2, 3, 4, 5, 6, 7].map(k => `<div class="lr" data-k="${k}"></div>`).join('')}</div>
      <div class="pf-out"></div></div>`;
    node.innerHTML = `<div class="pf-top"><div class="pf-hd"><div class="label">Proof · two real weeks at 3×</div><h2 class="engr" id="pf-h2"></h2><p id="pf-mech"></p></div>
        <div class="pf-sw"><button id="pf-prev" aria-label="Previous pair">‹</button><span class="mono" id="pf-n"></span><button id="pf-next" aria-label="Next pair">›</button></div></div>
      <div class="pf-days"><div class="pf-rail"><i id="pf-cur"></i>${[0, 1, 2, 3, 4, 5, 6, 7].map(k => `<span style="left:${k / 7 * 100}%">S${k}</span>`).join('')}</div><span class="mono" id="pf-dl"></span></div>
      <div class="pf-g">${panel('t')}${panel('d')}</div>`;
    $('#pf-prev', node).onclick = () => cb.pair(this.pi - 1); $('#pf-next', node).onclick = () => cb.pair(this.pi + 1);
    this.P = {};
    for (const s of ['t', 'd']) {
      const root = $('#pf-' + s, node), plate = new Plate($('.pf-plate', root), { inner: 0, rails: false, payScale: false, hoverable: false, crosshair: false, reveal: false, padT: 12, padB: 40, padL: 40, padR: 16, ghostAlpha: 0.9, metalSeed: s === 't' ? 13 : 17 });
      const cv = $('.pf-strip canvas', root); this.P[s] = { root, plate, cv, g: cv.getContext('2d') };
    }
    this.ro = new ResizeObserver(() => { if (node.isConnected) this.drawStrips(); }); this.ro.observe($('.pf-g', node));
  }
  destroy() { this.ro.disconnect(); }
  set visible(v) { for (const s of ['t', 'd']) this.P[s].plate.visible = v; }
  setPair(i) {
    const n = this.S.pairs.length; this.pi = (i + n) % n; const pr = this.S.pairs[this.pi];
    let xs = [], ys = []; for (const k of [pr.trend, pr.decay]) for (const q of k.route.pts) { xs.push(q.x); ys.push(q.y); }
    // zoomed to this pair: linear y, 1.3 × the widest gap either week reaches (the ±5%p caps live on the gap meter below)
    const span = Math.max(1 - Math.min(...xs), Math.max(...xs) - 1) + 0.03, z = Math.max(0.012, Math.max(...ys.map(Math.abs)) * 1.3), yr = [-z, z];
    for (const [s, k] of [['t', pr.trend], ['d', pr.decay]]) {
      const P = this.P[s]; P.k = k; P.plate.o.xr = [1 - span, 1 + span]; P.plate.o.yr = yr; P.plate.setRoutes([k.route]);
      $('.pf-m', P.root).textContent = k.m.label; $('.pf-w', P.root).textContent = `${T.wk(k.w.t0)} · ${T.range(k.w.t0)} · ${k.m.kind}`; $('.pf-mv', P.root).textContent = `S0 → S7 ${F.pct(k.w.run.move)}`;
      const S = k.w.S; P.sr = [Math.min(...S), Math.max(...S)]; const pad = (P.sr[1] - P.sr[0]) * 0.14 || S[0] * 0.01; P.sr = [P.sr[0] - pad, P.sr[1] + pad];
      $$('.lr', P.root).forEach(r => { const j = +r.dataset.k, q = k.route.pts[j], rr = S[j] / S[j - 1] - 1;
        r.innerHTML = `<span>S${j}</span><span>${F.pct(rr)}</span><span>${Math.max(1 + 3 * rr, 0.05).toFixed(4)}</span><span>${q.comp.toFixed(4)}</span><span>${q.lin.toFixed(4)}</span><span class="${F.side(q.D)}">${F.pp(q.D)}</span>`; });
    }
    const avg = (pr.trend.w.run.move + pr.decay.w.run.move) / 2;
    $('#pf-h2', this.node).textContent = `Both ended near ${F.pct(avg, 1)}. One went to TREND, one to DECAY.`;
    $('#pf-n', this.node).textContent = `pair ${this.pi + 1} / ${n}`;
    this.d = -1;
  }
  setDay(d) {
    if (Math.abs(d - this.d) < 0.002) return; this.d = d; const n = Math.floor(d + 1e-6), pr = this.S.pairs[this.pi];
    for (const s of ['t', 'd']) {
      const P = this.P[s], pts = P.k.route.pts, part = pts.slice(0, Math.min(7, n) + 1);
      if (n < 7) { const a = pts[n], b = pts[n + 1], f = d - n; if (f > 0.001) part.push({ x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f) }); }
      P.plate.focus = part.length > 1 ? { id: 'part', pts: part } : null;
      $$('.lr', P.root).forEach(r => r.classList.toggle('on', +r.dataset.k <= n));
      const out = $('.pf-out', P.root), done = n >= 7;
      P.root.classList.toggle('paid-trend', done && P.k.D < 0); P.root.classList.toggle('paid-decay', done && P.k.D > 0);
      if (done) { const p = DC.payout(P.k.D); out.innerHTML = `<div class="o1"><span class="label">scored at S7 · gap D</span><b class="mono ${F.side(P.k.D)}">${F.pp(P.k.D)}</b></div><div class="o2">${splitBar(p.w, true)}<div class="mono"><span class="decay">DECAY ${p.decay.toFixed(2)}</span><span class="trend">TREND ${p.trend.toFixed(2)}</span></div></div>`; }
      else { const Dn = pts[n].D, x = clamp(0.5 + Dn / 0.10, 0, 1); out.innerHTML = `<div class="o1"><span class="label">gap D after S${n}</span><b class="mono ${F.side(Dn)}">${F.pp(Dn)}</b></div><div class="o2"><div class="meter"><i class="mid"></i><i class="pt ${F.side(Dn)}" style="left:${(x * 100).toFixed(1)}%"></i></div><div class="mono"><span>−5%p · TREND takes all</span><span>DECAY takes all · +5%p</span></div></div>`; }
    }
    $('#pf-cur', this.node).style.left = (d / 7 * 100).toFixed(2) + '%';
    $('#pf-dl', this.node).textContent = n < 1 ? 'S0 · both weeks pinned' : n < 7 ? `midnight ${n} of 7 · 3× resets` : 'S7 · settled';
    const T_ = pr.trend, D_ = pr.decay, m = $('#pf-mech', this.node);
    if (n < 1) m.textContent = `Same 3× leverage, finishes ${(pr.dm * 100).toFixed(2)}%p apart. 3× counted from the ends sees only the two pins, so it nearly ties. Scroll through the seven midnights between them.`;
    else if (n < 7) m.textContent = `Midnight S${n}. Each week's 3× resets to the new price. Gap so far ${T_.m.label} ${F.pp(T_.route.pts[n].D)}, ${D_.m.label} ${F.pp(D_.route.pts[n].D)}.`;
    else m.textContent = `${T_.m.label} ran, so its daily 3× compounded past the ends and scored ${BN.paid(T_)}. ${D_.m.label} chopped, so its daily 3× fell behind and scored ${BN.paid(D_)}.`;
    this.drawStrips();
  }
  // the S7 rivet on the TREND panel's strip, relative to the stage
  s7(pin) { const P = this.P.t; if (!P.k) return null; const r = BN.rel(P.cv, pin), S = P.k.w.S; return { x: r.x + this.sx(7, r.w), y: r.y + this.sy(P, S[7], r.h) }; }
  sx(k, w) { return 30 + k / 7 * (w - 60); }
  sy(P, v, h) { return 12 + (P.sr[1] - v) / (P.sr[1] - P.sr[0]) * (h - 30); }
  drawStrips() {
    const n = Math.floor(Math.max(0, this.d) + 1e-6), f = Math.max(0, this.d) - n;
    for (const s of ['t', 'd']) {
      const P = this.P[s]; if (!P.k) continue; const r = P.cv.parentNode.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2), w = r.width, h = r.height; if (w < 10 || h < 10) continue;
      if (P.cv.width !== Math.round(w * dpr) || P.cv.height !== Math.round(h * dpr)) { P.cv.width = Math.round(w * dpr); P.cv.height = Math.round(h * dpr); P.cv.style.width = w + 'px'; P.cv.style.height = h + 'px'; }
      const g = P.g, S = P.k.w.S, X = k => this.sx(k, w), Y = v => this.sy(P, v, h), roomy = w > 420;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.font = `${roomy ? 10.5 : 9.5}px "Fragment Mono", monospace`; g.textAlign = 'center';
      const al = k => k === 0 ? ['left', -6] : k === 7 ? ['right', 6] : ['center', 0];
      for (let k = 0; k < 8; k++) { const [a, o] = al(k); g.textAlign = a; g.fillStyle = 'rgba(150,160,170,0.7)'; g.fillText('S' + k, X(k) + o, h - 4); }
      g.textAlign = 'center';
      g.strokeStyle = 'rgba(220,226,232,0.3)'; g.setLineDash([3, 5]); g.beginPath(); g.moveTo(X(0), Y(S[0])); g.lineTo(X(7), Y(S[7])); g.stroke(); g.setLineDash([]);
      g.lineWidth = 2; g.lineJoin = 'round';
      for (let k = 1; k <= Math.min(7, n + 1); k++) { const c = S[k] < S[k - 1] ? '255,120,60' : '120,165,255', t = k <= n ? 1 : f; if (t <= 0) continue; g.strokeStyle = `rgba(${c},0.95)`; g.beginPath(); g.moveTo(X(k - 1), Y(S[k - 1])); g.lineTo(lerp(X(k - 1), X(k), t), lerp(Y(S[k - 1]), Y(S[k]), t)); g.stroke(); }
      for (let k = 0; k < 8; k++) { const on = k <= n || k === 7, x = X(k), y = Y(S[k]), pin = k === 0 || k === 7, R = pin ? 6.5 : 4.5;
        if (!on) { g.strokeStyle = 'rgba(200,208,216,0.25)'; g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.stroke(); continue; }
        const gr = g.createRadialGradient(x - R * 0.35, y - R * 0.35, 0, x, y, R); gr.addColorStop(0, '#fff'); gr.addColorStop(0.6, pin ? '#c9d0d7' : '#9aa3ac'); gr.addColorStop(1, '#2b3036'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fill();
        if (pin) { g.fillStyle = '#14171a'; g.beginPath(); g.arc(x, y, 2.2, 0, Math.PI * 2); g.fill(); }
        if (pin || (roomy && k <= n)) { const [a, o] = al(k); g.textAlign = a; g.fillStyle = 'rgba(225,230,235,0.85)'; g.fillText(F.px(S[k]), x + o, y - R - 6 < 10 ? y + R + 13 : y - R - 6); g.textAlign = 'center'; } }
    }
  }
}

/* stamp: how every midnight is written, shown with today's 00:00 stamp for one market */
class StampPath {
  constructor(node, S, cb) {
    this.node = node; this.S = S; this.cb = cb; this.q = 0;
    node.innerHTML = `
      <div class="sp-top"><div class="sp-h"><div class="label">Every midnight · 00:00 UTC</div><h2 class="engr">Each stamp is written once.</h2>
        <p id="sp-p"></p></div><div class="sp-k label" id="sp-k"></div></div>
      <div class="rail" id="rail"><i class="rail-line"></i><i class="rail-dot" id="rail-dot"></i>
        <div class="stn"><span class="stn-n mono">01</span><span class="label">REF-0807 · HyperEVM</span><b class="mono" id="st0b"></b><em class="mono" id="st0e"></em><p id="st0p"></p></div>
        <div class="stn"><span class="stn-n mono">02</span><span class="label">RELAY · first read 00:00–00:10</span><b class="mono" id="st1b"></b><em class="mono" id="st1e"></em><p>RelayOracle keeps the first read of the day. A retry sends the same value again, so a later send cannot replace it.</p></div>
        <div class="stn"><span class="stn-n mono">03</span><span class="label">INBOX · Elysium canonical</span><b class="mono">0xce59…2cff</b><em class="mono" id="st2e"></em><p>A retryable ticket carries the stamp into Elysium. The vault only accepts the relay's L1 alias as sender.</p></div>
        <div class="stn"><span class="stn-n mono">04</span><span class="label">VAULT · ABORT-2H</span><b class="mono" id="st3b"></b><em class="mono" id="st3e"></em><p>Accepted until 02:00 and stored under this market's index and day. If a stamp never arrives, anyone can void the week and every deposit comes back.</p></div>
      </div>
      <div class="tl"><div class="tl-rail"><i class="tl-rec"></i><i class="tl-ok"></i><i class="tl-now" id="tl-now"></i></div>
        <div class="tl-lab mono"><span>00:00 stamp</span><span>00:10 record window closes</span><span>02:00 arrival deadline · ABORT-2H</span></div></div>
      <div class="s0"><div class="s0-h"><span class="label">${T.wk(RUN_T0)} · ${T.dShort(MK[S.rows[0]].cur.t0)} 00:00 UTC price per market</span><span class="mono" id="s0-next"></span></div>
        <div class="s0-g">${S.rows.map(n => { const m = MK[n]; return `<button class="s0c" data-m="${n}"><span class="label">${m.label}</span><b class="mono">${Adapter.value(() => F.px(m.cur.S0))}</b><i class="mono">idx ${m.idx0807}</i></button>`; }).join('')}</div></div>`;
    $$('.s0c', node).forEach(b => b.onclick = () => this.show(MK[b.dataset.m]));
    this.off = Ticker.add(() => this.frame());
  }
  destroy() { this.off(); }
  // the stamp waits in the gap in front of each station, clear of its label and number
  stops() { const s = $$('.stn', this.node), vert = innerWidth < 760; return s.map((e, i) => { const gap = i ? (vert ? e.offsetTop - (s[i - 1].offsetTop + s[i - 1].offsetHeight) : e.offsetLeft - (s[i - 1].offsetLeft + s[i - 1].offsetWidth)) : 22; return (vert ? e.offsetTop : e.offsetLeft) - gap / 2; }); }
  anchor(pin) { const r = BN.rel($('#rail', this.node), pin), st = this.stops(); return innerWidth < 760 ? { x: r.x + 23, y: r.y + st[0] } : { x: r.x + st[0], y: r.y + 30 }; }
  chips(pin) { return $$('.s0c', this.node).map(b => ({ name: b.dataset.m, r: BN.rel(b, pin) })); }
  show(m, flash = true) {
    this.m = m; const wd = BN.word(m);
    $('#sp-p', this.node).textContent = `Every stamp takes this path, from Hyperliquid's own oracle on HyperEVM to the vault on Elysium. Shown here for ${m.label} at ${T.dShort(m.cur.t0)} 00:00 UTC. Anyone can send it; the first read is kept.`;
    $('#sp-k', this.node).textContent = `${m.label} · ${T.wk(RUN_T0)} · ${T.dShort(m.cur.t0)} 00:00 UTC`;
    $('#st0b', this.node).textContent = `oraclePx(${m.idx0807})`; $('#st0e', this.node).textContent = wd ? `${wd.raw} → ${F.px(wd.px)}` : '·';
    const ru = (DATA.chain.oracle_0807[m.name] || {}).read_utc, day = m.cur.t0;
    const idx = Adapter.index(m), mine = (DATA.epochs?.items || []).filter(ep => DATA.epochs.markets?.find(row => row.marketId === ep.marketId)?.index === idx);
    const stored = Adapter.dailyPrice(m, day), first = Math.min(...mine.map(ep => ep.t0)), early = !(day >= first);
    // no stored price yet: say so, and when this market's first stamp is (its stamps start with its first epoch)
    const none = early ? (Number.isFinite(first) ? `not recorded · first stamp ${T.dShort(first)} 00:00 UTC` : 'not recorded yet') : T.now() < day + 2 * 3600000 ? `not recorded yet · until ${T.dShort(day)} 02:00` : 'not recorded';
    const where = stored !== null ? 'The 00:00 price is in station 02.' : early && Number.isFinite(first) ? `Station 02 records the 00:00 price from ${T.dShort(first)}.` : 'Station 02 shows the 00:00 price once it is recorded.';
    $('#st0p', this.node).textContent = ru ? `HyperCore's own oracle, read through the precompile at 0x…0807. This live word was read ${T.dShort(Date.parse(ru))} at ${ru.slice(11, 16)} UTC. ${where}` : `HyperCore's own oracle, read through the precompile at 0x…0807. This live word was read at HyperEVM block ${F.int(DATA.chain.hyperevm_block)}, ${T.dShort(Date.parse(DATA.chain.utc))} at ${DATA.chain.utc.slice(11, 16)} UTC. ${where}`;
    $('#st1b', this.node).textContent = `recordedPx[${m.idx0807}][${T.dShort(day)}]`; $('#st1e', this.node).textContent = stored === null ? none : `= ${F.px(stored)}`;
    $('#st2e', this.node).textContent = `createRetryableTicket(index ${m.idx0807})`;
    $('#st3b', this.node).textContent = `recordStep(${m.idx0807}, ${T.dShort(day)}, px)`; $('#st3e', this.node).textContent = stored === null ? none : `dailyPx = ${F.px(stored)} · ≤ ${T.dShort(day)} 02:00`;
    for (const id of ['#st1e', '#st3e']) $(id, this.node).classList.toggle('none', stored === null);
    $$('.s0c', this.node).forEach(b => b.classList.toggle('on', b.dataset.m === m.name));
    if (flash) { const r = $('#rail', this.node); r.classList.remove('flash'); void r.offsetWidth; r.classList.add('flash'); }
  }
  frame() {
    if (!this.node.isConnected) return;
    const q = this.q, vert = innerWidth < 760;
    $$('.stn', this.node).forEach((s, i) => { s.classList.toggle('lit', q > 0 && q >= i / 3 - 0.02); s.classList.toggle('hot', q > 0 && q >= i / 3 - 0.02 && q < i / 3 + 0.3); });
    const dot = $('#rail-dot', this.node), st = this.stops(), f = q * 3, i = Math.min(2, Math.floor(f)), at = st.length ? lerp(st[i], st[i + 1], f - i) : 0;
    dot.style.left = vert ? '' : at + 'px'; dot.style.top = vert ? at + 'px' : ''; dot.style.opacity = q > 0 ? 1 : 0;
    const mm = (T.now() % DAY) / 60000, now = $('#tl-now', this.node); now.style.left = clamp(mm / 150 * 100, 0, 100) + '%'; now.dataset.after = mm > 150 ? '1' : '';
    $('#s0-next', this.node).textContent = 'next stamp S' + T.nextK() + ' in ' + T.hms(T.toNextStamp());
  }
}

/* take part: the places on this site where users and holders act */
class NextWeek {
  constructor(node, S, cb) {
    this.node = node; this.S = S; this.cb = cb; this.side = null; this.m = MK.BTC;
    const B = TK_RULES;
    node.innerHTML = `
      <div class="nw-h"><div class="label">${Adapter.value(() => `${T.wk(RUN_T0)} ${FLAGSHIP.some(n => Adapter.running(MK[n])) ? 'running' : 'this week'} · ${T.wk(LOAD_T0)} ${FLAGSHIP.some(n => Adapter.loading(MK[n])) ? 'loading' : 'next'}`)}</div><h2 class="engr">Back a side in ${T.wk(LOAD_T0)}.</h2>
        <p>${T.wk(LOAD_T0)} opens at the ${T.dShort(LOAD_T0)} 00:00 UTC stamp on Elysium. Deposits load until then. Registered $DECAY fills first, and a $DECAY bond opens a new market.</p></div>
      <div class="nw-band" id="nw-band"><div class="mid"><span class="label" id="nw-wk"></span><div class="mid-r">${[0, 1, 2, 3, 4, 5, 6, 7].map(k => `<span class="md"><i></i><b class="mono">S${k}</b><em class="mono"></em></span>`).join('')}</div><span class="mono" id="nw-cd"></span></div></div>
      <div class="nw-lanes">
        <div class="lane lane-a"><span class="label">Deposit USDC · ${T.wk(LOAD_T0)}</span><b>Back a side</b>
          <div class="sides"><button class="side run" data-side="trend"><b>TREND</b><i>the week runs</i></button><button class="side chop" data-side="decay"><b>DECAY</b><i>the week chops</i></button></div>
          <div class="nw-mk">${S.rows.map(n => { const m = MK[n], sd = Adapter.pool(Adapter.loading(m)).seeded; return `<button class="nk${sd ? ' seed' : ''}" data-m="${n}"><b>${BN.short(m)}</b><span class="mono">${Adapter.value(() => { const p = Adapter.pool(Adapter.loading(m)); return p.seeded ? F.int(p.vD) + '·' + F.int(p.vT) : 'bond'; })}</span></button>`; }).join('')}</div>
          <a class="go" id="nw-go" href="#epochs"></a></div>
        <div class="lane lane-b"><span class="label">Register $DECAY</span><b>Fill first</b><p>${Adapter.value(() => `Wallets that register ${F.int(B.THRESH)} $DECAY fill the first ${Math.round(B.SLOT * 100)}% of a crowded side's matched size.`)}</p><a class="go2" href="#token">Register $DECAY →</a></div>
        <div class="lane lane-c"><span class="label">Bond $DECAY</span><b>Open a market</b><p>${Adapter.value(() => `Post ${F.int(B.BOND)} $DECAY to open a market on any verified oracle index, at 2×, 3× or 5×. A single run returns the bond. A permanent listing burns it.`)}</p><a class="go2" href="#token">Open a market →</a></div>
      </div>
      <div class="nw-foot"><div class="cph">${MARK}<div class="cph-t"><span class="mono"><i class="cph-n">decay · </i>Elysium 99901 · block ${Adapter.value(() => F.int(DATA.chain.elysium_block))}</span>${extLinks()}</div></div>
        <nav><a href="#epochs">Epochs</a><a href="#record">Record · ${S.stats.n} weeks</a><a href="#token">$DECAY</a><a href="#docs">Rule book</a></nav>
        <button class="cw" id="nw-cw">Connect wallet</button></div>`;
    $$('.side', node).forEach(b => b.onclick = () => this.setSide(this.side === b.dataset.side ? null : b.dataset.side));
    $$('.nk', node).forEach(b => b.onclick = () => this.setMarket(MK[b.dataset.m]));
    $('#nw-go', node).addEventListener('click', () => { if (this.side) try { sessionStorage.setItem('decay.side', this.side); } catch (e) {} });
    $('#nw-cw', node).onclick = () => Wallet.open();
    this.setMarket(this.m); this.setSide(null);
    this.offData = Adapter.on(() => this.cta());
    this.strip();
    this.off = Ticker.add(() => { const c = $('#nw-cd', node); if (c) c.textContent = 'next stamp S' + T.nextK() + ' in ' + T.hms(T.toNextStamp()); this.strip(); });
  }
  destroy() { this.off(); this.offData(); }
  // midnights already past are done, the coming one is next; redrawn when the day or the running week changes
  strip() {
    const k1 = T.nextK(), key = RUN_T0 + ':' + k1; if (key === this.sk) return; this.sk = key;
    $('#nw-wk', this.node).textContent = `${T.wk(RUN_T0)} on the plate · seven midnights`;
    $$('.md', this.node).forEach((s, k) => { s.className = 'md' + (k < k1 ? ' done' : k === k1 ? ' next' : ''); $('em', s).textContent = T.dShort(RUN_T0 + k * DAY); });
  }
  band(pin) { return BN.rel($('#nw-band', this.node), pin); }
  setSide(s) { this.side = s; $$('.side', this.node).forEach(b => b.classList.toggle('on', b.dataset.side === s)); this.cta(); if (this.cb.side) this.cb.side(s); }
  setMarket(m) { this.m = m; $$('.nk', this.node).forEach(b => b.classList.toggle('on', b.dataset.m === m.name)); this.cta(); if (this.cb.market) this.cb.market(m); }
  cta() { const a = $('#nw-go', this.node); a.href = '#epoch-' + this.m.slug; a.textContent = this.side ? `Load ${T.wk(LOAD_T0)} · ${this.m.label} · ${this.side.toUpperCase()} →` : `Load ${T.wk(LOAD_T0)} · ${this.m.label} →`; a.classList.toggle('ready', !!this.side); }
}

/* the stage: backdrop, the hand-overs, the archive and the rule */
class Stage {
  constructor(o) {
    Object.assign(this, o);   // S, section, pin, plate, proof, path, next, dom {...}
    this.cv = el('canvas', 'ar-cv'); this.pin.insertBefore(this.cv, this.plate.host.nextSibling); this.g = this.cv.getContext('2d');
    this.fx = el('canvas', 'fx-cv'); this.pin.appendChild(this.fx); this.fg = this.fx.getContext('2d');
    this.p = 0; this.t = 0; this.hov = -1; this.boxes = null; this.hv = -1; this.mode = 'hook';
    this.cv.addEventListener('pointermove', e => { const r = this.cv.getBoundingClientRect(); this.ptr = [e.clientX - r.left, e.clientY - r.top]; this.pick(); });
    this.cv.addEventListener('pointerleave', () => { this.ptr = null; this.hov = -1; this.cv.style.cursor = ''; });
    this.ro = new ResizeObserver(() => { if (this.pin.isConnected) this.resize(); }); this.ro.observe(this.pin); this.resize();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (this.pin.isConnected) this.resize(); });
    this.off = Ticker.add(dt => this.frame(dt));
  }
  destroy() { this.ro.disconnect(); this.off(); }
  go(p) { const y = this.section.offsetTop + p * (this.section.offsetHeight - innerHeight); window.scrollTo({ top: Math.max(0, y), behavior: RM ? 'auto' : 'smooth' }); }
  headText(v) {
    const s = this.S.stats;
    return v ? ['SAT-500 · the split rule', 'Where every week landed.', `Inside ±5%p the 200 USDC pool splits in proportion. Past it, one side takes all. ${s.decay} weeks went to DECAY, ${s.trend} to TREND, ${s.cap} hit the cap.`]
      : [`Archive · ${this.S.rows.length} markets × ${this.S.cols.length} weeks`, 'Every closed week, the same rule.', `${s.n} weeks since ${T.dShort(s.first)}, each scored from Hyperliquid's 00:00 UTC prices. The two weeks you just read are marked.`];
  }
  setHead(v) { if (v === this.hv) return; this.hv = v; const h = this.dom.head, C = this.headText(v); $('.label', h).textContent = C[0]; $('h2', h).textContent = C[1]; $('p', h).textContent = C[2]; }
  headHeight() { const keep = this.hv; let mh = 0; for (const v of [0, 1]) { this.hv = -1; this.setHead(v); mh = Math.max(mh, this.dom.head.offsetHeight); } this.hv = -1; this.setHead(keep < 0 ? 0 : keep); return mh; }
  resize() {
    const r = this.pin.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = Math.max(10, r.width); this.h = Math.max(10, r.height); this.dpr = dpr;
    for (const c of [this.cv, this.fx]) { c.width = Math.round(this.w * dpr); c.height = Math.round(this.h * dpr); c.style.width = this.w + 'px'; c.style.height = this.h + 'px'; }
    this.metal = Metal.get(this.w, this.h, dpr, this.plate.o.metalSeed);
    this.desk = this.w >= 900; this.layout();
  }
  layout() {
    const W = this.w, H = this.h, d = this.desk;
    const x0 = d ? 32 : 12, x1 = W - (d ? 32 : 12);
    const y0 = this.dom.head.offsetTop + this.headHeight() + (d ? 22 : 12), y1 = H - (d ? 26 : 16);
    this.area = { x0, x1, y0, y1 };
    // the two proof weeks' pills hang in a band under the grid, so they never cover a row label or a cell
    const lw = d ? 70 : 42, hdr = d ? 24 : 18, nc = this.S.cols.length, nr = this.S.rows.length, pb = d ? 58 : 2 * 36 + 26;
    const cw = (x1 - x0 - lw) / nc, ch = Math.min((y1 - pb - y0 - hdr) / nr, cw * (d ? 0.62 : 1.5));
    const gh = hdr + ch * nr, gy = y0 + Math.max(0, (y1 - pb - y0 - gh) / 2);
    this.grid = { x: x0 + lw, y: gy + hdr, cw, ch, hdr, top: gy }; this.pillY = gy + gh + (d ? 14 : 12);
    const hx0 = x0 + 8, hx1 = x1 - 8, axisY = y1 - (d ? 36 : 32), nb = (BN.A1 - BN.A0) / BN.AB;
    const bw = Math.min(34, (hx1 - hx0) / nb * 0.9), bh = Math.min(bw * 0.6, (axisY - y0) * 0.46 / this.S.maxStack);
    this.hist = { x0: hx0, x1: hx1, axisY, bw, bh, satY0: y0 + 24, satY1: axisY - this.S.maxStack * bh * 1.1 - 30 };
  }
  yN(y) { const s = 0.05, a = 0.7; if (Math.abs(y) <= s) return y / s * a; return Math.sign(y) * (a + (1 - a) * Math.min(1, (Math.abs(y) - s) / 0.07)); }
  Ax(a) { const h = this.hist; return h.x0 + (a - BN.A0) / (BN.A1 - BN.A0) * (h.x1 - h.x0); }
  Dx(D) { return this.Ax(Math.asinh(clamp(D, -0.07, 0.115) / BN.AC)); }
  Wy(w) { const h = this.hist; return h.satY1 - w * (h.satY1 - h.satY0); }
  gbox(k) { const G = this.grid; return { cx: G.x + (k.c + 0.5) * G.cw, cy: G.y + (k.r + 0.5) * G.ch, w: G.cw * 0.92, h: G.ch * 0.84 }; }
  rbox(k) { const h = this.hist; return { cx: this.Ax(k.bin * BN.AB), cy: h.axisY - (k.stack - 0.5) * h.bh * 1.1, w: h.bw, h: h.bh }; }
  rowAnchor(r) { const G = this.grid; return { x: G.x - 10, y: G.y + (r + 0.5) * G.ch }; }
  blend(k, i1, i2) {
    const G = this.gbox(k), R = this.rbox(k), A = this.rowAnchor(k.r);
    const box = { cx: lerp(G.cx, R.cx, i2), cy: lerp(G.cy, R.cy, i2), w: lerp(G.w, R.w, i2), h: lerp(G.h, R.h, i2) };
    if (i1 < 1) { box.cx = lerp(A.x, box.cx, i1); box.cy = lerp(A.y, box.cy, i1); box.w *= i1; box.h *= i1; }
    const sx = box.w * 0.9 / 0.5, sy = box.h * 0.38;
    return { pts: k.route.pts.map(q => [box.cx + (q.x - 1) * sx, box.cy - this.yN(q.y) * sy]), box };
  }
  pick() {
    if (!this.ptr || !this.boxes) { this.hov = -1; this.cv.style.cursor = ''; return; }
    const [px, py] = this.ptr; let best = -1;
    this.boxes.forEach((b, i) => { const x = b.box; if (Math.abs(px - x.cx) <= x.w / 2 + 1 && Math.abs(py - x.cy) <= x.h / 2 + 1) best = i; });
    this.hov = best; this.cv.style.cursor = best >= 0 ? 'help' : '';
  }
  frame(dt) {
    if (!this.pin.isConnected) return; this.t += RM ? 0 : dt;
    const r = this.section.getBoundingClientRect(); this.pt = clamp(-r.top / Math.max(1, r.height - innerHeight), 0, 1);
    this.p += (this.pt - this.p) * (RM ? 1 : Math.min(1, dt / 80));
    if (r.bottom < 0 || r.top > innerHeight) return;
    this.draw();
  }
  layer(n, a, dy) { n.style.opacity = a; n.style.visibility = a > 0.01 ? 'visible' : 'hidden'; n.style.transform = dy ? `translateY(${dy.toFixed(1)}px)` : ''; n.classList.toggle('live', a > 0.9); }
  draw() {
    const p = this.p, ss = BN.ss, D = this.dom;
    const w = {
      HK: 1 - ss(p, ...TL.heroOut), T1: ss(p, ...TL.t1), PF: ss(p, ...TL.pfIn) * (1 - ss(p, ...TL.pfOut)), DAY: 7 * BN.lin(p, ...TL.day),
      T2: ss(p, ...TL.t2), SP: ss(p, ...TL.spIn) * (1 - ss(p, ...TL.spOut)), Q: ss(p, ...TL.travel),
      T3: ss(p, ...TL.t3), AH: ss(p, ...TL.arIn) * (1 - ss(p, ...TL.arOut)), W2: ss(p, ...TL.w2), SAT: ss(p, ...TL.sat), AO: ss(p, ...TL.arOut), DROP: ss(p, ...TL.drop), RO: ss(p, ...TL.ruleOut), END: ss(p, ...TL.endIn),
    };
    // the plate: the hook at the start, the decision at the end
    const mode = p > 0.5 ? 'end' : 'hook'; if (mode !== this.mode) { this.mode = mode; this.onMode(mode); }
    const PL = mode === 'hook' ? w.HK : w.END; this.PL = PL;
    this.plate.host.style.opacity = PL; this.plate.visible = PL > 0.005; this.plate.host.style.pointerEvents = PL > 0.6 ? '' : 'none';
    for (const n of [D.copy, D.legend, D.hint]) n.style.opacity = w.HK; D.cta.style.opacity = w.HK; D.cta.style.visibility = w.HK > 0.02 ? 'visible' : 'hidden';
    this.layer(D.pf, w.PF, (1 - ss(p, ...TL.pfIn)) * 20); this.proof.visible = w.PF > 0.01; if (w.PF > 0.01) this.proof.setDay(w.DAY);
    this.layer(D.sp, w.SP, (1 - ss(p, ...TL.spIn)) * 20); this.path.q = w.Q;
    D.head.style.opacity = w.AH; D.head.style.visibility = w.AH > 0.02 ? 'visible' : 'hidden'; this.setHead(w.W2 > 0.5 ? 1 : 0);
    this.layer(D.end, w.END, (1 - w.END) * 20);
    this.cv.style.pointerEvents = w.T3 >= 1 && w.AO < 0.05 ? 'auto' : 'none';
    const ka = ss(p, 0.08, 0.12); D.keys.style.opacity = ka; D.keys.style.visibility = ka > 0.02 ? 'visible' : 'hidden';
    const on = TL.bounds.filter(v => p >= v).length; if (on !== this.key) { this.key = on; $$('button', D.keys).forEach((b, i) => b.classList.toggle('on', i === on)); }
    // canvases
    const g = this.g, W = this.w, H = this.h; g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, W, H); this.fg.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); this.fg.clearRect(0, 0, W, H);
    const bg = 1 - PL; if (bg < 0.005) { this.boxes = null; return; }
    g.globalAlpha = bg; g.drawImage(this.metal, 0, 0, W, H);
    const lx = this.ptr ? this.ptr[0] : W * (0.5 + 0.32 * Math.sin(this.t / 9000)), sh = g.createLinearGradient(lx - 300, 0, lx + 300, 0);
    sh.addColorStop(0, 'rgba(230,236,242,0)'); sh.addColorStop(0.5, 'rgba(230,236,242,0.05)'); sh.addColorStop(1, 'rgba(230,236,242,0)');
    g.globalCompositeOperation = 'screen'; g.fillStyle = sh; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    if (w.T1 > 0 && w.T1 < 1) this.lift(w.T1);
    if (w.T2 > 0 && w.T2 < 1) this.stampFlight(w.T2);
    if (w.T3 > 0 && w.RO < 1) this.archive(w);
    else this.boxes = null;
  }
  onMode(mode) { if (this.onModeCb) this.onModeCb(mode); }
  // 1 → 2: the pair lifts off the plate onto the two proof instruments, point for point
  lift(t) {
    const g = this.g, pr = this.S.pairs[this.proof.pi], hp = this.plate;
    for (const [s, k] of [['t', pr.trend], ['d', pr.decay]]) {
      const P = this.proof.P[s].plate, o = BN.rel(P.host, this.pin), pts = k.route.pts.map(q => [lerp(hp.X(q.x), o.x + P.X(q.x), t), lerp(hp.Y(q.y), o.y + P.Y(q.y), t)]);
      g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.shadowBlur = 16; g.globalAlpha = 1 - BN.ss(t, 0.75, 1);
      for (let j = 1; j < pts.length; j++) { const c = BN.COL[BN.seg(k.route.pts[j - 1], k.route.pts[j])]; g.shadowColor = `rgba(${c},0.9)`; g.strokeStyle = `rgba(${c},0.95)`; g.lineWidth = 2 + t * 1.5; g.beginPath(); g.moveTo(pts[j - 1][0], pts[j - 1][1]); g.lineTo(pts[j][0], pts[j][1]); g.stroke(); }
      g.restore();
    }
  }
  // 2 → 3: the TREND week's S7 stamp lifts out of its strip into the stamp path
  stampFlight(t) {
    const g = this.fg, a = this.proof.s7(this.pin), b = this.path.anchor(this.pin); if (!a || !b) return;
    const mx = (a.x + b.x) / 2, my = Math.min(a.y, b.y) - 140, x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * mx + t * t * b.x, y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * my + t * t * b.y;
    g.save();
    if (+this.dom.sp.style.opacity > 0.15) { g.beginPath(); g.rect(0, 0, this.w, this.h); for (const e of $$('.sp-h, #sp-k, .stn, .tl, .s0', this.path.node)) { const r = BN.rel(e, this.pin); g.rect(r.x - 4, r.y - 4, r.w + 8, r.h + 8); } g.clip('evenodd'); }
    g.strokeStyle = 'rgba(255,170,120,0.35)'; g.setLineDash([3, 6]); g.beginPath(); g.moveTo(a.x, a.y); g.quadraticCurveTo(mx, my, b.x, b.y); g.stroke(); g.setLineDash([]);
    this.stamp(g, x, y, 1); g.restore();
  }
  stamp(g, x, y, a) {
    g.save(); g.globalAlpha = a; g.globalCompositeOperation = 'lighter'; const gr = g.createRadialGradient(x, y, 0, x, y, 26); gr.addColorStop(0, 'rgba(255,226,200,1)'); gr.addColorStop(1, 'rgba(255,120,40,0)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, 26, 0, Math.PI * 2); g.fill(); g.restore();
    g.save(); g.globalAlpha = a; const r = g.createRadialGradient(x - 2, y - 2, 0, x, y, 6); r.addColorStop(0, '#fff'); r.addColorStop(0.6, '#c9d0d7'); r.addColorStop(1, '#2b3036'); g.fillStyle = r; g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.fill(); g.restore();
  }
  // 3 → 4 → 5: today's stamps settle into the archive rows, the weeks fill in and sort onto the rule; this week drops onto it at 100 : 100
  archive(w) {
    const g = this.g, A = this.area, d = this.desk, keep = 1 - w.AO, pr = this.S.pairs[this.proof.pi], mark = new Map([[pr.trend.i, pr.trend], [pr.decay.i, pr.decay]]);
    const arrive = BN.ss(w.T3, 0, 0.45), fill = BN.lin(w.T3, 0.35, 1);
    if (arrive < 1) { const fg = this.fg, chips = this.path.chips(this.pin);
      chips.forEach(c => { const r = this.S.rows.indexOf(c.name), to = this.rowAnchor(r), x = lerp(c.r.x + c.r.w / 2, to.x - 26, arrive), y = lerp(c.r.y + c.r.h / 2, to.y, arrive);
        fg.save(); fg.font = `600 ${d ? 12.5 : 9}px "Barlow Condensed", sans-serif`; fg.textAlign = 'center'; fg.textBaseline = 'middle'; const tw = fg.measureText(c.name).width + 18;
        fg.fillStyle = 'rgba(30,35,40,0.95)'; fg.strokeStyle = 'rgba(255,130,60,0.6)'; fg.beginPath(); fg.roundRect(x - tw / 2, y - 11, tw, 22, 4); fg.fill(); fg.stroke(); fg.fillStyle = '#e9edf0'; fg.fillText(BN.short(MK[c.name]).toUpperCase(), x, y); fg.restore(); }); }
    if (keep > 0.01) { g.save(); g.globalAlpha = Math.min(fill * 2, 1) * keep; g.fillStyle = 'rgba(0,0,0,0.22)'; g.beginPath(); g.roundRect(A.x0 - 12, A.y0 - 10, A.x1 - A.x0 + 24, A.y1 - A.y0 + 18, 10); g.fill();
      g.strokeStyle = 'rgba(2,3,5,0.9)'; g.lineWidth = 1; g.stroke(); g.translate(0, 1); g.strokeStyle = 'rgba(215,224,232,0.1)'; g.stroke(); g.restore(); }
    // archive labels
    const gl = (arrive >= 1 ? 1 : 0) * (1 - w.W2) * keep;
    if (gl > 0.01) { const G = this.grid; g.save(); g.globalAlpha = gl; g.textBaseline = 'middle'; g.font = `600 ${d ? 12.5 : 11}px "Barlow Condensed", sans-serif`; g.textAlign = 'right'; g.fillStyle = 'rgba(200,208,216,0.78)';
      this.S.rows.forEach((n, r) => g.fillText(BN.short(MK[n]).toUpperCase(), G.x - (d ? 10 : 7), G.y + (r + 0.5) * G.ch));
      g.font = `${d ? 10.5 : 9.5}px "Fragment Mono", monospace`; g.textAlign = 'center'; g.fillStyle = 'rgba(160,170,180,0.72)'; const last = this.S.cols.length - 1;
      this.S.cols.forEach((t, c) => { if (d || c % 2 === last % 2) g.fillText(d ? T.wk(t) + ' · ' + T.dShort(t) : T.wk(t), G.x + (c + 0.5) * G.cw, G.y - G.hdr / 2); }); g.restore(); }
    // the rule
    const RA = w.W2 * (1 - w.RO);
    if (RA > 0.01) this.rule(RA, w.SAT);
    // specimens
    const boxes = [], nc = this.S.cols.length, settled = fill >= 1 && (w.W2 < 0.02 || w.W2 > 0.98) && w.AO < 0.02;
    for (const k of this.S.K) { const i1 = clamp(fill * 1.6 - (k.c / nc) * 0.6, 0, 1), i2 = clamp(w.W2 * 1.5 - k.rank * 0.5, 0, 1); boxes.push(Object.assign(this.blend(k, i1, i2), { i1, i2 })); }
    if (keep > 0.01) { for (const k of this.S.K) if (!mark.has(k.i)) this.coupon(k, boxes[k.i], keep, false, k.i === this.hov); for (const k of mark.values()) this.coupon(k, boxes[k.i], keep, true, false); }
    this.boxes = settled ? boxes : null;
    if (keep > 0.5 && fill >= 1) { if (w.W2 < 0.02) this.pills([pr.trend, pr.decay].map(k => [k, boxes[k.i].box])); else { this.ruleBoxes = []; for (const k of mark.values()) this.marked(k, boxes[k.i], w); } }
    if (this.hov >= 0 && this.boxes && this.ptr && !mark.has(this.hov)) this.pill(this.S.K[this.hov], this.boxes[this.hov].box);
    // this week: every market at S0, so D = 0 and the split is 100 : 100
    if (w.DROP > 0 && w.RO < 1) this.thisWeek(w.DROP * (1 - w.RO));
  }
  rule(a, sat) {
    const g = this.g, h = this.hist, d = this.desk; g.save(); g.globalAlpha = a;
    for (const [a0, a1, col] of [[-0.07, -0.05, '61,123,255'], [0.05, 0.115, '255,77,0']]) { const xa = this.Dx(a0), xb = this.Dx(a1); g.fillStyle = `rgba(${col},0.07)`; g.fillRect(xa, h.satY0, xb - xa, h.axisY - h.satY0); }
    g.strokeStyle = 'rgba(200,208,216,0.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(h.x0, h.axisY + 4); g.lineTo(h.x1, h.axisY + 4); g.stroke();
    g.font = `${d ? 11 : 8.5}px "Fragment Mono", monospace`; g.textAlign = 'center'; g.fillStyle = 'rgba(170,180,190,0.78)';
    for (const v of (d ? [-5, -2, -1, 0, 1, 2, 5, 10] : [-5, -1, 0, 1, 5, 10])) { const x = this.Dx(v / 100); g.fillRect(x, h.axisY + 4, 1, 6); g.fillText((v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%p', x, h.axisY + 21); }
    g.fillStyle = 'rgba(140,150,160,0.75)'; g.fillText('gap D = 3× from the ends − 3× reset daily', (h.x0 + h.x1) / 2, h.axisY + (d ? 34 : 30));
    const n = 140, upto = Math.floor(n * sat), dA = i => BN.AC * Math.sinh(BN.A0 + i / n * (BN.A1 - BN.A0));
    g.strokeStyle = 'rgba(200,208,216,0.16)'; g.setLineDash([2, 5]); for (const v of [0, 0.5, 1]) { g.beginPath(); g.moveTo(h.x0, this.Wy(v)); g.lineTo(h.x1, this.Wy(v)); g.stroke(); } g.setLineDash([]);
    g.lineWidth = 2.4; g.shadowBlur = 12;
    for (let i = 1; i <= upto; i++) { const d0 = dA(i - 1), d1 = dA(i), c = DC.split(d1) > 0.5 ? '255,110,40' : '96,145,255'; g.shadowColor = `rgba(${c},0.8)`; g.strokeStyle = `rgba(${c},0.95)`; g.beginPath(); g.moveTo(this.Dx(d0), this.Wy(DC.split(d0))); g.lineTo(this.Dx(d1), this.Wy(DC.split(d1))); g.stroke(); }
    g.shadowBlur = 0; g.font = `600 ${d ? 12 : 9}px "Barlow Condensed", sans-serif`; g.fillStyle = 'rgba(200,208,216,0.82)'; g.textAlign = 'left';
    g.fillText('SAT-500 · DECAY SHARE OF THE 200 POOL', h.x0, h.satY0 - 10); g.textAlign = 'right'; g.fillText('200 : 0', h.x1, this.Wy(1) - 7); g.fillText('0 : 200', this.Dx(-0.05) - 7, this.Wy(0) - 7);
    g.restore();
  }
  coupon(k, b, a, sel, hov) {
    const g = this.g, P = b.pts, q = k.route.pts, x = b.box, cell = Math.min(1, b.i1 * 1.2) * a; if (x.w < 1) return;
    if (cell > 0.02) {
      const s = Math.abs(DC.split(k.D) - 0.5) * 2, tint = k.D > 0 ? '255,77,0' : '61,123,255', cap = Math.abs(k.D) >= 0.05;
      g.save(); g.globalAlpha = cell; g.fillStyle = `rgba(${tint},${0.05 + 0.22 * s})`;
      g.strokeStyle = sel ? 'rgba(244,247,250,0.95)' : hov ? 'rgba(220,228,236,0.75)' : cap ? `rgba(${tint},0.8)` : 'rgba(255,255,255,0.07)'; g.lineWidth = sel ? 1.8 : 1;
      g.beginPath(); g.roundRect(x.cx - x.w / 2, x.cy - x.h / 2, x.w, x.h, Math.min(5, x.h * 0.2)); g.fill(); g.stroke();
      g.fillStyle = 'rgba(220,226,232,0.42)'; g.fillRect(x.cx - x.w * 0.46, x.cy - 0.5, x.w * 0.92, 1); g.restore();
    }
    const lw = clamp(x.w / 60, 0.7, 1.6) * (sel ? 1.6 : 1);
    g.save(); g.globalAlpha = a * (sel || hov ? 1 : 0.88); g.lineCap = 'round'; g.lineJoin = 'round'; g.shadowBlur = sel ? 10 : 0;
    for (let j = 1; j < P.length; j++) { const c = BN.COL[BN.seg(q[j - 1], q[j])]; if (sel) g.shadowColor = `rgba(${c},0.9)`; g.strokeStyle = `rgba(${c},0.95)`; g.lineWidth = lw; g.beginPath(); g.moveTo(P[j - 1][0], P[j - 1][1]); g.lineTo(P[j][0], P[j][1]); g.stroke(); }
    g.restore();
    const la = cell * Math.max(0, 1 - b.i2 * 3);   // values fade before the cells start to crowd onto the rule
    if (la > 0.05 && x.w > 48 && x.h > 26) { g.save(); g.globalAlpha = la; g.font = `${x.h > 44 ? 11 : 9.5}px "Fragment Mono", monospace`; g.textAlign = 'right'; g.fillStyle = k.D > 0 ? 'rgba(255,150,100,0.92)' : 'rgba(150,185,255,0.92)'; g.fillText(F.pp(k.D), x.cx + x.w * 0.46, x.cy + x.h * 0.4); g.restore(); }
  }
  pill(k, x, tag) {
    const g = this.g, d = this.desk, l1 = `${tag ? tag + ' · ' : ''}${k.m.label} · ${T.wk(k.w.t0)} · ${T.range(k.w.t0)}`, l2 = `S0 → S7 ${F.pct(k.w.run.move)} · D ${F.pp(k.D)} · ${BN.paid(k)}`;
    g.save(); g.font = `${d ? 11.5 : 9.5}px "Fragment Mono", monospace`;
    const tw = Math.max(g.measureText(l1).width, g.measureText(l2).width) + 22, th = d ? 42 : 36;
    let bx = clamp(x.cx - tw / 2, this.area.x0, this.area.x1 - tw), by = x.cy - x.h / 2 - th - 8; if (by < this.area.y0 - 4) by = x.cy + x.h / 2 + 8;
    g.fillStyle = 'rgba(14,17,20,0.94)'; g.strokeStyle = k.D > 0 ? 'rgba(255,110,40,0.8)' : 'rgba(96,145,255,0.8)'; g.lineWidth = 1; g.beginPath(); g.roundRect(bx, by, tw, th, 5); g.fill(); g.stroke();
    g.fillStyle = 'rgba(190,198,206,0.92)'; g.textBaseline = 'middle'; g.fillText(l1, bx + 11, by + th * 0.3);
    g.fillStyle = k.D > 0 ? '#ff9a5a' : '#8fb3ff'; g.fillText(l2, bx + 11, by + th * 0.7); g.restore();
  }
  // the proof weeks' pills in the band under the grid: under their own column where they fit, a leader down the column gap
  pills(list) {
    const g = this.g, d = this.desk, A = this.area, G = this.grid, th = d ? 42 : 36;
    g.save(); g.font = `${d ? 11.5 : 9.5}px "Fragment Mono", monospace`;
    const items = list.map(([k, x]) => { const tag = k.D < 0 ? 'ran' : 'chopped', l1 = `${tag} · ${k.m.label} · ${T.wk(k.w.t0)} · ${T.range(k.w.t0)}`, l2 = `S0 → S7 ${F.pct(k.w.run.move)} · D ${F.pp(k.D)} · ${BN.paid(k)}`;
      return { k, x, l1, l2, tw: Math.max(g.measureText(l1).width, g.measureText(l2).width) + 22 }; }).sort((a, b) => a.x.cx - b.x.cx);
    g.restore();
    let minX = A.x0;
    items.forEach((it, i) => {
      if (d) { const room = items.slice(i + 1).reduce((s, n) => s + n.tw + 12, 0); it.bx = clamp(it.x.cx - it.tw / 2, minX, A.x1 - it.tw - room); it.by = this.pillY; minX = it.bx + it.tw + 12; }
      else { it.bx = clamp(it.x.cx - it.tw / 2, A.x0, A.x1 - it.tw); it.by = this.pillY + i * (th + 8); }
    });
    g.save(); g.strokeStyle = 'rgba(244,247,250,0.55)'; g.lineWidth = 1; g.setLineDash([3, 4]);
    for (const it of items) { const x = it.x, gx = Math.min(x.cx + G.cw / 2, A.x1 + 4), px = clamp(gx, it.bx + 10, it.bx + it.tw - 10);
      g.beginPath(); g.moveTo(x.cx + x.w / 2, x.cy); g.lineTo(gx, x.cy); g.lineTo(gx, it.by - 6); g.lineTo(px, it.by - 6); g.lineTo(px, it.by); g.stroke(); }
    g.restore();
    for (const it of items) this.pillAt(it.k, it.bx, it.by, it.tw, th, it.l1, it.l2);
  }
  pillAt(k, bx, by, tw, th, l1, l2) {
    const g = this.g, d = this.desk; g.save(); g.font = `${d ? 11.5 : 9.5}px "Fragment Mono", monospace`;
    g.fillStyle = 'rgba(14,17,20,0.94)'; g.strokeStyle = k.D > 0 ? 'rgba(255,110,40,0.8)' : 'rgba(96,145,255,0.8)'; g.lineWidth = 1; g.beginPath(); g.roundRect(bx, by, tw, th, 5); g.fill(); g.stroke();
    g.fillStyle = 'rgba(190,198,206,0.92)'; g.textBaseline = 'middle'; g.fillText(l1, bx + 11, by + th * 0.3);
    g.fillStyle = k.D > 0 ? '#ff9a5a' : '#8fb3ff'; g.fillText(l2, bx + 11, by + th * 0.7); g.restore();
  }
  // the two proof weeks keep their labels through the archive and onto the rule
  marked(k, b, w) {
    const g = this.g, x = b.box, d = this.desk, tag = k.D < 0 ? 'ran' : 'chopped';
    if (w.W2 < 0.02) return;
    if (w.W2 > 0.98 && w.SAT > 0.6) {
      const v = DC.split(k.D), cx = this.Dx(k.D), cy = this.Wy(v);
      g.save(); g.globalAlpha = Math.min(1, (w.SAT - 0.6) * 3); g.strokeStyle = 'rgba(244,247,250,0.7)'; g.setLineDash([3, 4]); g.lineWidth = 1; g.beginPath(); g.moveTo(x.cx, x.cy - x.h / 2 - 2); g.lineTo(cx, cy); g.stroke(); g.setLineDash([]);
      g.strokeStyle = '#f4f7fa'; g.lineWidth = 1.6; g.beginPath(); g.arc(cx, cy, 6, 0, Math.PI * 2); g.stroke();
      g.restore();
      const text = `${k.m.label} ${T.wk(k.w.t0)} ${tag} · ${BN.paid(k)}`, s = this.ruleSpot(text, cx, cy, x, k.D < 0);
      this.label(text, s.x, s.y, s.align, k.D > 0 ? '#ff9a5a' : '#8fb3ff', Math.min(1, (w.SAT - 0.6) * 3));
    }
  }
  ruleSpot(text, cx, cy, x, right) {
    const g = this.g, d = this.desk, h = this.hist, ph = d ? 22 : 18; g.save(); g.font = `${d ? 12 : 9.5}px "Fragment Mono", monospace`; const tw = g.measureText(text).width; g.restore();
    const n = 140, dA = i => BN.AC * Math.sinh(BN.A0 + i / n * (BN.A1 - BN.A0)), pts = [];
    for (let i = 0; i <= n; i++) { const v = dA(i); pts.push([this.Dx(v), this.Wy(DC.split(v))]); }
    for (let f = 0; f <= 1; f += 0.05) pts.push([lerp(x.cx, cx, f), lerp(x.cy - x.h / 2 - 2, cy, f)]);
    const tiles = this.S.K.map(k => this.rbox(k)), first = right ? [16, -24, 'left'] : [-16, 26, 'right'];
    let best = null;
    [first, [-16, -24, 'right'], [16, 26, 'left'], [16, -24, 'left'], [-16, 26, 'right'], [16, -50, 'left'], [-16, -50, 'right'], [16, 52, 'left'], [-16, 52, 'right']].forEach(([dx, dy, align], i) => {
      const lx = cx + dx, ly = cy + dy, bx0 = align === 'left' ? lx - 8 : lx - tw - 8, bx = clamp(bx0, 4, this.w - tw - 20), b = [bx, ly - ph / 2, tw + 16, ph];
      const inside = ([px, py], m = 4) => px > b[0] - m && px < b[0] + b[2] + m && py > b[1] - m && py < b[1] + b[3] + m;
      let c = i * 0.5 + pts.filter(q => inside(q)).length * 10;
      for (const t of tiles) c += Math.max(0, Math.min(b[0] + b[2], t.cx + t.w / 2) - Math.max(b[0], t.cx - t.w / 2)) * Math.max(0, Math.min(b[1] + b[3], t.cy + t.h / 2) - Math.max(b[1], t.cy - t.h / 2)) * 0.2;
      for (const o of this.ruleBoxes || []) c += Math.max(0, Math.min(b[0] + b[2], o[0] + o[2]) - Math.max(b[0], o[0])) * Math.max(0, Math.min(b[1] + b[3], o[1] + o[3]) - Math.max(b[1], o[1]));
      if (b[1] < h.satY0 - 4 || b[1] + b[3] > h.axisY) c += 400;
      if (!best || c < best.c) best = { c, x: lx, y: ly, align, b };
    });
    (this.ruleBoxes = this.ruleBoxes || []).push(best.b);
    return best;
  }
  // a mono label on a dark machined plate, so a glowing curve never runs through its letters
  label(text, x, y, align, color, a) {
    const g = this.g, d = this.desk; g.save(); g.globalAlpha = a; g.font = `${d ? 12 : 9.5}px "Fragment Mono", monospace`;
    const tw = g.measureText(text).width, ph = d ? 22 : 18, bx0 = align === 'left' ? x - 8 : align === 'right' ? x - tw - 8 : x - tw / 2 - 8, bx = clamp(bx0, 4, this.w - tw - 20), tx = bx + 8;
    g.fillStyle = 'rgba(14,17,20,0.9)'; g.strokeStyle = 'rgba(70,78,86,0.9)'; g.lineWidth = 1; g.beginPath(); g.roundRect(bx, y - ph / 2, tw + 16, ph, 4); g.fill(); g.stroke();
    g.fillStyle = color; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(text, tx, y + 0.5); g.restore();
  }
  thisWeek(a) {
    const g = this.g, d = this.desk, cx = this.Dx(0), cy = this.Wy(0.5), n = MARKETS.length;
    g.save(); g.globalAlpha = a;
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 34); gr.addColorStop(0, 'rgba(240,246,255,0.9)'); gr.addColorStop(1, 'rgba(240,246,255,0)'); g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, 34, 0, Math.PI * 2); g.fill(); g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < n; i++) { const ang = i / n * Math.PI * 2 + this.t / 4000, rx = cx + Math.cos(ang) * 14, ry = cy + Math.sin(ang) * 14; const r = g.createRadialGradient(rx - 1, ry - 1, 0, rx, ry, 3.2); r.addColorStop(0, '#fff'); r.addColorStop(0.6, '#c9d0d7'); r.addColorStop(1, '#2b3036'); g.fillStyle = r; g.beginPath(); g.arc(rx, ry, 3.2, 0, Math.PI * 2); g.fill(); }
    g.restore();
    this.label(`${Adapter.stageWeek(n)}`, cx + 30, cy - 30, 'left', '#f4f7fa', a);
  }
}
