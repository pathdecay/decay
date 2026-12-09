/* Record: the specimen archive. Every closed week of every market, scored by the vault's rule. */
(function () {
  const SAT = 0.05;
  const KINDS = [['crypto', 'Crypto'], ['stock', 'Stocks'], ['index', 'Index'], ['metal', 'Metal']];
  const WDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const RGB = { heat: '255,77,0', heat2: '255,138,76', heat3: '255,210,184', cool: '61,123,255', cool2: '143,179,255', cool3: '214,227,255', ink: '200,208,216' };
  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  const num = (D, d = 2) => (D > 0 ? '+' : D < 0 ? '−' : '±') + Math.abs(D * 100).toFixed(d);
  const segC = (a, b) => b.y < a.y - 1e-9 ? 'heat' : b.y > a.y + 1e-9 ? 'cool' : 'ink';
  const wday = t => WDAY[new Date(t).getUTCDay()];
  const term = v => { const s = F.pct(v); return v < 0 ? '(' + s + ')' : s.replace('+', ''); };
  const DPR = () => Math.min(window.devicePixelRatio || 1, 2);

  /* ---------- data: one column per ISO week, then the running week ---------- */
  const T0S = [...new Set(MARKETS.flatMap(m => m.weeks.map(w => w.t0)))].sort((a, b) => a - b);
  const COLS = T0S.map(t0 => ({ t0 })).concat([{ t0: RUN_T0, live: true }]);
  const NC = COLS.length;
  const SPEC = [], CELL = {};
  for (const m of MARKETS) CELL[m.name] = COLS.map((c, ci) => {
    if (c.live) return { m, ci, live: true, get lp() { const lp = livePath(m); return lp && lp.pts.length > 1 ? lp.tip : undefined; } };
    const w = m.weeks.find(x => x.t0 === c.t0); if (!w) return null;
    const s = { m, w, ci, D: w.run.D, pay: DC.payout(w.run.D) }; SPEC.push(s); return s;
  });
  function stats(list) {
    const d = list.filter(s => s.D > 0), t = list.filter(s => s.D < 0);
    const mean = a => a.length ? a.reduce((x, s) => x + Math.abs(s.D), 0) / a.length : 0;
    return { n: list.length, d: d.length, t: t.length, mAbs: mean(list), mD: mean(d), mT: mean(t), cap: list.filter(s => Math.abs(s.D) >= SAT).length, avg: list.length ? list.reduce((x, s) => x + s.D, 0) / list.length : 0 };
  }
  const tally = (S, big) => `<div class="rt-n mono${big ? ' big' : ''}"><b class="decay">${S.d}</b><i>:</i><b class="trend">${S.t}</b></div>${splitBar(S.d + S.t ? S.d / (S.d + S.t) : 0.5)}`;

  /* ---------- weeks a link can name: inside the grid they are its specimens, an older week gets a specimen of its own ---------- */
  const ARCH = new Map();
  function specOf(m, w) {
    const c = (CELL[m.name] || []).find(x => x && !x.live && x.w.t0 === w.t0); if (c) return c;
    const k = m.name + '@' + w.t0; let s = ARCH.get(k);
    if (!s || s.w !== w) { s = { m, w, ci: -1, arch: true, D: w.run.D, pay: DC.payout(w.run.D) }; ARCH.set(k, s); }
    return s;
  }
  const keyOf = s => T.wkKey(s.w.t0);
  const hashOf = (s, s2) => 'record/' + s.m.slug + '/' + keyOf(s) + (s2 ? '+' + keyOf(s2) : '');
  // #record/<slug>/<week> or <weekA>+<weekB>: the specimens it names. If only one of the two weeks exists, that one opens alone
  function parse(arg) {
    if (!arg) return null;
    const [slug = '', spec = ''] = arg.split('/'), m = bySlug(slug.toLowerCase()); if (!m) return null;
    const [ta = '', tb = ''] = spec.split('+'), a = findWeek(m, ta), b = tb ? findWeek(m, tb) : null, first = a || b;
    if (!first) return null;
    return { s: specOf(m, first), s2: a && b && b.t0 !== a.t0 ? specOf(m, b) : null };
  }
  // the week to set beside s: among the same market's weeks that closed within half a point of it, the nearest one on the
  // other side of the bar, else the one whose split differs most; with none that close, simply the nearest close
  function contrast(s) {
    const A = s.w.run, list = allWeeks(s.m).filter(w => w.t0 !== s.w.t0); if (!list.length) return null;
    const dm = w => Math.abs(w.run.move - A.move), dp = w => Math.abs(w.run.w - A.w);
    const near = list.slice().sort((a, b) => dm(a) - dm(b)), pool = near.filter(w => dm(w) <= 0.005);
    const opp = pool.find(w => w.run.D * A.D < 0), wide = pool.slice().sort((a, b) => dp(b) - dp(a))[0];
    return specOf(s.m, opp || (wide && dp(wide) > 0 ? wide : near[0]));
  }
  // the pair the record opens with: HYPE 2026-W06 and 2026-W33. A snapshot without them gets the two weeks of one market that
  // closed within 0.1%p of each other and split furthest apart, HYPE first, then any market; the week that paid DECAY more is A
  function featured() {
    const hy = MK.HYPE, a = hy && findWeek(hy, '2026-02-02'), b = hy && findWeek(hy, '2026-08-10');
    if (a && b) return [specOf(hy, a), specOf(hy, b)];
    const pick = ms => { let best = null;
      for (const m of ms) { const ws = allWeeks(m);
        for (let i = 0; i < ws.length; i++) for (let j = i + 1; j < ws.length; j++) {
          const x = ws[i].run, y = ws[j].run; if (Math.abs(x.move - y.move) > 0.001) continue;
          const d = Math.abs(x.w - y.w); if (d > 0 && (!best || d > best.d)) best = { m, x: ws[i], y: ws[j], d }; } }
      return best; };
    const best = (hy && pick([hy])) || pick(MARKETS); if (!best) return null;
    const [x, y] = best.x.run.w >= best.y.run.w ? [best.x, best.y] : [best.y, best.x];
    return [specOf(best.m, x), specOf(best.m, y)];
  }

  /* ---------- glyph scales (shared by every specimen) ---------- */
  let SX = 0.03, SY = 0.06;
  for (const s of SPEC) for (const p of s.w.run.pts) { SX = Math.max(SX, Math.abs(p.x - 1)); SY = Math.max(SY, Math.abs(p.y)); }
  SX += 0.008; SY += 0.004;
  const MAP = {
    // true: price linear; gap linear inside ±5%p (where the split moves), compressed beyond the cap
    true: { u: x => clamp((x - 1) / SX, -1, 1), v: y => { const a = Math.abs(y), k = 0.72; return Math.sign(y) * (a <= SAT ? k * a / SAT : k + (1 - k) * (a - SAT) / (SY - SAT)); } },
    // magnified: the same order and sides, small moves opened up so every route shows its shape
    mag: { u: x => clamp(Math.asinh((x - 1) / 0.01) / Math.asinh(SX / 0.01), -1, 1), v: y => Math.asinh(y / 0.0022) / Math.asinh(SY / 0.0022) },
  };

  function rivet(g, x, y, r) {
    const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.35, 0, x, y, r);
    gr.addColorStop(0, '#f7f9fb'); gr.addColorStop(0.6, '#9aa3ac'); gr.addColorStop(1, '#2b3036');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  function pin(g, x, y, R) {
    g.save(); g.shadowColor = 'rgba(0,0,0,.8)'; g.shadowBlur = R; g.shadowOffsetY = R * 0.35;
    const c = g.createRadialGradient(x - R * 0.4, y - R * 0.5, R * 0.1, x, y, R * 1.3); c.addColorStop(0, '#9aa2a9'); c.addColorStop(1, '#262a2e');
    g.fillStyle = c; g.beginPath(); g.arc(x, y, R * 1.3, 0, Math.PI * 2); g.fill(); g.restore();
    const t = g.createRadialGradient(x - R * 0.35, y - R * 0.4, 0, x, y, R); t.addColorStop(0, '#fff'); t.addColorStop(0.5, '#c3cad1'); t.addColorStop(1, '#5d646b');
    g.fillStyle = t; g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#14171a'; g.beginPath(); g.arc(x, y, R * 0.32, 0, Math.PI * 2); g.fill();
  }
  function bar(g, x0, x1, y, th) {
    const b = g.createLinearGradient(0, y - th / 2, 0, y + th / 2);
    b.addColorStop(0, '#5f666d'); b.addColorStop(0.4, '#e8edf1'); b.addColorStop(0.62, '#aeb6be'); b.addColorStop(1, '#3d4349');
    g.save(); g.shadowColor = 'rgba(0,0,0,.65)'; g.shadowBlur = 3; g.shadowOffsetY = 1.5; g.fillStyle = b; rr(g, x0, y - th / 2, x1 - x0, th, th / 2); g.fill(); g.restore();
  }
  // the running column's value line: one prefix and one inset for every row, set so the widest value stays inside its dashed rim
  const LIVE_FONT = '500 10px "Fragment Mono", ui-monospace, monospace';
  let LIVE = { now: true, inset: 7 };
  function liveFit(g, rows, w) {
    g.save(); g.font = LIVE_FONT;
    const wid = s => g.measureText(s).width, pre = wid('now ');
    const widest = Math.max(0, ...rows.map(m => { const { S0 } = Adapter.currentWeek(m); return wid(S0 == null ? '·' : F.pct(m.cur.now / S0 - 1)); }));
    g.restore();
    // text starts 7px into the coupon and ends at least 4px before its right edge, 3.5px inside the dashed rim;
    // a value too wide for that is centred instead
    if (7 + widest > w - 4) return { now: false, inset: Math.max(3, (w - widest) / 2) };
    return { now: 7 + pre + widest <= w - 4, inset: 7 };
  }
  // glyph area → point mapper
  function mapper(gx, gy, gw, gh, mode) { const M = MAP[mode], cx = gx + gw / 2, cy = gy + gh / 2; return p => [cx + M.u(p.x) * gw / 2, cy - M.v(p.y) * gh / 2]; }
  function route(g, pts, P, hot) {
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) for (let i = 1; i < pts.length; i++) {
      const a = P(pts[i - 1]), b = P(pts[i]), c = segC(pts[i - 1], pts[i]);
      const col = c === 'heat' ? (pass ? RGB.heat2 : RGB.heat) : c === 'cool' ? (pass ? RGB.cool2 : RGB.cool) : RGB.ink;
      if (!pass) { g.strokeStyle = `rgba(${col},${hot ? 0.6 : 0.34})`; g.lineWidth = hot ? 5 : 3.2; g.shadowColor = `rgba(${col},1)`; g.shadowBlur = hot ? 14 : 6; }
      else { g.shadowBlur = 0; g.strokeStyle = hot ? `rgba(${c === 'heat' ? RGB.heat3 : c === 'cool' ? RGB.cool3 : '245,247,250'},1)` : `rgba(${col},.95)`; g.lineWidth = hot ? 1.7 : 1.2; }
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    }
    g.restore();
    const e = P(pts[pts.length - 1]); rivet(g, e[0], e[1], hot ? 3.4 : 2.5);
    if (hot) for (let i = 1; i < pts.length - 1; i++) { const p = P(pts[i]); rivet(g, p[0], p[1], 1.6); }
  }
  // one specimen coupon
  function coupon(g, s, X, Y, W, H, mode, hot, t) {
    const x = X + 3, y = Y + 3, w = W - 6, h = H - 6, r = 5;
    if (!s) { // empty socket: no record for this market that week
      g.fillStyle = 'rgba(4,6,8,.5)'; rr(g, x, y, w, h, r); g.fill();
      g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 1; rr(g, x + 0.5, y + 0.5, w - 1, h - 1, r); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.05)'; g.beginPath(); g.moveTo(x + r, y + h - 0.5); g.lineTo(x + w - r, y + h - 0.5); g.stroke();
      g.fillStyle = 'rgba(115,125,135,.35)'; g.fillRect(x + w / 2 - 6, y + h / 2 - 0.5, 12, 1);
      return;
    }
    const live = !!s.live, D = live ? 0 : s.D, w01 = live ? 0.5 : s.pay.w, inten = Math.abs(w01 - 0.5) * 2, c = D > 0 ? RGB.heat : RGB.cool;
    // body
    const body = g.createLinearGradient(0, y, 0, y + h); body.addColorStop(0, hot ? '#2c333a' : '#242a30'); body.addColorStop(1, hot ? '#1c2126' : '#16191d');
    g.save(); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = hot ? 14 : 5; g.shadowOffsetY = hot ? 5 : 2; g.fillStyle = body; rr(g, x, y, w, h, r); g.fill(); g.restore();
    // tint: how far the 200 pool leaned to one side
    if (!live && inten > 0.002) { const tg = g.createRadialGradient(x + w / 2, y + h * 0.42, 0, x + w / 2, y + h * 0.42, w * 0.78);
      tg.addColorStop(0, `rgba(${c},${0.04 + 0.3 * inten})`); tg.addColorStop(1, `rgba(${c},${0.01 + 0.07 * inten})`); g.fillStyle = tg; rr(g, x, y, w, h, r); g.fill(); }
    // bevel
    g.strokeStyle = hot ? 'rgba(235,240,245,.32)' : 'rgba(255,255,255,.075)'; g.lineWidth = 1; rr(g, x + 0.5, y + 0.5, w - 1, h - 1, r); g.stroke();
    if (!live && inten >= 0.999) { g.strokeStyle = `rgba(${c},.55)`; rr(g, x + 0.5, y + 0.5, w - 1, h - 1, r); g.stroke(); }
    // glyph
    const gx = x + 7, gw = w - 14, gy = y + 6, gh = h - 26, P = mapper(gx, gy, gw, gh, mode), cy = gy + gh / 2, cx = gx + gw / 2;
    bar(g, gx - 2, gx + gw + 2, cy, hot ? 3 : 2.2);
    if (live) {
      // the running week: today's hourly closes along the bar, the live point, the day gauge on the pin
      const m = s.m, { S0 } = Adapter.currentWeek(m); g.fillStyle = 'rgba(235,240,245,.35)';
      if (S0 != null) {
        for (const [, px] of m.cur.hourly) { const q = P({ x: px / S0, y: 0 }); g.fillRect(q[0] - 0.5, cy - 4.5, 1, 2.5); }
      }
      const fr = T.dayFrac(), R = 7;
      g.strokeStyle = 'rgba(220,226,232,.14)'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(240,244,248,.9)'; g.beginPath(); g.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + fr * Math.PI * 2); g.stroke();
      pin(g, cx, cy, 2.8);
      const point = s.lp, br = RM ? 1 : 0.55 + 0.45 * Math.sin(t / 520);
      if (point) {
        const q = P(point);
        const lg = g.createRadialGradient(q[0], q[1], 0, q[0], q[1], 11); lg.addColorStop(0, `rgba(240,246,255,${0.85 * br})`); lg.addColorStop(1, 'rgba(240,246,255,0)');
        // the glow stays inside the specimen even when the point sits at the end of the bar
        g.save(); rr(g, x, y, w, h, r); g.clip(); g.globalCompositeOperation = 'lighter'; g.fillStyle = lg; g.beginPath(); g.arc(q[0], q[1], 11, 0, Math.PI * 2); g.fill(); g.restore();
        rivet(g, q[0], q[1], 2.6);
      }
      g.font = LIVE_FONT; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
      g.fillStyle = 'rgba(170,179,188,.9)'; g.fillText(S0 == null ? '·' : (LIVE.now ? 'now ' : '') + F.pct(m.cur.now / S0 - 1), x + LIVE.inset, y + h - 9);
      // dashed rim: this specimen is still under test
      g.save(); g.setLineDash([3, 4]); g.lineDashOffset = RM ? 0 : -t / 120; g.strokeStyle = `rgba(235,240,245,${0.25 + 0.2 * br})`; rr(g, x + 0.5, y + 0.5, w - 1, h - 1, r); g.stroke(); g.restore();
      return;
    }
    route(g, s.w.run.pts, P, hot);
    pin(g, cx, cy, hot ? 3.2 : 2.7);
    // D and the split of a 200 pool
    g.font = `500 ${hot ? 11 : 10.5}px "Fragment Mono", ui-monospace, monospace`; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    g.fillStyle = D > 0 ? '#ff9a62' : '#9cbcff'; g.fillText(num(D), x + 7, y + h - 9);
    const sw = w - 14, sx = x + 7, sy = y + h - 5;
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(sx, sy, sw, 2);
    g.fillStyle = 'rgba(255,90,20,.95)'; g.fillRect(sx, sy, sw * w01, 2);
    g.fillStyle = 'rgba(70,130,255,.95)'; g.fillRect(sx + sw * w01, sy, sw * (1 - w01), 2);
  }

  /* ---------- specimen tag ---------- */
  function tagHtml(s) {
    const r = s.w.run, S = s.w.S, m = s.m;
    return `<div class="t-code">${m.label} · ${T.wk(s.w.t0)} · ${T.range(s.w.t0)}</div>
      <div class="t-big ${F.side(r.D)}">D ${F.pp(r.D)}</div>
      <div class="rt-s mono">${S.map((v, k) => `<span><i>S${k}</i>${F.px(v)}</span>`).join('')}</div>
      <div class="rt-r mono"><span><i>R_lin</i>${F.pct(r.R_lin)}</span><span><i>R_comp</i>${F.pct(r.R_comp)}</span><span><i>price</i>${F.pct(r.move)}</span></div>
      ${splitBar(s.pay.w)}<div class="rt-p mono"><span class="decay">DECAY ${s.pay.decay.toFixed(2)}</span><span class="muted">of 200</span><span class="trend">TREND ${s.pay.trend.toFixed(2)}</span></div>`;
  }
  function liveTagHtml(s) {
    const m = s.m, week = Adapter.currentWeek(m);
    return `<div class="t-code">${m.label} · ${T.wk(week.t0)} · ${T.dShort(week.t0)} 00:00 UTC</div>
      <div class="t-big">${week.S0 == null ? '·' : F.px(week.S0)}</div>
      <div class="t-sub">now ${F.px(m.cur.now)} · ${week.S0 == null ? '·' : F.pct(m.cur.now / week.S0 - 1)}<br>S${T.nextK()} is stamped in <span class="rec-tcd">${T.hms(T.toNextStamp())}</span>. The gap opens from S2.</div>`;
  }

  /* ---------- the archive matrix: one canvas for every coupon ---------- */
  class Matrix {
    constructor(host, page) {
      this.host = host; this.page = page; this.cv = el('canvas', 'rg-canvas'); host.appendChild(this.cv); this.g = this.cv.getContext('2d');
      this.cache = document.createElement('canvas'); this.cg = this.cache.getContext('2d');
      this.rows = []; this.hot = null; this.t = 0; this.reveal = RM ? 1 : 0; this.mode = 'mag'; this.w = 0; this.h = 0;
      this.ro = new ResizeObserver(() => { if (this.host && this.host.isConnected) this.resize(); }); this.ro.observe(host);
      host.addEventListener('pointermove', e => { if (e.pointerType === 'touch') return; const c = this.at(e); page.setHot(c, 'matrix'); host.style.cursor = c ? 'pointer' : ''; });
      host.addEventListener('pointerleave', () => page.setHot(null, 'matrix'));
      host.addEventListener('click', e => { const c = this.at(e); if (c) page.pick(c); });
    }
    setRows(rows) { this.rows = rows; this.resize(); }
    resize() {
      const r = this.host.getBoundingClientRect(), dpr = DPR(); if (r.width < 10 || r.height < 10) return;
      this.w = r.width; this.h = r.height; this.dpr = dpr;
      for (const c of [this.cv, this.cache]) { c.width = Math.round(this.w * dpr); c.height = Math.round(this.h * dpr); }
      this.cv.style.width = this.w + 'px'; this.cv.style.height = this.h + 'px';
      this.cw = this.w / NC; this.rh = this.h / Math.max(1, this.rows.length); this.build(); this.page.placeSpot();
    }
    rect(ri, ci) { return [ci * this.cw, ri * this.rh, this.cw, this.rh]; }
    find(s) { const ri = this.rows.indexOf(s.m); return ri < 0 ? null : this.rect(ri, s.ci); }
    at(e) { const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, ci = Math.floor(x / this.cw), ri = Math.floor(y / this.rh);
      if (ri < 0 || ri >= this.rows.length || ci < 0 || ci >= NC) return null; return CELL[this.rows[ri].name][ci] || null; }
    anchor(s) { // the route's S7 rivet (or the live point), in canvas px
      const R = this.find(s); if (!R) return null; const [X, Y, W, H] = R, x = X + 3, y = Y + 3, w = W - 6, h = H - 6;
      const P = mapper(x + 7, y + 6, w - 14, h - 26, this.mode);
      return P(s.live ? s.lp ?? { x: 1, y: 0 } : s.w.run.pts[7]);
    }
    build() {
      const g = this.cg; g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, this.w, this.h);
      this.rows.forEach((m, ri) => {
        if (ri && this.rows[ri - 1].kind !== m.kind) { g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, ri * this.rh - 0.5, this.w, 1); g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(0, ri * this.rh + 0.5, this.w, 1); }
        COLS.forEach((c, ci) => { if (!c.live) coupon(g, CELL[m.name][ci], ...this.rect(ri, ci), this.mode, false, 0); });
      });
    }
    draw(dt) {
      if (!this.w) return; this.t += dt; const g = this.g; g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, this.w, this.h);
      if (this.reveal < 1) this.reveal = Math.min(1, this.reveal + dt / 1500);
      const ease = 1 - Math.pow(1 - this.reveal, 3), rx = ease * this.w * 1.04;
      g.save(); g.beginPath(); g.rect(0, 0, rx, this.h); g.clip();
      g.drawImage(this.cache, 0, 0, this.w, this.h);
      LIVE = liveFit(g, this.rows, this.cw - 6);
      this.rows.forEach((m, ri) => coupon(g, CELL[m.name][NC - 1], ...this.rect(ri, NC - 1), this.mode, this.hot && this.hot === CELL[m.name][NC - 1], this.t));
      // row and column of the hovered specimen catch the light
      const hs = this.hot; if (hs) { const R = this.find(hs); if (R) {
        g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = 'rgba(200,210,220,.045)'; g.fillRect(0, R[1], this.w, R[3]); g.fillRect(R[0], 0, R[2], this.h); g.restore();
        if (!hs.live) { const pad = 4; coupon(g, hs, R[0] - pad, R[1] - pad, R[2] + pad * 2, R[3] + pad * 2, this.mode, true, this.t); } } }
      g.restore();
      if (this.reveal < 1) { // the engraving pass
        const sg = g.createLinearGradient(rx - 60, 0, rx + 4, 0); sg.addColorStop(0, 'rgba(255,160,110,0)'); sg.addColorStop(0.85, 'rgba(255,190,150,.25)'); sg.addColorStop(1, 'rgba(255,240,230,.9)');
        g.fillStyle = sg; g.fillRect(rx - 60, 0, 64, this.h);
      }
    }
  }

  /* ---------- the rack: one rail per market, every week placed by the gap at S7 ---------- */
  class Swarm {
    constructor(host, page) {
      this.host = host; this.page = page; this.cv = el('canvas'); host.appendChild(this.cv); this.g = this.cv.getContext('2d');
      this.cache = document.createElement('canvas'); this.cg = this.cache.getContext('2d'); this.list = []; this.pts = []; this.hot = null; this.t = 0; this.lw = 0;
      this.ro = new ResizeObserver(() => { if (!this.host || !this.host.isConnected) return; const w = this.host.getBoundingClientRect().width; if (Math.abs(w - this.lw) > 0.5) this.layout(); }); this.ro.observe(host);
      host.addEventListener('pointermove', e => { if (e.pointerType === 'touch') return; const s = this.at(e); page.setHot(s, 'swarm'); host.style.cursor = s ? 'pointer' : ''; });
      host.addEventListener('pointerleave', () => page.setHot(null, 'swarm'));
      host.addEventListener('click', e => { const s = this.at(e); if (s) page.pick(s); });
    }
    set(list) { this.list = list; this.layout(); }
    gx(gap) { const a = Math.abs(gap), k = 0.72, f = a <= SAT ? k * a / SAT : k + (1 - k) * Math.min(1, (a - SAT) / (this.gmax - SAT)); return this.cx + Math.sign(gap) * f * this.half; }
    layout() {
      const W = this.host.getBoundingClientRect().width; if (W < 10) return; this.lw = W;
      const narrow = this.narrow = W < 640; this.r = narrow ? 4 : 5.6;
      this.padL = narrow ? 54 : 112; this.padR = narrow ? 12 : 150; this.cx = (this.padL + W - this.padR) / 2; this.half = (W - this.padR - this.padL) / 2;
      this.gmax = Math.max(0.07, ...SPEC.map(s => Math.abs(s.D))) + 0.004;
      // lanes: markets in view, widest split first
      const ms = [...new Set(this.list.map(s => s.m))].map(m => ({ m, sp: this.list.filter(s => s.m === m) })).map(o => Object.assign(o, { S: stats(o.sp) })).sort((a, b) => b.S.mAbs - a.S.mAbs);
      this.lanes = ms; this.lh = narrow ? 34 : 44; this.top = narrow ? 30 : 38;
      const r = this.r, d = 2 * r + (narrow ? 0.8 : 1.2), lim = this.lh / 2 - r - 1; this.pts = [];
      ms.forEach((ln, i) => {
        ln.y = this.top + i * this.lh + this.lh / 2; const placed = [];
        for (const s of ln.sp.slice().sort((a, b) => Math.abs(a.D) - Math.abs(b.D))) {
          const x = this.gx(-s.D); let best = 0, bo = Infinity;
          for (const off of [0, -d * 0.55, d * 0.55, -d, d, -lim, lim]) { if (Math.abs(off) > lim + 0.1) continue; const ov = placed.reduce((a, q) => a + Math.max(0, d - Math.hypot(q.x - x, q.y - off)), 0); if (ov < bo - 1e-6) { bo = ov; best = off; } if (!ov) break; }
          const p = { s, x, y: best, ly: ln.y }; placed.push(p); this.pts.push(p);
        }
      });
      this.yb = this.top + ms.length * this.lh + 16; this.H = this.yb + (narrow ? 78 : 70);
      this.host.style.height = this.H + 'px';
      const dpr = DPR(); this.W = W; this.dpr = dpr;
      for (const c of [this.cv, this.cache]) { c.width = Math.round(W * dpr); c.height = Math.round(this.H * dpr); }
      this.cv.style.width = W + 'px'; this.cv.style.height = this.H + 'px';
      this.build();
    }
    at(e) { const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null, bd = (this.r + 5) ** 2;
      for (const p of this.pts) { const dd = (p.x - x) ** 2 + (p.ly + p.y - y) ** 2; if (dd < bd) { bd = dd; best = p.s; } } return best; }
    anchor(s) { const p = this.pts.find(q => q.s === s); return p ? [p.x, p.ly + p.y] : null; }
    build() {
      const g = this.cg, W = this.W, H = this.H, narrow = this.narrow, yT = this.top - 6, yB = this.yb - 8; g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, W, H);
      const xl = this.gx(-this.gmax), xr = this.gx(this.gmax), xs = this.gx(-SAT), xe = this.gx(SAT);
      // capped zones beyond ±5%p
      for (const [a, b, c] of [[xl - 8, xs, RGB.heat], [xe, xr + 8, RGB.cool]]) {
        g.save(); g.beginPath(); g.rect(a, yT, b - a, yB - yT); g.clip(); g.strokeStyle = `rgba(${c},.08)`; g.lineWidth = 1;
        for (let k = -H; k < b - a + H; k += 9) { g.beginPath(); g.moveTo(a + k, yB); g.lineTo(a + k + (yB - yT), yT); g.stroke(); } g.restore();
      }
      g.font = `600 ${narrow ? 9 : 10.5}px "Barlow Condensed", sans-serif`; g.textBaseline = 'alphabetic';
      g.fillStyle = 'rgba(255,150,100,.65)'; g.textAlign = 'left'; g.fillText(narrow ? 'ALL 200 TO DECAY' : 'PAST 5%P · ALL 200 TO DECAY', xl - 6, yT - 8);
      g.fillStyle = 'rgba(143,179,255,.65)'; g.textAlign = 'right'; g.fillText(narrow ? 'ALL 200 TO TREND' : 'PAST 5%P · ALL 200 TO TREND', xr + 6, yT - 8);
      // guides through every lane at 0 and at the caps
      for (const [x, a] of [[this.cx, 0.16], [xs, 0.1], [xe, 0.1]]) { g.fillStyle = `rgba(0,0,0,.6)`; g.fillRect(x - 0.5, yT, 1, yB - yT); g.fillStyle = `rgba(215,224,232,${a})`; g.fillRect(x + 0.5, yT, 1, yB - yT); }
      // lanes
      for (const ln of this.lanes) {
        const y = ln.y;
        g.fillStyle = 'rgba(3,4,6,.92)'; rr(g, xl - 10, y - 1.5, xr - xl + 20, 3, 1.5); g.fill(); g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(xl - 8, y + 1.5, xr - xl + 16, 1);
        g.textBaseline = 'middle'; g.textAlign = 'right'; g.fillStyle = 'rgba(233,237,240,.95)'; g.font = `600 ${narrow ? 12.5 : 16}px "Barlow Semi Condensed", sans-serif`; g.fillText(ln.m.label, this.padL - (narrow ? 10 : 22), y);
        if (!narrow) { const S = ln.S, x0 = W - this.padR + 26; g.font = '11px "Fragment Mono", monospace'; g.textAlign = 'left';
          g.fillStyle = '#ff8a4c'; g.fillText(String(S.d), x0, y); const w1 = g.measureText(String(S.d)).width; g.fillStyle = 'rgba(115,125,135,.9)'; g.fillText(':', x0 + w1 + 3, y); g.fillStyle = '#8fb3ff'; g.fillText(String(S.t), x0 + w1 + 12, y);
          g.fillStyle = 'rgba(200,208,216,.85)'; g.textAlign = 'right'; g.fillText((S.mAbs * 100).toFixed(2), W - 4, y); }
      }
      if (!narrow) { g.font = '600 9.5px "Barlow Condensed", sans-serif'; g.fillStyle = 'rgba(115,125,135,.9)'; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.fillText('DECAY : TREND', W - this.padR + 26, yT - 8); g.textAlign = 'right'; g.fillText('MEAN |D| %P', W - 4, yT - 8); }
      // scale and the payout dial under the rack
      const yb = this.yb; g.font = `${narrow ? 9.5 : 10.5}px "Fragment Mono", monospace`; g.textBaseline = 'alphabetic';
      for (let p = -Math.floor(this.gmax * 100); p <= Math.floor(this.gmax * 100); p++) {
        if (Math.abs(p) > 5 && p % 5) continue; const x = this.gx(p / 100), major = p % 5 === 0;
        g.fillStyle = 'rgba(2,3,5,.9)'; g.fillRect(x - 0.5, yb, 1, major ? 9 : 5); g.fillStyle = 'rgba(215,224,232,.2)'; g.fillRect(x + 0.5, yb, 1, major ? 9 : 5);
        if (major) { g.fillStyle = 'rgba(160,170,180,.75)'; g.textAlign = 'center'; g.fillText(p === 0 ? '0' : String(Math.abs(p)), x, yb + 22); }
      }
      const pg = g.createLinearGradient(xs, 0, xe, 0); pg.addColorStop(0, 'rgba(255,77,0,.95)'); pg.addColorStop(0.5, 'rgba(200,206,212,.5)'); pg.addColorStop(1, 'rgba(61,123,255,.95)');
      g.fillStyle = pg; g.fillRect(xs, yb + 30, xe - xs, 4); g.fillStyle = 'rgba(255,77,0,.95)'; g.fillRect(xl - 8, yb + 30, xs - xl + 8, 4); g.fillStyle = 'rgba(61,123,255,.95)'; g.fillRect(xe, yb + 30, xr - xe + 8, 4);
      g.font = `600 ${narrow ? 10.5 : 11.5}px "Barlow Condensed", sans-serif`; g.textBaseline = 'top';
      g.fillStyle = 'rgba(255,138,76,.95)'; g.textAlign = 'left'; g.fillText(narrow ? '← DECAY' : '← DECAY · ENDED UNDER THE BAR', xl - 8, yb + 42);
      g.fillStyle = 'rgba(143,179,255,.95)'; g.textAlign = 'right'; g.fillText(narrow ? 'TREND →' : 'ENDED OVER THE BAR · TREND →', xr + 8, yb + 42);
      g.fillStyle = 'rgba(160,170,180,.65)'; g.textAlign = 'center'; g.fillText(narrow ? '%p' : '100 : 100 AT 0 · GAP AT S7 IN %P', this.cx, yb + 42);
      // the specimens
      for (const p of this.pts) this.dot(g, p, false);
      // name the two extremes
      const lo = this.pts.reduce((a, p) => (!a || p.s.D > a.s.D) ? p : a, null), hi = this.pts.reduce((a, p) => (!a || p.s.D < a.s.D) ? p : a, null);
      g.font = `500 ${narrow ? 9 : 10.5}px "Fragment Mono", monospace`; g.textBaseline = 'middle';
      for (const p of [lo, hi]) { if (!p || !p.s.D || (p === lo && p.s.D < 0) || (p === hi && p.s.D > 0)) continue; const dec = p.s.D > 0;
        g.fillStyle = dec ? 'rgba(255,170,130,.95)' : 'rgba(170,198,255,.95)'; g.textAlign = dec ? 'left' : 'right';
        g.fillText(`${T.wk(p.s.w.t0)} ${num(p.s.D)}`, p.x + (dec ? 1 : -1) * (this.r + 6), p.ly + p.y - (narrow ? 9 : 12)); }
    }
    dot(g, p, hot) {
      const s = p.s, x = p.x, y = p.ly + p.y, r = hot ? this.r + 2.4 : this.r, c = s.D > 0 ? RGB.heat : RGB.cool, inten = Math.abs(s.pay.w - 0.5) * 2;
      g.save(); g.globalCompositeOperation = 'lighter'; const R = r * (hot ? 4 : 2.6), gl = g.createRadialGradient(x, y, 0, x, y, R);
      gl.addColorStop(0, `rgba(${c},${hot ? 0.75 : 0.16 + 0.42 * inten})`); gl.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gl; g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fill(); g.restore();
      g.save(); g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 3; g.shadowOffsetY = 1; rivet(g, x, y, r); g.restore();
      g.strokeStyle = `rgba(${s.D > 0 ? RGB.heat2 : RGB.cool2},${hot ? 1 : 0.85})`; g.lineWidth = hot ? 1.8 : 1.2; g.beginPath(); g.arc(x, y, r + (hot ? 1.5 : 0.6), 0, Math.PI * 2); g.stroke();
    }
    draw(dt) {
      if (!this.W) return; this.t += dt; const g = this.g; g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, this.W, this.H);
      g.drawImage(this.cache, 0, 0, this.W, this.H);
      // light drifting along the rails
      const lx = this.cx + this.half * 0.9 * Math.sin(this.t / 7000), sh = g.createLinearGradient(lx - 240, 0, lx + 240, 0);
      sh.addColorStop(0, 'rgba(230,236,242,0)'); sh.addColorStop(0.5, 'rgba(230,236,242,.06)'); sh.addColorStop(1, 'rgba(230,236,242,0)');
      g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = sh; g.fillRect(lx - 240, this.top - 12, 480, this.yb - this.top); g.restore();
      const p = this.hot && this.pts.find(q => q.s === this.hot);
      if (p) { const ln = this.lanes.find(l => l.m === p.s.m); if (ln) { g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = 'rgba(200,210,220,.05)'; g.fillRect(0, ln.y - this.lh / 2, this.W, this.lh); g.restore(); } this.dot(g, p, true); }
    }
  }

  /* ---------- the bench: one specimen under inspection ---------- */
  function mathHtml(s) {
    const S = s.w.S, r = s.w.run, P = r.pts, pay = s.pay, w = pay.w;
    const rows = S.map((v, k) => {
      const t = s.w.t0 + k * DAY, p = P[k];
      if (!k) return `<tr data-k="0"><td>S0</td><td>${wday(t)} ${T.dShort(t)}</td><td>${F.px(v)}</td><td>·</td><td class="c-opt">·</td><td>1.0000</td><td class="c-opt">1.0000</td><td class="even">±0.00</td></tr>`;
      const rk = v / S[k - 1] - 1, f = 1 + 3 * rk, fl = f < DC.FLOOR;
      return `<tr data-k="${k}"><td>S${k}</td><td>${wday(t)} ${T.dShort(t)}</td><td>${F.px(v)}</td><td class="${rk < 0 ? 'decay' : 'trend'}">${F.pct(rk)}</td><td class="c-opt">${fl ? '0.0500 floor' : f.toFixed(4)}</td><td>${p.comp.toFixed(4)}</td><td class="c-opt">${p.lin.toFixed(4)}</td><td class="${F.side(p.D)}">${num(p.D)}</td></tr>`;
    }).join('');
    const S0 = S[0], S7 = S[7];
    return `<table class="ri-tab mono"><thead><tr><th>k</th><th>00:00 UTC</th><th>S<sub>k</sub></th><th>r<sub>k</sub></th><th class="c-opt">max(1+3r<sub>k</sub>,.05)</th><th>3× daily</th><th class="c-opt">3× ends</th><th>gap %p</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="ri-eq mono">
        <div><b>R_lin</b><span>= 3 × (S7 / S0 − 1) = 3 × (${F.px(S7)} / ${F.px(S0)} − 1)</span><em>${F.pct(r.R_lin)}</em></div>
        <div><b>R_comp</b><span>= prod(max(1 + 3r<sub>k</sub>, 0.05)) − 1 = ${P[7].comp.toFixed(4)} − 1</span><em>${F.pct(r.R_comp)}</em></div>
        <div class="hl"><b>D</b><span>= R_lin − R_comp = ${term(r.R_lin)} − ${term(r.R_comp)}</span><em class="${F.side(r.D)}">${F.pp(r.D)}</em></div>
        <div><b>w_decay</b><span>= clamp(0.5 + D / 0.10, 0, 1) = clamp(${(0.5 + r.D / 0.1).toFixed(4)}, 0, 1)</span><em>${w.toFixed(4)}</em></div>
        <div class="pool"><b>200 USDC</b><span><i class="decay">DECAY 200 × ${w.toFixed(4)} = ${pay.decay.toFixed(2)}</i><i class="trend">TREND 200 × ${(1 - w).toFixed(4)} = ${pay.trend.toFixed(2)}</i></span></div>
      </div>`;
  }

  function stripDraw(cv, s, hiK) {
    const host = cv.parentNode, R = host.getBoundingClientRect(), dpr = DPR(), w = R.width, h = R.height; if (w < 10) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const S = s.w.S, P = s.w.run.pts, narrow = w < 460, pl = narrow ? 22 : 34, pr = narrow ? 22 : 34, top = 24, bot = 36;
    const lo = Math.min(...S), hi = Math.max(...S), m = (hi - lo) * 0.16 || hi * 0.004;
    const sY = v => top + (hi + m - v) / (hi - lo + 2 * m) * (h - top - bot), sX = k => pl + k / 7 * (w - pl - pr);
    g.font = `${narrow ? 9.5 : 10.5}px "Fragment Mono", monospace`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    for (let k = 0; k < 8; k++) { const x = sX(k); g.fillStyle = k === hiK ? 'rgba(235,240,245,.12)' : 'rgba(200,208,216,.06)'; g.fillRect(x - 0.5, 8, 1, h - bot - 4);
      g.fillStyle = k === hiK ? 'rgba(235,240,245,.95)' : 'rgba(160,170,180,.7)'; g.fillText('S' + k, x, h - 18); g.fillStyle = 'rgba(115,125,135,.85)'; g.fillText(wday(s.w.t0 + k * DAY), x, h - 5); }
    g.setLineDash([3, 5]); g.strokeStyle = 'rgba(220,226,232,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(sX(0), sY(S[0])); g.lineTo(sX(7), sY(S[7])); g.stroke(); g.setLineDash([]);
    g.lineCap = 'round';
    for (let k = 1; k < 8; k++) { const c = segC(P[k - 1], P[k]), col = c === 'heat' ? RGB.heat2 : c === 'cool' ? RGB.cool2 : RGB.ink, on = k === hiK;
      g.save(); if (on) { g.shadowColor = `rgba(${col},1)`; g.shadowBlur = 14; } g.strokeStyle = `rgba(${col},${hiK > 0 && !on ? 0.55 : 0.95})`; g.lineWidth = on ? 3.4 : 2.2;
      g.beginPath(); g.moveTo(sX(k - 1), sY(S[k - 1])); g.lineTo(sX(k), sY(S[k])); g.stroke(); g.restore(); }
    for (let k = 0; k < 8; k++) { const x = sX(k), y = sY(S[k]), ends = k === 0 || k === 7, on = k === hiK || (hiK > 0 && k === hiK - 1);
      if (ends) pin(g, x, y, 4.6); else rivet(g, x, y, on ? 4.6 : 3.6);
      if (!narrow || ends || on) { g.fillStyle = on ? 'rgba(245,247,250,1)' : 'rgba(220,226,232,.82)';
        const nb = [S[k - 1], S[k + 1]].filter(v => v != null).map(sY), avg = nb.reduce((a, b) => a + b, 0) / nb.length; let up = !(avg < y - 4);
        if (up && y - 22 < 4) up = false; if (!up && y + 22 > h - bot) up = true; g.fillText(F.px(S[k]), clamp(x, pl + 4, w - pr - 4), up ? y - 12 : y + 19); }
    }
  }

  /* ---------- two weeks of one market, side by side ---------- */
  const abKey = k => `<b class="ri-ab-k k${k}">${k}</b>`;
  // an end tag while comparing: the A or B key and the week; the market is already in the header, so the tag stays short
  const cmpTag = (r, k) => { const w = r.w, pay = DC.payout(w.run.D);
    return `<div class="t-code">${abKey(k)} ${T.wkKey(w.t0)} · ${T.range(w.t0)}</div><div class="t-big ${F.side(w.run.D)}">D ${F.pp(w.run.D)}</div><div class="t-sub">price ${F.pct(w.run.move)} · DECAY ${pay.decay.toFixed(2)} · TREND ${pay.trend.toFixed(2)}</div>`; };
  // the header readout: how close the two closes were, and how far apart their splits
  function cmpRes(a, b) {
    const A = a.w.run, B = b.w.run;
    return `<div class="ri-cres mono"><div><span class="label">close diff</span><b>${(Math.abs(A.move - B.move) * 100).toFixed(2)}%p</b><em>${F.pct(A.move)} vs ${F.pct(B.move)}</em></div>
      <div><span class="label">payout diff</span><b>${(Math.abs(A.w - B.w) * 100).toFixed(1)}%p</b><em><span class="decay">DECAY ${(A.w * 100).toFixed(1)}%</span> vs <span class="decay">${(B.w * 100).toFixed(1)}%</span></em></div></div>
      <div class="ri-ab">${[[a, 'A'], [b, 'B']].map(([s, k]) => `<div class="ri-abc"><div class="ri-abh">${abKey(k)}<span>${keyOf(s)}</span><em class="${F.side(s.w.run.D)}">D ${F.pp(s.w.run.D)}</em></div>${splitBar(s.pay.w)}<div class="ri-abp mono"><span class="decay">DECAY ${s.pay.decay.toFixed(2)}</span><span class="trend">TREND ${s.pay.trend.toFixed(2)}</span></div></div>`).join('')}</div>`;
  }
  // both settlements in one table: each week's price, daily step and gap per day, and the gap between them
  function mathHtml2(a, b) {
    const A = a.w, B = b.w;
    const cells = (w, k) => { const S = w.S, p = w.run.pts[k], rk = k ? S[k] / S[k - 1] - 1 : null; return `<td class="c-opt">${F.px(S[k])}</td><td>${rk == null ? '·' : F.pct(rk)}</td><td class="${k ? F.side(p.D) : 'even'}">${num(p.D)}</td>`; };
    const rows = A.S.map((_, k) => `<tr data-k="${k}"><td>S${k}</td>${cells(A, k)}${cells(B, k)}<td>${num(A.run.pts[k].D - B.run.pts[k].D)}</td></tr>`).join('');
    const pa = a.pay, pb = b.pay, side = D => `<i class="${F.side(D)}">${F.pp(D)}</i>`;
    return `<table class="ri-tab ri-tab2 mono"><thead><tr><th>k</th><th class="c-opt">A S<sub>k</sub></th><th>A r<sub>k</sub></th><th>A gap</th><th class="c-opt">B S<sub>k</sub></th><th>B r<sub>k</sub></th><th>B gap</th><th>A − B</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="ri-eq ri-eq2 mono">
        <div><b>R_lin</b><span>A ${F.pct(A.run.R_lin)} · B ${F.pct(B.run.R_lin)}</span><em>${num(A.run.R_lin - B.run.R_lin)}%p</em></div>
        <div><b>R_comp</b><span>A ${F.pct(A.run.R_comp)} · B ${F.pct(B.run.R_comp)}</span><em>${num(A.run.R_comp - B.run.R_comp)}%p</em></div>
        <div class="hl"><b>D</b><span>A ${side(A.run.D)} · B ${side(B.run.D)}</span><em>${num(A.run.D - B.run.D)}%p</em></div>
        <div><b>w_decay</b><span>A ${pa.w.toFixed(4)} · B ${pb.w.toFixed(4)}</span><em>${num(pa.w - pb.w, 1)}%p</em></div>
        <div class="pool"><b>200 USDC</b><span><i>A <i class="decay">DECAY ${pa.decay.toFixed(2)}</i> · <i class="trend">TREND ${pa.trend.toFixed(2)}</i></i><i>B <i class="decay">DECAY ${pb.decay.toFixed(2)}</i> · <i class="trend">TREND ${pb.trend.toFixed(2)}</i></i></span></div>
      </div>`;
  }
  // one day of both weeks: price, step and gap at S_k, and how far the two gaps stand apart there
  function dayHtml(a, b, k) {
    if (k < 0) return '<span class="ri-dh">Point at or tap a day to read both weeks.</span>';
    const row = (s, n) => { const S = s.w.S, p = s.w.run.pts[k], t = s.w.t0 + k * DAY, rk = k ? S[k] / S[k - 1] - 1 : null;
      return `<tr><td>${abKey(n)}</td><td>${wday(t)} ${T.dShort(t)}</td><td>${F.px(S[k])}</td><td>${rk == null ? '·' : F.pct(rk)}</td><td class="${k ? F.side(p.D) : 'even'}">${num(p.D)}</td></tr>`; };
    return `<table class="ri-dtab mono"><thead><tr><th>S${k}</th><th>00:00 UTC</th><th>S<sub>k</sub></th><th>r<sub>k</sub></th><th>gap %p</th></tr></thead><tbody>${row(a, 'A')}${row(b, 'B')}</tbody></table>
      <div class="ri-dd mono"><span>gap A − B at S${k}</span><b>${num(a.w.run.pts[k].D - b.w.run.pts[k].D)}%p</b></div>`;
  }
  // both weeks on one strip, each as % from its own S0: A solid, B dashed, days coloured by which way they moved the gap
  function stripDraw2(cv, a, b, hiK) {
    const host = cv.parentNode, R = host.getBoundingClientRect(), dpr = DPR(), w = R.width, h = R.height; if (w < 10) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const narrow = w < 460, pl = narrow ? 22 : 34, pr = narrow ? 22 : 34, top = 24, bot = 36;
    const V = s => s.w.S.map(v => v / s.w.S[0] - 1), va = V(a), vb = V(b), all = va.concat(vb);
    const lo = Math.min(0, ...all), hi = Math.max(0, ...all), m = (hi - lo) * 0.16 || 0.004;
    const sY = v => top + (hi + m - v) / (hi - lo + 2 * m) * (h - top - bot), sX = k => pl + k / 7 * (w - pl - pr);
    g.font = `${narrow ? 9.5 : 10.5}px "Fragment Mono", monospace`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    for (let k = 0; k < 8; k++) { const x = sX(k); g.fillStyle = k === hiK ? 'rgba(235,240,245,.12)' : 'rgba(200,208,216,.06)'; g.fillRect(x - 0.5, 8, 1, h - bot - 4);
      g.fillStyle = k === hiK ? 'rgba(235,240,245,.95)' : 'rgba(160,170,180,.7)'; g.fillText('S' + k, x, h - 18); g.fillStyle = 'rgba(115,125,135,.85)'; g.fillText(wday(a.w.t0 + k * DAY), x, h - 5); }
    g.setLineDash([2, 5]); g.strokeStyle = 'rgba(220,226,232,.22)'; g.lineWidth = 1; g.beginPath(); g.moveTo(sX(0), sY(0)); g.lineTo(sX(7), sY(0)); g.stroke(); g.setLineDash([]);
    g.lineCap = 'round';
    const path = (s, v, isA) => { const P = s.w.run.pts;
      for (let k = 1; k < 8; k++) { const c = segC(P[k - 1], P[k]), col = c === 'heat' ? RGB.heat2 : c === 'cool' ? RGB.cool2 : RGB.ink, on = k === hiK;
        g.save(); if (!isA) g.setLineDash([5, 4]); if (on) { g.shadowColor = `rgba(${col},1)`; g.shadowBlur = 14; }
        g.strokeStyle = `rgba(${col},${hiK > 0 && !on ? 0.5 : isA ? 0.95 : 0.8})`; g.lineWidth = isA ? (on ? 3.4 : 2.2) : (on ? 2.6 : 1.6);
        g.beginPath(); g.moveTo(sX(k - 1), sY(v[k - 1])); g.lineTo(sX(k), sY(v[k])); g.stroke(); g.restore(); }
      for (let k = 1; k < 8; k++) rivet(g, sX(k), sY(v[k]), k === hiK || (hiK > 0 && k === hiK - 1) ? 4.2 : isA ? 3.4 : 2.6); };
    path(b, vb, false); path(a, va, true); pin(g, sX(0), sY(0), 4.6);
    // the two ends, named: the upper one above its point, the lower one below
    const ya = sY(va[7]), yb = sY(vb[7]), aUp = ya <= yb;
    g.font = `500 ${narrow ? 9.5 : 10.5}px "Fragment Mono", monospace`; g.textAlign = 'right';
    for (const [k, v, y, up] of [['A', va[7], ya, aUp], ['B', vb[7], yb, !aUp]]) {
      const t = `${k} ${F.pct(v)}`, tw = g.measureText(t).width, x = sX(7) - 9, ty = clamp(up ? y - 11 : y + 19, 14, h - bot - 4);
      g.fillStyle = 'rgba(12,15,18,0.72)'; rr(g, x - tw - 4, ty - 11, tw + 8, 15, 3); g.fill();
      g.fillStyle = k === 'A' ? 'rgba(245,247,250,1)' : 'rgba(200,208,216,.9)'; g.fillText(t, x, ty); }
  }

  PAGES.record = {
    title: 'Record',
    mount(root, arg) {
      const page = this, st = this.st = { kinds: new Set(KINDS.map(k => k[0])), mode: 'mag', hot: null, src: null, off: [], insp: null };
      const first = T0S[0], last = T0S[T0S.length - 1], fp = featured();
      // the featured pair: two weeks of one market that closed together and split apart
      const pair = fp ? `<a class="rec-pair" id="rec-pair" href="#${hashOf(fp[0], fp[1])}"><span class="label">Compare</span><span class="mono">${fp[0].m.label} ${F.pct(fp[0].w.run.move)} vs ${F.pct(fp[1].w.run.move)}</span><span class="mono"><i aria-hidden="true">→</i> <b class="decay">${(fp[0].pay.w * 100).toFixed(0)}%</b> vs <b class="decay">${(fp[1].pay.w * 100).toFixed(0)}%</b> to DECAY</span></a>` : '';
      root.innerHTML = `
      <section class="rec-head" id="rec-head">
        <div class="label">Record · ${T.wk(first)} → ${T.wk(last)} · ${MARKETS.length} markets at 3×</div>
        <h1 class="rec-h engr">Which markets <span class="decay">chop</span>. <br class="br-n">Which ones <span class="trend">run</span>.</h1>
        <p>Every closed week since ${T.dShort(first)}, scored by the vault's rule from Hyperliquid's 00:00 UTC prices. A route that ends under the bar scores for DECAY, over it for TREND.</p>
        ${pair}
      </section>
      <section class="rec-main">
        <div class="rec-drawer" id="rec-drawer">
          <div class="rd-metal"><canvas></canvas></div><div class="rd-sheen"></div>
          <i class="screw s1"></i><i class="screw s2"></i><i class="screw s3"></i><i class="screw s4"></i>
          <div class="rd-top">
            <div class="rd-keys" id="rec-keys" role="group" aria-label="Filter by kind">${KINDS.map(([k, t]) => `<button class="rk on" data-k="${k}" aria-pressed="true"><i class="led"></i><b>${t}</b><span class="mono">${MARKETS.filter(m => m.kind === k).map(m => m.label).join(' · ')}</span></button>`).join('')}</div>
            <div class="rd-sum" id="rec-sum"></div>
          </div>
          <div class="rec-scroll" id="rec-scroll"><div class="rec-grid" id="rec-grid"></div></div>
          <div class="rd-bot">
            <div class="rd-scale" role="group" aria-label="Glyph scale"><span class="label">Glyph scale</span><button data-s="mag" class="on">Magnified</button><button data-s="true">True</button></div>
            <span class="rd-note mono" id="rec-note"></span>
          </div>
        </div>
      </section>
      <section class="sec rec-sw" id="rec-sw">
        <div class="wrap">
          <div class="sec-h"><div class="label">Every specimen · placed by the gap at S7</div><h2 class="engr">Where the gap landed.</h2><p id="rec-sw-p"></p></div>
          <div class="rec-swarm" id="rec-swarm"></div>
        </div>
      </section>
      <footer class="foot"><div class="wrap">${MARK}<nav><a href="#epochs">Epochs</a><a href="#record">Record</a><a href="#token">$DECAY</a><a href="#docs">Docs</a></nav><div class="foot-c"><span class="mono">Elysium 99901 · block ${Adapter.value(() => F.int(DATA.chain.elysium_block))}</span>${extLinks()}</div></div></footer>`;

      const drawer = $('#rec-drawer'), grid = $('#rec-grid');
      const cvHost = el('div', 'rg-cv'); cvHost.id = 'rec-cv';
      const spot = el('div', 'rec-spot'); spot.id = 'rec-spot'; cvHost.appendChild(spot);
      const mx = this.mx = new Matrix(cvHost, this);
      const layer = tagLayer(drawer), tag = new Tag(layer, '', { dx: 26, dy: -40 }); tag.hide(true);
      const sw = this.sw = new Swarm($('#rec-swarm'), this);
      const swLayer = tagLayer($('#rec-swarm')), swTag = new Tag(swLayer, '', { dx: 26, dy: -70 }); swTag.hide(true);

      /* metal and the light on it */
      const metalHost = $('.rd-metal', drawer), metalCv = $('canvas', metalHost);
      const paintMetal = () => { const r = drawer.getBoundingClientRect(), dpr = DPR(), H = Math.max(r.height, 600); const tex = Metal.get(Math.ceil(r.width), Math.ceil(H), dpr, 13);
        metalCv.width = tex.width; metalCv.height = tex.height; metalCv.style.width = Math.ceil(r.width) + 'px'; metalCv.style.height = Math.ceil(H) + 'px'; metalCv.getContext('2d').drawImage(tex, 0, 0); };
      let mw = 0, mh = 0; const dro = new ResizeObserver(() => { const r = drawer.getBoundingClientRect(); if (Math.abs(r.width - mw) > 1 || r.height > mh + 1) { mw = r.width; mh = Math.max(mh, r.height); paintMetal(); } }); dro.observe(drawer);
      let px = null; drawer.addEventListener('pointermove', e => { const r = drawer.getBoundingClientRect(); px = e.clientX - r.left; });
      drawer.addEventListener('pointerleave', () => { px = null; });

      /* rows, filter, summaries */
      const visRows = () => MARKETS.filter(m => st.kinds.has(m.kind));
      const visSpec = () => SPEC.filter(s => st.kinds.has(s.m.kind));
      function renderGrid() {
        const rows = visRows(), n = rows.length, fr = n + 2;
        let h = `<div class="rg-corner"><span class="label">Market</span><span class="mono">${T0S.length} weeks</span></div>
          <div class="rg-cols" style="--c:${NC}">${COLS.map((c, ci) => c.live
            ? `<div class="rg-h live" data-ci="${ci}" id="rec-live"><b>${T.wk(c.t0)}</b><span class="mono"><svg class="rg-gauge" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.5"/><path id="rec-arc"/></svg>running</span></div>`
            : `<div class="rg-h" data-ci="${ci}"><b>${T.wk(c.t0)}</b><span class="mono">${T.dShort(c.t0)}</span></div>`).join('')}</div>
          <div class="rg-th" id="rec-th"><span class="label">DECAY : TREND</span><span class="label">mean |D| %p</span></div>`;
        rows.forEach((m, i) => {
          const S = stats(SPEC.filter(s => s.m === m)), g0 = i === 0 || rows[i - 1].kind !== m.kind;
          h += `<a class="rg-lab${g0 && i ? ' grp' : ''}" style="grid-row:${i + 2}" href="#epoch-${m.slug}" data-m="${m.name}"><b>${m.label}</b><span class="mono">${m.kind} · ${m.weeks.length} wks</span><span class="rg-mini mono"><em class="decay">${S.d}</em>:<em class="trend">${S.t}</em></span></a>
            <div class="rg-tal${g0 && i ? ' grp' : ''}" style="grid-row:${i + 2}" data-m="${m.name}">${tally(S)}<span class="mono rt-m">${(S.mAbs * 100).toFixed(2)}</span></div>`;
        });
        h += `<div class="rg-fl" style="grid-row:${fr}"><span class="label">Each week</span><span class="mono">markets DECAY : TREND<br>mean D %p</span></div>
          <div class="rg-foot" id="rec-foot" style="grid-row:${fr};--c:${NC}">${COLS.map((c, ci) => {
            if (c.live) return `<div class="rg-f live"><span class="mono">S${T.nextK()} in</span><span class="mono" id="rec-cd">${T.hms(T.toNextStamp())}</span><span class="mono">S0 ${T.dShort(c.t0)}</span></div>`;
            const sp = rows.map(m => CELL[m.name][ci]).filter(Boolean), S = stats(sp);
            return sp.length ? `<div class="rg-f" data-ci="${ci}">${tally(S)}<span class="mono ${F.side(S.avg)}">${num(S.avg)}</span></div>` : '<div class="rg-f"></div>';
          }).join('')}</div>`;
        const A = stats(visSpec());
        h += `<div class="rg-ft" style="grid-row:${fr}">${tally(A, true)}<span class="mono rt-m">${(A.mAbs * 100).toFixed(2)}</span></div>`;
        h += `<i class="rec-mark rec-livecol" id="rec-livecol" style="grid-row:1 / span ${n + 2}"></i><i class="rec-mark rec-talcol" id="rec-talcol" style="grid-row:1 / span ${n + 2}"></i>`;
        grid.innerHTML = h; grid.style.setProperty('--n', n); grid.style.setProperty('--c', NC);
        cvHost.style.gridRow = `2 / span ${n}`; grid.appendChild(cvHost);
        mx.setRows(rows);
        // summary strip and the swarm text follow the filter
        const capW = A.cap;
        $('#rec-sum').innerHTML = `<div class="rs-side decay"><b class="mono">${A.d}</b><span class="label">weeks to DECAY</span></div><div class="rs-bar">${splitBar(A.d / Math.max(1, A.d + A.t), true)}<div class="rs-meta mono"><span><b>${A.n}</b> specimens</span><span>mean |D| <b>${(A.mAbs * 100).toFixed(2)}%p</b></span><span><b>${capW}</b> at the cap</span></div></div><div class="rs-side trend"><b class="mono">${A.t}</b><span class="label">weeks to TREND</span></div>`;
        const big = A.mT > A.mD ? ['TREND', A.mT, 'DECAY', A.mD] : ['DECAY', A.mD, 'TREND', A.mT];
        $('#rec-sw-p').textContent = `${A.d} of ${A.n} weeks ended under the bar and scored for DECAY. ${big[0]}'s weeks ran larger, with a mean |D| of ${(big[1] * 100).toFixed(2)}%p against ${(big[3] * 100).toFixed(2)}%p. ${capW ? capW + (capW === 1 ? ' week' : ' weeks') + ' passed the 5%p cap and gave one side all 200.' : 'No week reached the 5%p cap.'}`;
        $('#rec-note').textContent = st.mode === 'mag' ? 'Magnified opens small moves so every route shows its shape. Sides and order stay true.' : 'On the true scale 1%p of gap is the same height in every coupon. The split moves inside ±5%p.';
        sw.set(visSpec()); placeSpot();
        try { sessionStorage.setItem('decay.rec.kinds', [...st.kinds].join(',')); } catch (e) {}
      }
      function placeSpot() {
        const list = SPEC.filter(s => st.kinds.has(s.m.kind)); if (!list.length || !mx.w) return;
        const s = list.reduce((a, b) => Math.abs(b.D) > Math.abs(a.D) ? b : a); const R = mx.find(s); if (!R) return;
        Object.assign(spot.style, { left: R[0] + 'px', top: R[1] + 'px', width: R[2] + 'px', height: R[3] + 'px' }); page.spotSpec = s;
      }
      this.placeSpot = placeSpot;
      $$('.rk', drawer).forEach(b => b.onclick = () => {
        const k = b.dataset.k; if (st.kinds.has(k) && st.kinds.size === 1) { KINDS.forEach(([q]) => st.kinds.add(q)); } else if (st.kinds.has(k)) st.kinds.delete(k); else st.kinds.add(k);
        $$('.rk', drawer).forEach(q => { const on = st.kinds.has(q.dataset.k); q.classList.toggle('on', on); q.setAttribute('aria-pressed', on); });
        this.setHot(null); renderGrid();
      });
      $$('.rd-scale button', drawer).forEach(b => b.onclick = () => { st.mode = b.dataset.s; mx.mode = st.mode; $$('.rd-scale button', drawer).forEach(q => q.classList.toggle('on', q === b)); mx.build(); renderGrid(); });
      try { const saved = sessionStorage.getItem('decay.rec.kinds'); if (saved) { const ks = saved.split(',').filter(k => KINDS.some(q => q[0] === k)); if (ks.length) { st.kinds = new Set(ks); $$('.rk', drawer).forEach(q => { const on = st.kinds.has(q.dataset.k); q.classList.toggle('on', on); q.setAttribute('aria-pressed', on); }); } } } catch (e) {}
      renderGrid();

      /* hover: one specimen lit everywhere it appears */
      this.setHot = (s, src) => {
        if (src && st.src && src !== st.src && !s) return; // leaving one view does not clear what the other lit
        if (s === st.hot) return; st.hot = s; st.src = s ? src : null; mx.hot = s; sw.hot = s && !s.live ? s : null;
        $$('.rg-lab.hot, .rg-h.hot, .rg-tal.hot, .rg-f.hot', drawer).forEach(e => e.classList.remove('hot'));
        if (!s) { tag.hide(true); swTag.hide(true); return; }
        $$(`[data-m="${CSS.escape(s.m.name)}"]`, drawer).forEach(e => e.classList.add('hot')); $$(`[data-ci="${s.ci}"]`, drawer).forEach(e => e.classList.add('hot'));
        if (src === 'matrix') {
          swTag.hide(true); tag.set(s.live ? liveTagHtml(s) : tagHtml(s)); tag.node.className = 'tag rec-tag tone-' + (s.live ? 'ink' : s.D > 0 ? 'heat' : 'cool'); tag.hide(false);
          const a = mx.anchor(s), R = mx.find(s), cr = mx.cv.getBoundingClientRect(), dr = drawer.getBoundingClientRect(); if (!a || !R) return;
          const ox = cr.left - dr.left, oy = cr.top - dr.top, ax = ox + a[0], ay = oy + a[1], right = ox + R[0] + R[2] / 2 > dr.width * 0.55, tw = tag.node.offsetWidth;
          tag.o.dx = right ? ox + R[0] - 18 - tw - ax : ox + R[0] + R[2] + 18 - ax; tag.o.dy = oy + R[1] + R[3] / 2 - 16 - ay; tag.o.tilt = right ? 1.2 : -1.2; tag.place(ax, ay);
        } else if (src === 'swarm') {
          tag.hide(true); swTag.set(tagHtml(s)); swTag.node.className = 'tag rec-tag tone-' + (s.D > 0 ? 'heat' : 'cool'); swTag.hide(false);
          const a = sw.anchor(s); if (!a) return; const right = a[0] > sw.W * 0.5, tw = swTag.node.offsetWidth; swTag.o.dx = right ? -tw - 30 : 30; swTag.o.dy = -40; swTag.place(a[0], a[1]);
        }
      };
      this.pick = s => { if (s.live) { location.hash = 'epoch-' + s.m.slug; return; } this.inspect(s); };

      /* live bits: the real clock */
      const tick = Ticker.add(dt => {
        const cd = $('#rec-cd'); if (cd) cd.textContent = T.hms(T.toNextStamp());
        $$('.rec-tcd').forEach(e => e.textContent = T.hms(T.toNextStamp()));
        const arc = $('#rec-arc'); if (arc) { const f = T.dayFrac(), a = -Math.PI / 2 + f * Math.PI * 2, L = f > 0.5 ? 1 : 0; arc.setAttribute('d', `M10 2.5 A7.5 7.5 0 ${L} 1 ${(10 + 7.5 * Math.cos(a)).toFixed(2)} ${(10 + 7.5 * Math.sin(a)).toFixed(2)}`); }
        const dr = drawer.getBoundingClientRect(); if (dr.bottom > 0 && dr.top < innerHeight) { mx.draw(RM ? 0 : dt);
          mx.sx = px != null ? lerp(mx.sx ?? px, px, 0.18) : dr.width * (0.5 + 0.38 * Math.sin(mx.t / 8000)); drawer.style.setProperty('--sx', mx.sx.toFixed(1) + 'px'); }
        const sr = sw.host.getBoundingClientRect(); if (sr.bottom > 0 && sr.top < innerHeight) sw.draw(RM ? 0 : dt);
      });
      st.off.push(tick, () => mx.ro.disconnect(), () => sw.ro.disconnect(), () => dro.disconnect());
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!root.isConnected) return; mx.build(); sw.layout(); });
      // phones start at the newest weeks
      const sc = $('#rec-scroll'); let touched = false; sc.addEventListener('scroll', () => { if (sc.scrollLeft < sc.scrollWidth - sc.clientWidth - 2) touched = true; }, { passive: true });
      const sro = new ResizeObserver(() => { if (!touched && sc.scrollWidth > sc.clientWidth) { sc.scrollLeft = sc.scrollWidth; touched = false; } }); sro.observe(sc); st.off.push(() => sro.disconnect());
      // a link to a week opens it once the grid is on screen
      if (arg) requestAnimationFrame(() => { if (this.st === st) this.applyHash(arg); });
    },

    /* ---------- the address: #record/<slug>/<week>[+<week>] opens that inspection, #record closes it ---------- */
    applyHash(arg) {
      const st = this.st; if (!st) return false;
      const p = parse(arg);
      if (p) { this.inspect(p.s, p.s2); return true; }
      if (st.insp) this.close();
      // a link to a week the record does not hold lands on the record itself
      if (location.hash.startsWith('#record/')) history.replaceState(null, '', '#record');
      document.title = 'decay · Record';
      return true;
    },

    /* ---------- inspection: one week, or two of the same market side by side ---------- */
    inspect(s, s2 = null) {
      const st = this.st; if (!st || !s) return;
      if (s2 && (s2.m !== s.m || s2.w.t0 === s.w.t0)) s2 = null;
      if (!st.insp) {
        const ov = el('div', 'ri'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Specimen inspection');
        ov.innerHTML = `<div class="ri-sheet" id="ri-sheet">
          <header class="ri-h">
            <div class="ri-id"><i class="tag-hole"></i><div><div class="label" id="ri-k"></div><h3 id="ri-t"></h3></div></div>
            <div class="ri-res" id="ri-res"></div>
            <div class="ri-nav"><button data-d="-1" aria-label="Previous week">‹</button><button data-d="1" aria-label="Next week">›</button><button class="ri-x" aria-label="Close">×</button></div>
          </header>
          <div class="ri-row"><div class="ri-weeks" id="ri-weeks"></div><div class="ri-act"><span class="mono">← → week · ↑ ↓ market · Esc</span>
            <div class="ri-tools"><button class="ri-tb ri-two" id="ri-cmp" aria-pressed="false"><span>Compare</span><span>One week</span></button><button class="ri-tb" id="ri-swap" hidden>Swap</button><button class="ri-tb ri-two" id="ri-copy"><span>Copy link</span><span>Copied</span></button></div>
            <a class="ri-go" id="ri-go"></a></div></div>
          <div class="ri-body">
            <div class="plate ri-plate" id="ri-plate"></div>
            <div class="ri-side">
              <div class="ri-blk"><div class="ri-cap" id="ri-scap"><span class="label"></span><span class="mono"></span></div><div class="ri-strip" id="ri-strip"><canvas></canvas></div><div class="ri-day" id="ri-day" hidden></div></div>
              <div class="ri-blk ri-mathw"><div class="ri-cap" id="ri-mcap"><span class="label">Worked out</span><span class="mono"></span></div><div id="ri-math"></div></div>
            </div>
          </div>
        </div>`;
        document.body.appendChild(ov); requestAnimationFrame(() => ov.classList.add('on'));
        document.documentElement.classList.add('ri-lock');
        const I = st.insp = { ov, s: null, s2: null, cmp: false, hiK: -1, pinK: -1 };
        const plate = I.plate = new Plate($('#ri-plate', ov), { hoverable: true, ghostAlpha: 0.75, crosshair: true, reveal: true, pin: false, padT: 34, padB: 58, padR: 124, metalSeed: 5 });
        const fit = () => { const n = plate.w < 640; if (n === plate._n) return; plate._n = n; plate.o.payScale = !n; plate.o.padR = n ? 22 : 124; plate.o.padT = n ? 22 : 34; plate.o.padB = n ? 50 : 58; plate.resize(); };
        plate.on('resize', fit); fit();
        const L = tagLayer($('#ri-plate', ov)); I.tFocus = new Tag(L, '', { tone: 'heat', dx: 30, dy: 56, tilt: -1.5 }); I.tFocus2 = new Tag(L, '', { dx: 30, dy: -56, tilt: 1.5 }); I.tFocus2.hide(true);
        I.tHover = new Tag(L, '', { dx: 26, dy: -70 }); I.tHover.hide(true);
        plate.on('hover', r => { if (!r || r === plate.focus || r === plate.focus2) { I.tHover.hide(true); return; } I.tHover.set(weekTag(r)); I.tHover.node.className = 'tag tone-' + (r.w.run.D > 0 ? 'heat' : 'cool'); I.tHover.hide(false); });
        // a groove on the plate loads that week; while comparing it becomes week B
        const take = (m, t0) => { const w = allWeeks(m).find(x => x.t0 === t0); if (!w) return; const sp = specOf(m, w);
          if (!I.cmp) this.inspect(sp); else if (t0 !== I.s.w.t0 && t0 !== I.s2.w.t0) this.inspect(I.s, sp); };
        plate.on('pick', r => { if (r !== plate.focus && r !== plate.focus2) take(MK[r.market], r.w.t0); });
        // the day picked on the strip or the table, lit on each route
        const lightDay = (g, p, f) => { const a = f.pts[I.hiK - 1], b = f.pts[I.hiK]; g.save(); g.lineCap = 'round'; g.strokeStyle = 'rgba(255,255,255,.95)'; g.shadowColor = 'rgba(255,255,255,.9)'; g.shadowBlur = 18; g.lineWidth = 3; g.beginPath(); g.moveTo(p.X(a.x), p.Y(a.y)); g.lineTo(p.X(b.x), p.Y(b.y)); g.stroke(); g.restore(); p.rivet(p.X(b.x), p.Y(b.y), 5.5, true); };
        plate.extra.push((g, p) => {
          const f = p.focus, f2 = I.cmp ? p.focus2 : null; if (!f) return;
          if (I.hiK > 0 && !p.revealing) { lightDay(g, p, f); if (f2) lightDay(g, p, f2); }
          p.drawPin(p.X(1), p.Y(0), 13, false);
          const nar = p.w < 640; ov.classList.toggle('ri-nar', nar);
          if (f2) {
            // A and B named at their ends; on a narrow plate the header carries both summaries instead of the tags
            const ea = p.anchor(f.pts[f.pts.length - 1]), eb = p.anchor(f2.pts[f2.pts.length - 1]), aUp = ea.y <= eb.y, near = Math.abs(ea.y - eb.y) < 18;
            g.save(); g.font = '600 11px "Fragment Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
            for (const [e, k, up] of [[ea, 'A', aUp], [eb, 'B', !aUp]]) { const x = e.x + (e.x > p.w - 40 ? -16 : 16), y = e.y + (near ? (up ? -11 : 11) : 0);
              g.fillStyle = 'rgba(12,15,18,0.8)'; g.beginPath(); g.roundRect(x - 8, y - 8, 16, 16, 3); g.fill(); g.fillStyle = k === 'A' ? 'rgba(245,247,250,1)' : 'rgba(200,208,216,.92)'; g.fillText(k, x, y + 0.5); }
            g.restore();
            I.tFocus.hide(nar); I.tFocus2.hide(nar);
            if (!nar) { const av = p.trace(f).concat(p.trace(f2), [[p.X(1), p.Y(0)]]);
              I.tFocus.o.dx = ea.x > p.w * 0.5 ? -(I.tw || 280) - 40 : 40; I.tFocus.o.dy = aUp ? -84 : 84;
              I.tFocus2.o.dx = eb.x > p.w * 0.5 ? -(I.tw2 || 280) - 40 : 40; I.tFocus2.o.dy = aUp ? 84 : -84;
              I.tFocus.place(ea.x, ea.y, av); I.tFocus2.place(eb.x, eb.y, av); }
          } else {
            const e = f.pts[f.pts.length - 1], an = p.anchor(e); I.tFocus.o.dx = an.x > p.w * 0.5 ? -(I.tw || 280) - 40 : 40; I.tFocus.o.dy = an.y > p.h * 0.5 ? -84 : 84; I.tFocus.hide(nar); I.tFocus.place(an.x, an.y);
            I.tFocus2.hide(true);
          }
          if (p.hover && p.hover !== f && p.hover !== f2) { const hh = p.hover.pts[p.hover.pts.length - 1], b = p.anchor(hh); I.tHover.place(b.x, b.y); }
        });
        const strip = $('#ri-strip', ov), scv = $('canvas', strip), math = $('#ri-math', ov);
        I.redraw = () => { if (!I.s) return; if (I.cmp) stripDraw2(scv, I.s, I.s2, I.hiK); else stripDraw(scv, I.s, I.hiK); };
        I.sro = new ResizeObserver(() => I.redraw()); I.sro.observe(strip);
        I.day = () => { const d = $('#ri-day', ov); d.hidden = !I.cmp; if (I.cmp) d.innerHTML = dayHtml(I.s, I.s2, I.hiK); };
        const setK = k => { if (k === I.hiK) return; I.hiK = k; I.redraw(); $$('#ri-math tr', ov).forEach(tr => tr.classList.toggle('on', +tr.dataset.k === k && k > 0)); I.day(); };
        // pointing reads a day, a click or a tap keeps it until the next one
        const kAt = e => { const r = strip.getBoundingClientRect(), pl = r.width < 460 ? 22 : 34; return clamp(Math.round((e.clientX - r.left - pl) / (r.width - pl * 2) * 7), 0, 7); };
        const keep = k => { I.pinK = I.pinK === k ? -1 : k; setK(I.pinK); };
        strip.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') setK(kAt(e)); });
        strip.addEventListener('pointerleave', () => setK(I.pinK));
        strip.addEventListener('click', e => keep(kAt(e)));
        math.addEventListener('pointerover', e => { if (e.pointerType === 'touch') return; const tr = e.target.closest('tr[data-k]'); setK(tr ? +tr.dataset.k : I.pinK); });
        math.addEventListener('pointerleave', () => setK(I.pinK));
        math.addEventListener('click', e => { const tr = e.target.closest('tbody tr[data-k]'); if (tr) keep(+tr.dataset.k); });
        $$('.ri-nav [data-d]', ov).forEach(b => b.onclick = () => this.step(+b.dataset.d, 0));
        $('.ri-x', ov).onclick = () => this.close(); ov.addEventListener('click', e => { if (e.target === ov) this.close(); });
        $('#ri-cmp', ov).onclick = () => { if (I.cmp) this.inspect(I.s); else { const b = contrast(I.s); if (b) this.inspect(I.s, b); } };
        $('#ri-swap', ov).onclick = () => { if (I.cmp) this.inspect(I.s2, I.s); };
        const cp = $('#ri-copy', ov);
        cp.onclick = () => {
          const url = location.href, done = () => { cp.classList.add('ok'); clearTimeout(I.cpT); I.cpT = setTimeout(() => cp.classList.remove('ok'), 1600); };
          const plain = () => { const t = el('textarea'); t.value = url; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px;top:0'; ov.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); if (ok) done(); };
          try { navigator.clipboard.writeText(url).then(done, plain); } catch (e) { plain(); }
        };
        I.key = e => { if (Tour.ui) return; if (e.key === 'Escape') this.close(); else if (e.key === 'ArrowLeft') { e.preventDefault(); this.step(-1, 0); } else if (e.key === 'ArrowRight') { e.preventDefault(); this.step(1, 0); } else if (e.key === 'ArrowUp') { e.preventDefault(); this.step(0, -1); } else if (e.key === 'ArrowDown') { e.preventDefault(); this.step(0, 1); } };
        document.addEventListener('keydown', I.key);
        $('#ri-weeks', ov).addEventListener('click', e => { const b = e.target.closest('[data-t0]'); if (b) take(I.s.m, +b.dataset.t0); });
      }
      const I = st.insp, ov = I.ov, m = s.m, r = s.w.run, pay = s.pay, prevM = I.s && I.s.m, cmp = !!s2;
      I.s = s; I.s2 = s2; I.cmp = cmp; I.hiK = -1; I.pinK = -1; this.setHot(null);
      ov.classList.toggle('ri-c', cmp);
      $('#ri-k', ov).textContent = `${m.kind} · oraclePx(${m.idx0807}) · 3×`;
      $('#ri-t', ov).innerHTML = cmp ? `<b>${m.label}</b> <span class="ri-tw">${abKey('A')}${keyOf(s)}</span> <span class="mono">vs</span> <span class="ri-tw">${abKey('B')}${keyOf(s2)}</span>`
        : `<b>${m.label}</b> <span>${wkName(m, s.w.t0)}</span> <span class="mono">${T.range(s.w.t0)}</span>`;
      $('#ri-res', ov).innerHTML = cmp ? cmpRes(s, s2) : `<b class="mono ${F.side(r.D)}">D ${F.pp(r.D)}</b><div class="ri-split">${splitBar(pay.w, true)}<div class="mono"><span class="decay">DECAY ${pay.decay.toFixed(2)}</span><span class="trend">TREND ${pay.trend.toFixed(2)}</span></div></div>`;
      // this market's weeks; a linked week older than the grid sits first, set apart
      const old = [s, s2].filter(x => x && x.arch).map(x => x.w).sort((a, b) => a.t0 - b.t0);
      const wbtn = (w, arch) => { const D = w.run.D, inten = Math.abs(DC.split(D) - 0.5) * 2, isA = w.t0 === s.w.t0, isB = cmp && w.t0 === s2.w.t0, nm = arch ? T.wkKey(w.t0) : T.wk(w.t0);
        return `<button data-t0="${w.t0}" class="${isA ? 'on ' : isB ? 'on2 ' : ''}${arch ? 'arch ' : ''}${D > 0 ? 'd' : 't'}" style="--i:${(0.18 + 0.82 * inten).toFixed(3)}" title="${nm} · D ${F.pp(D)}"><i></i><span class="mono">${cmp && (isA || isB) ? abKey(isA ? 'A' : 'B') : ''}${nm}</span></button>`; };
      $('#ri-weeks', ov).innerHTML = `<span class="label">${m.label} weeks</span>` + old.map(w => wbtn(w, true)).join('') + (old.length ? '<i class="ri-wgap" aria-hidden="true"></i>' : '') + m.weeks.map(w => wbtn(w, false)).join('');
      const wk = $('#ri-weeks', ov), onb = $('button.on', wk); if (onb && wk.scrollWidth > wk.clientWidth) wk.scrollLeft = onb.offsetLeft - wk.clientWidth / 2;
      const [sl, sm] = cmp ? ['Both weeks · % from each S0', 'A solid · B dashed · orange days moved the gap toward DECAY · blue toward TREND'] : ['The week · one price per 00:00 UTC', 'orange days moved the gap toward DECAY · blue toward TREND'];
      $('#ri-scap .label', ov).textContent = sl; $('#ri-scap .mono', ov).textContent = sm;
      $('#ri-mcap .mono', ov).textContent = cmp ? 'both settlements, step by step · last column A − B' : 'the vault\'s settlement, step by step';
      $('#ri-math', ov).innerHTML = cmp ? mathHtml2(s, s2) : mathHtml(s);
      I.day();
      const go = $('#ri-go', ov); go.href = '#epoch-' + m.slug; go.textContent = `Load ${T.wk(LOAD_T0)} on ${m.label} →`; go.onclick = () => this.close();
      const cb = $('#ri-cmp', ov); cb.classList.toggle('alt', cmp); cb.setAttribute('aria-pressed', cmp); $('#ri-swap', ov).hidden = !cmp;
      const nb = cmp ? this.nbr2(-1) : this.nbr(s, -1, 0), na = cmp ? this.nbr2(1) : this.nbr(s, 1, 0); $('.ri-nav [data-d="-1"]', ov).disabled = !nb; $('.ri-nav [data-d="1"]', ov).disabled = !na;
      // the plate: this market's weeks as grooves, the inspected week engraved again (and the compared one beside it)
      const p = I.plate, rs = routesOf([m.name]), routeOf = x => rs.find(q => q.w.t0 === x.w.t0) || { id: m.name + '@' + x.w.t0, market: m.name, w: x.w, pts: x.w.run.pts };
      const fa = routeOf(s), fb = cmp ? routeOf(s2) : null;
      let xmin = 1, xmax = 1, ymin = -0.06, ymax = 0.06; for (const q of rs.concat([fa, fb].filter(Boolean))) for (const pt of q.pts) { xmin = Math.min(xmin, pt.x); xmax = Math.max(xmax, pt.x); ymin = Math.min(ymin, pt.y); ymax = Math.max(ymax, pt.y); }
      let span = Math.max(1 - xmin, xmax - 1, 0.04) + 0.02, yr = [Math.min(ymin - 0.01, -0.07), Math.max(ymax + 0.01, 0.07)];
      // a new market gets its own scale; within one market the scale only widens, so browsing weeks never rescales the plate under you
      if (prevM === m) { span = Math.max(span, p.o.xr[1] - 1); yr = [Math.min(yr[0], p.o.yr[0]), Math.max(yr[1], p.o.yr[1])]; }
      if (prevM !== m || span !== p.o.xr[1] - 1 || yr[0] !== p.o.yr[0] || yr[1] !== p.o.yr[1]) { p.o.xr = [1 - span, 1 + span]; p.o.yr = yr; p.o.metalSeed = 5 + m.name.length; p.resize(); }
      p.setRoutes(rs); p.focus = fa; p.focus2 = fb; p.t = 0; p.hover = null; I.tHover.hide(true);
      I.tFocus.set(cmp ? cmpTag(fa, 'A') : weekTag(fa)); I.tFocus.node.className = 'tag tone-' + (r.D > 0 ? 'heat' : 'cool'); I.tw = I.tFocus.node.offsetWidth;
      if (cmp) { I.tFocus2.set(cmpTag(fb, 'B')); I.tFocus2.node.className = 'tag tone-' + (s2.w.run.D > 0 ? 'heat' : 'cool'); I.tFocus2.hide(false); I.tw2 = I.tFocus2.node.offsetWidth; } else I.tFocus2.hide(true);
      // the address and the title name what is open, without adding a history entry per week
      const hash = '#' + hashOf(s, s2); if (location.hash !== hash) history.replaceState(null, '', hash);
      document.title = `decay · ${m.label} ${keyOf(s)}${cmp ? ' vs ' + keyOf(s2) : ''}`;
      I.redraw();
    },
    // the next week in the grid row, or along every week the market holds when the week is older than the grid
    nbr(s, dw, dm) {
      const st = this.st, rows = MARKETS.filter(m => st.kinds.has(m.kind)).concat(st.kinds.has(s.m.kind) ? [] : [s.m]);
      if (s.arch && dw) { const L = allWeeks(s.m), w = L[L.findIndex(x => x.t0 === s.w.t0) + dw]; return w ? specOf(s.m, w) : null; }
      if (s.arch) { let ri = rows.indexOf(s.m); for (let k = 0; k < rows.length; k++) { ri = (ri + dm + rows.length) % rows.length; const L = allWeeks(rows[ri]); if (L.length) return specOf(rows[ri], L.reduce((a, b) => Math.abs(b.t0 - s.w.t0) < Math.abs(a.t0 - s.w.t0) ? b : a)); } return null; }
      if (dw) { const row = CELL[s.m.name]; for (let ci = s.ci + dw; ci >= 0 && ci < NC; ci += dw) { const c = row[ci]; if (c && !c.live) return c; } return null; }
      let ri = rows.indexOf(s.m); for (let k = 0; k < rows.length; k++) { ri = (ri + dm + rows.length) % rows.length; const row = CELL[rows[ri].name]; for (let d = 0; d < NC; d++) for (const ci of [s.ci - d, s.ci + d]) { const c = row[ci]; if (c && !c.live) return c; } } return null;
    },
    // while comparing, ‹ › walk week B through every week of the market, stepping over A
    nbr2(dw) {
      const I = this.st && this.st.insp; if (!I || !I.cmp) return null;
      const L = allWeeks(I.s.m); let i = L.findIndex(x => x.t0 === I.s2.w.t0) + dw;
      if (L[i] && L[i].t0 === I.s.w.t0) i += dw;
      return L[i] ? specOf(I.s.m, L[i]) : null;
    },
    step(dw, dm) {
      const I = this.st && this.st.insp; if (!I) return;
      if (I.cmp && dw) { const n = this.nbr2(dw); if (n) this.inspect(I.s, n); return; }
      const n = this.nbr(I.s, dw, dm); if (!n) return;
      // a new market while comparing keeps comparing: its own contrasting week comes along
      this.inspect(n, I.cmp ? contrast(n) : null);
    },
    close() {
      const I = this.st && this.st.insp; if (!I) return; this.st.insp = null;
      document.removeEventListener('keydown', I.key); I.sro.disconnect(); Plate.all.delete(I.plate); document.documentElement.classList.remove('ri-lock'); clearTimeout(I.cpT);
      I.ov.classList.remove('on'); setTimeout(() => I.ov.remove(), 260);
      if (location.hash.startsWith('#record/')) history.replaceState(null, '', '#record');
      if (current === this) document.title = 'decay · Record';
    },
    unmount() { if (!this.st) return; this.close(); this.st.off.forEach(f => f()); this.st = null; },
    tour() {
      const st = this.st;
      if (st && st.insp) return [
        { sel: '#ri-plate', t: 'The plate', d: 'This week is the bright route. The faint grooves are the same market\'s other weeks. Click one to load it.', pad: -20 },
        { sel: '#ri-strip', t: 'One price a day', d: 'Eight 00:00 UTC stamps. Each day is coloured by which way it moved the gap. Hover a day to find it on the plate.' },
        { sel: '#ri-math', t: 'Worked out', d: 'The vault settles with these lines and nothing else. Same prices in, same split out.' },
      ];
      const s = this.spotSpec, side = s ? (s.D > 0 ? 'DECAY' : 'TREND') : '';
      return [
        { sel: '#rec-head', t: 'The record', d: `Every closed week of ${MARKETS.length} markets since ${T.dShort(T0S[0])}, scored by the same rule the vault runs at settlement.` },
        { sel: '#rec-spot', t: 'One specimen', d: s ? `The pin is the week's first 00:00 UTC price. The bar is 3× from the endpoints. The route is 3× reset every midnight. ${s.m.label} ${T.wk(s.w.t0)} ended ${F.pp(Math.abs(s.D)).slice(1)} ${s.D > 0 ? 'under' : 'over'} the bar, so the rule gives ${side} ${s.pay[side.toLowerCase()].toFixed(0)} of 200.` : 'Hover any coupon to read its stamps.', pad: 8 },
        { sel: '#rec-keys', t: 'Filter by kind', d: 'Crypto, stocks, the index and gold. Every count on the page follows the filter.' },
        { sel: '#rec-talcol', t: 'Per market', d: 'How many weeks went each way, and how far the gap usually opens. A wide gap means a bigger split.' },
        { sel: '#rec-foot', t: 'Per week', d: 'How many markets chopped in the same week, and the mean gap across them.' },
        { sel: '#rec-livecol', t: 'The running week', d: `${T.wk(RUN_T0)} opened ${T.dShort(RUN_T0)} 00:00 UTC. A price lands every midnight and the gap opens from S2.` },
        { sel: '#rec-swarm', t: 'Where the gap landed', d: 'One rail per market, widest first. Left of centre scored for DECAY, right of it for TREND. Past 5%p one side takes all 200.' },
      ];
    }
  };
})();
