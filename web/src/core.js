/* decay — core: data, contract math, plate renderer, tags, router, menu, tour */
'use strict';
const DAY = 86400000;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const RM = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- contract math (DecayVault rules) ---------- */
const DC = {
  L: 3, C: 0.10, FLOOR: 0.05,
  // w_decay = clamp(0.5 + D / 0.10, 0, 1)
  split(D) { return clamp(0.5 + D / this.C, 0, 1); },
  // S: [S0..Sk] daily 00:00 UTC stamps. Returns running path in plate coordinates.
  run(S, L = this.L) {
    let comp = 1; const pts = [{ x: 1, y: 0, k: 0, comp: 1, lin: 1, D: 0 }];
    for (let k = 1; k < S.length; k++) {
      const r = S[k] / S[k - 1] - 1;
      comp *= Math.max(1 + L * r, this.FLOOR);
      const lin = 1 + L * (S[k] / S[0] - 1);
      pts.push({ x: S[k] / S[0], y: comp - lin, k, comp, lin, D: lin - comp, r });
    }
    const last = pts[pts.length - 1];
    return { pts, D: last.D, w: this.split(last.D), R_lin: last.lin - 1, R_comp: last.comp - 1, move: S[S.length - 1] / S[0] - 1 };
  },
  payout(D, pool = 200) { const w = this.split(D); return { decay: pool * w, trend: pool * (1 - w), w }; },
  // matched-only escrow with SLOT-30 priority on the heavy side
  load(vd, vt, holderShare = 0) {
    const M = Math.min(vd, vt), heavy = vd > vt ? 'decay' : (vt > vd ? 'trend' : null);
    return { M, heavy, refund: { decay: vd - M, trend: vt - M }, slot: 0.3 * M, holderShare };
  }
};

/* ---------- data ---------- */
const MK = {};               // market name -> {name, slug, label, kind, weeks:[{t0,S,run}], cur}
const FLAGSHIP = ['xyz:NVDA', 'HYPE', 'BTC'];
// The site shows the last 11 closed weeks per market, the span its plates, archive and record are laid out for.
const HISTORY_WEEKS = 11;
const recentWeeks = weeks => weeks.slice(-HISTORY_WEEKS);
const LABEL = { 'xyz:NVDA': 'NVDA', 'xyz:TSLA': 'TSLA', 'xyz:ANT': 'ANT', 'xyz:MSTR': 'MSTR', 'xyz:SP500': 'S&P 500', 'xyz:GOLD': 'GOLD', BTC: 'BTC', ETH: 'ETH', SOL: 'SOL', HYPE: 'HYPE' };
const KIND = { 'xyz:NVDA': 'stock', 'xyz:TSLA': 'stock', 'xyz:ANT': 'stock', 'xyz:MSTR': 'stock', 'xyz:SP500': 'index', 'xyz:GOLD': 'metal', BTC: 'crypto', ETH: 'crypto', SOL: 'crypto', HYPE: 'crypto' };
const slugOf = n => n.toLowerCase().replace('xyz:', 'xyz-').replace(/[^a-z0-9-]/g, '');
// one market order across the site: crypto, stocks, index, metal; any other market follows in data order
const ORDER = ['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:NVDA', 'xyz:TSLA', 'xyz:ANT', 'xyz:MSTR', 'xyz:SP500', 'xyz:GOLD'];
const rankOf = n => { const i = ORDER.indexOf(n); return i < 0 ? ORDER.length : i; };
(function initData() {
  for (const [name, m] of Object.entries(DATA.markets).sort((a, b) => rankOf(a[0]) - rankOf(b[0]))) {
    const weeks = recentWeeks(m.weeks).map(w => ({ t0: w.t0, S: w.S, run: DC.run(w.S) }));
    MK[name] = { name, slug: slugOf(name), label: LABEL[name] || name, kind: KIND[name] || '', weeks, cur: m.cur, idx0807: (DATA.chain.oracle_0807[name] || {}).idx, flagship: FLAGSHIP.includes(name) };
  }
})();
const MARKETS = Object.values(MK);
const bySlug = s => MARKETS.find(m => m.slug === s);

/* ---------- UTC and epoch boundaries ---------- */
const T = {
  get day0() { const now = this.now(); return now - now % DAY; },
  now() { return Date.now(); },
  isoWeek(t) { const d = new Date(t); const day = (d.getUTCDay() + 6) % 7; const th = new Date(t - day * DAY + 3 * DAY); const y = th.getUTCFullYear(); const jan4 = Date.UTC(y, 0, 4); const w1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY; return 1 + Math.floor((th - w1) / (7 * DAY)); },
  wk(t) { return 'W' + this.isoWeek(t); },
  // the week's year by the same Thursday rule, so a week key names one week across years
  isoYear(t) { const day = (new Date(t).getUTCDay() + 6) % 7; return new Date(t - day * DAY + 3 * DAY).getUTCFullYear(); },
  wkKey(t) { return this.isoYear(t) + '-W' + String(this.isoWeek(t)).padStart(2, '0'); },
  isoDate(t) { return new Date(t).toISOString().slice(0, 10); },
  dShort(t) { const d = new Date(t); return d.getUTCDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]; },
  range(t0) { return this.dShort(t0) + ' → ' + this.dShort(t0 + 7 * DAY); },
  hms(ms) { ms = Math.max(0, ms); const s = Math.floor(ms / 1000), d = Math.floor(s / 86400); return (d ? d + 'd ' : '') + [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60].map(v => String(v).padStart(2, '0')).join(':'); },
  dayFrac() { return (this.now() % DAY) / DAY; },
  toNextStamp() { return DAY - (this.now() % DAY); },
  // the start day follows the vault's epochOffset through RUN_T0 and LOAD_T0
  day(t) { return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(t).getUTCDay()]; },
  nextK() { return clamp(Math.floor((this.now() - RUN_T0) / DAY) + 1, 1, 7); },
};
let [RUN_T0, LOAD_T0] = Adapter.epochTimes();

/* ---------- formatting ---------- */
const F = {
  pp(v, d = 2) { const s = (v * 100).toFixed(d); return (v > 0 ? '+' : v < 0 ? '−' : '±') + s.replace('-', '') + '%p'; },
  pct(v, d = 2) { const s = (v * 100).toFixed(d); return (v > 0 ? '+' : v < 0 ? '−' : '') + s.replace('-', '') + '%'; },
  usd(v, d = 2) { return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); },
  px(v) { if (!Number.isFinite(v)) return '—'; const a = Math.abs(v); const d = a >= 10000 ? 0 : a >= 1000 ? 1 : a >= 100 ? 2 : a >= 10 ? 3 : 4; return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); },
  int(v) { return v.toLocaleString('en-US'); },
  hex(v, n = 6) { return '0x…' + v.toString(16).padStart(n, '0'); },
  side(D) { return D > 0 ? 'decay' : D < 0 ? 'trend' : 'even'; },
};

/* ---------- brushed titanium texture (generated once per size) ---------- */
const Metal = {
  cache: new Map(),
  get(w, h, dpr, seed = 7) {
    const key = w + 'x' + h + '@' + dpr + ':' + seed;
    if (this.cache.has(key)) return this.cache.get(key);
    const c = document.createElement('canvas'); c.width = Math.ceil(w * dpr); c.height = Math.ceil(h * dpr);
    const g = c.getContext('2d'); g.scale(dpr, dpr);
    let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const base = g.createLinearGradient(0, 0, w * 0.35, h);
    base.addColorStop(0, '#20252a'); base.addColorStop(0.5, '#181c20'); base.addColorStop(1, '#121519');
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    // horizontal brushing: many faint streaks
    const n = Math.floor(h * 2.4);
    for (let i = 0; i < n; i++) {
      const y = rnd() * h, x = rnd() * w * 1.2 - w * 0.1, len = 60 + rnd() * w * 0.7;
      const a = rnd() * 0.055; const light = rnd() > 0.5;
      g.strokeStyle = light ? `rgba(220,228,236,${a})` : `rgba(0,0,0,${a * 1.6})`;
      g.lineWidth = 0.5 + rnd() * 0.9; g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (rnd() - 0.5) * 0.6); g.stroke();
    }
    // fine grain
    const id = g.getImageData(0, 0, c.width, c.height), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const v = (rnd() - 0.5) * 7; d[i] += v; d[i + 1] += v; d[i + 2] += v; }
    g.putImageData(id, 0, 0);
    // vignette
    const vg = g.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.2, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = vg; g.fillRect(0, 0, w, h);
    this.cache.set(key, c); return c;
  }
};

/* ---------- Plate: the test plate renderer ----------
   x axis: price vs S0 (S/S0). y axis: gap to linear 3× (compound − linear) = −D.
   The tungsten bar is y = 0. Rails at ±SAT (0.05). */
class Plate {
  constructor(host, o = {}) {
    this.host = host; this.o = Object.assign({ inner: 0.74, xr: [0.78, 1.24], yr: [-0.125, 0.085], padL: 64, padR: 120, padT: 40, padB: 56, ghostAlpha: 0.55, scale: true, rails: true, pin: true, sat: 0.05, metalSeed: 7, compact: false, payScale: true }, o);
    this.cv = el('canvas', 'plate-cv'); host.appendChild(this.cv);
    this.g = this.cv.getContext('2d');
    this.routes = []; this.focus = null; this.focus2 = null; this.rv0 = 0; this.lives = null; this.live = null; this.hover = null; this.pointer = null; this.t = 0; this.pulse = 0;
    this.listeners = {}; this.extra = [];
    this.ro = new ResizeObserver(() => { if (this.host.isConnected) this.resize(); }); this.ro.observe(host); this.resize();
    host.addEventListener('pointermove', e => { const r = this.cv.getBoundingClientRect(); this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top }; this.pickHover(); });
    host.addEventListener('pointerleave', () => { this.pointer = null; if (this.hover) { this.hover = null; this.emit('hover', null); } });
    host.addEventListener('click', () => { if (this.hover) this.emit('pick', this.hover); });
    Plate.all.add(this);
  }
  on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
  destroy() { if (this.ro) this.ro.disconnect(); this.listeners = {}; Plate.all.delete(this); }
  emit(ev, v) { (this.listeners[ev] || []).forEach(f => f(v)); }
  resize() {
    const r = this.host.getBoundingClientRect(); const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(10, r.width); this.h = Math.max(10, r.height); this.dpr = dpr;
    this.cv.width = Math.round(this.w * dpr); this.cv.height = Math.round(this.h * dpr);
    this.cv.style.width = this.w + 'px'; this.cv.style.height = this.h + 'px';
    const o = this.o, narrow = this.w < 640;
    this.pl = narrow ? Math.min(o.padL, 34) : o.padL; this.pr = narrow ? Math.min(o.padR, 58) : o.padR;
    this.metal = Metal.get(this.w, this.h, dpr, o.metalSeed);
    this.emit('resize');
  }
  X(x) { const [a, b] = this.o.xr; return this.pl + (x - a) / (b - a) * (this.w - this.pl - this.pr); }
  // y: inside ±sat the scale is wide (the split moves there); beyond it the payout is capped, so the over-range is compressed
  Yf(y) { const [a, b] = this.o.yr, s = this.o.sat, k = this.o.inner; if (!k) return (b - y) / (b - a);
    const o = (1 - k) / 2; if (y >= s) return o * (1 - (y - s) / Math.max(1e-9, b - s)); if (y <= -s) return 1 - o * (1 - (-s - y) / Math.max(1e-9, -s - a)); return o + k * (s - y) / (2 * s); }
  Y(y) { return this.o.padT + this.Yf(y) * (this.h - this.o.padT - this.o.padB); }
  invY(py) { let lo = this.o.yr[0], hi = this.o.yr[1]; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (this.Y(m) > py) lo = m; else hi = m; } return (lo + hi) / 2; }
  setRoutes(list) { this.routes = list; }
  // a new focus draws in again, stamp by stamp
  setFocus(r) { if (r !== this.focus) { this.focus = r; this.rv0 = this.t; } }
  pickHover() {
    if (!this.pointer || !this.o.hoverable) return;
    let best = null, bd = 14 * 14;
    for (const r of this.routes) {
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i];
        const ax = this.X(a.x), ay = this.Y(a.y), bx = this.X(b.x), by = this.Y(b.y);
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
        const t = clamp(((this.pointer.x - ax) * dx + (this.pointer.y - ay) * dy) / L2, 0, 1);
        const qx = ax + t * dx - this.pointer.x, qy = ay + t * dy - this.pointer.y, d = qx * qx + qy * qy;
        if (d < bd) { bd = d; best = r; }
      }
    }
    if (best !== this.hover) { this.hover = best; this.emit('hover', best); this.host.style.cursor = best ? 'pointer' : ''; }
  }
  anchor(pt) { return { x: this.X(pt.x), y: this.Y(pt.y) }; }
  trace(r) { const out = []; if (!r) return out; const P = r.pts; for (let i = 1; i < P.length; i++) { const a = this.anchor(P[i - 1]), b = this.anchor(P[i]), n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 10)); for (let j = 0; j <= n; j++) out.push([lerp(a.x, b.x, j / n), lerp(a.y, b.y, j / n)]); } return out; }
  /* ---- drawing ---- */
  draw(dt) {
    const g = this.g, w = this.w, h = this.h, o = this.o;
    this.t += dt; g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.drawImage(this.metal, 0, 0, w, h);
    // light band following pointer (anisotropic sheen across horizontal brushing)
    const lx = this.pointer ? this.pointer.x : w * (0.5 + 0.32 * Math.sin(this.t / 9000));
    const sheen = g.createLinearGradient(lx - 260, 0, lx + 260, 0);
    sheen.addColorStop(0, 'rgba(230,236,242,0)'); sheen.addColorStop(0.5, `rgba(230,236,242,${this.pointer ? 0.085 : 0.05})`); sheen.addColorStop(1, 'rgba(230,236,242,0)');
    g.globalCompositeOperation = 'screen'; g.fillStyle = sheen; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';
    if (o.scale) this.drawScale();
    if (o.rails) this.drawRails();
    // hysteresis haze under focus
    if (this.focus && !o.compact && !this.revealing) this.drawHaze(this.focus);
    // ghosts
    for (const r of this.routes) if (r !== this.focus && r !== this.focus2 && r !== this.hover) this.drawGhost(r);
    if (this.focus2 && this.focus2 !== this.focus && this.focus2 !== this.hover) this.drawHot(this.focus2, 0.9, false);
    this.drawBar();
    if (this.hover && this.hover !== this.focus) this.drawHot(this.hover, 0.85, false);
    if (this.focus) this.drawHot(this.focus, 1, true);
    this.drawCapLabels();
    if (this.pointer && o.crosshair) this.drawCross();
    for (const f of this.extra) f(g, this);
    if (o.pin) this.drawPin(this.X(1), this.Y(0), o.compact ? 7 : 13, true);
    if (this.live) this.drawLive();
    if (this.lives) this.drawLives();
  }
  engrave(path, width = 1, alpha = 1) {
    const g = this.g;
    g.save(); g.lineWidth = width; g.lineCap = 'round'; g.lineJoin = 'round';
    g.translate(0, 1); g.strokeStyle = `rgba(215,224,232,${0.2 * alpha})`; path(); g.stroke();
    g.translate(0, -1); g.strokeStyle = `rgba(2,3,5,${0.9 * alpha})`; path(); g.stroke();
    g.restore();
  }
  drawScale() {
    const g = this.g, o = this.o, w = this.w, h = this.h;
    const y0 = this.Y(o.yr[0]), y1 = this.Y(o.yr[1]), x0 = this.X(o.xr[0]), x1 = this.X(o.xr[1]);
    if (!o.compact && o.frame !== false) {
      // the measuring field is a machined recess with four screws
      const fx0 = x0 - 14, fx1 = x1 + 14, fy0 = y1 - 14, fy1 = y0 + 4;
      g.save(); g.fillStyle = 'rgba(0,0,0,0.18)'; g.beginPath(); g.roundRect(fx0, fy0, fx1 - fx0, fy1 - fy0, 10); g.fill(); g.restore();
      this.engrave(() => { g.beginPath(); g.roundRect(fx0, fy0, fx1 - fx0, fy1 - fy0, 10); }, 1, 0.9);
      for (const [sx, sy] of [[fx0 + 10, fy0 + 10], [fx1 - 10, fy0 + 10], [fx0 + 10, fy1 - 10], [fx1 - 10, fy1 - 10]]) { this.rivet(sx, sy, 3.2, false); g.save(); g.strokeStyle = 'rgba(20,22,25,0.9)'; g.lineWidth = 1; g.beginPath(); g.moveTo(sx - 2.2, sy - 2.2); g.lineTo(sx + 2.2, sy + 2.2); g.stroke(); g.restore(); }
    }
    g.font = `${o.compact ? 9 : 10.5}px "Fragment Mono", ui-monospace, monospace`; g.textBaseline = 'middle';
    // x ticks: every 1% price, label every 5% (every 10% when 5% is narrower than a label); xlab: false leaves the labels to a covering strip
    const every = this.X(1.05) - this.X(1) >= 38 ? 5 : 10, xlab = !o.compact && o.xlab !== false;
    for (let p = Math.ceil(o.xr[0] * 100); p <= Math.floor(o.xr[1] * 100); p++) {
      const x = this.X(p / 100), major = p % 5 === 0, tall = major ? 9 : 4;
      this.engrave(() => { g.beginPath(); g.moveTo(x, y0 + 6); g.lineTo(x, y0 + 6 + tall); }, 1, major ? 1 : 0.7);
      if (major && xlab && (p - 100) % every === 0) { g.fillStyle = 'rgba(160,170,180,0.62)'; g.textAlign = 'center'; const v = p - 100; g.fillText((v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%', x, y0 + 26); }
    }
    // y ticks: every 1%p, label every 5%p
    // capped zones beyond ±sat
    this.capSpec = [];
    if (o.inner) for (const sg of [1, -1]) { const ya = this.Y(sg * o.sat), yb = this.Y(sg > 0 ? o.yr[1] : o.yr[0]); const top = Math.min(ya, yb), hh = Math.abs(yb - ya);
      g.save(); g.beginPath(); g.rect(x0, top, x1 - x0, hh); g.clip(); g.strokeStyle = sg > 0 ? 'rgba(91,143,255,0.07)' : 'rgba(255,106,36,0.08)'; g.lineWidth = 1; for (let k = -hh; k < x1 - x0; k += 9) { g.beginPath(); g.moveTo(x0 + k, top + hh); g.lineTo(x0 + k + hh, top); g.stroke(); } g.restore();
      // the label itself is drawn after the grooves (drawCapLabels), so no route runs through its letters
      // a phone-width plate uses the short form the epoch plates use
      if (!o.compact) { g.font = '600 10px "Barlow Condensed", sans-serif'; g.textAlign = 'left'; this.capSpec.push({ color: sg > 0 ? 'rgba(143,179,255,0.62)' : 'rgba(255,150,100,0.66)', text: (sg > 0 ? 'OVER +5%P · TREND CAPPED' : 'UNDER −5%P · DECAY CAPPED') + (w < 640 ? '' : ' AT 200'), y: top + hh / 2 + 3 }); } }
    const ylab = [];
    for (let p = Math.ceil(o.yr[0] * 100); p <= Math.floor(o.yr[1] * 100); p++) {
      if (o.inner && Math.abs(p) > o.sat * 100 && p % 5) continue;
      const y = this.Y(p / 100), major = p % 5 === 0;
      this.engrave(() => { g.beginPath(); g.moveTo(x0 - 6 - (major ? 9 : 4), y); g.lineTo(x0 - 6, y); }, 1, major ? 1 : 0.7);
      if (major && !o.compact && p !== 0) ylab.push([p, y]);
    }
    // labels nearest the bar first; one that would sit closer than a line to a drawn label is left out (the capped zones are compressed)
    g.fillStyle = 'rgba(160,170,180,0.55)'; g.textAlign = 'right'; const drawn = [];
    for (const [p, y] of ylab.sort((a, b) => Math.abs(a[0]) - Math.abs(b[0]))) if (drawn.every(d => Math.abs(d - y) >= 11)) { drawn.push(y); g.fillText((p > 0 ? '+' : '−') + Math.abs(p) + '', x0 - 20, y); }
    if (!o.compact) {
      g.save(); g.fillStyle = 'rgba(150,160,170,0.55)'; g.font = '600 10.5px "Barlow Condensed", sans-serif'; g.textAlign = 'center';
      if (xlab) g.fillText('PRICE VS S0 · 00:00 UTC', (x0 + x1) / 2, y0 + 44);
      g.translate(x0 - 44, (y0 + y1) / 2); g.rotate(-Math.PI / 2); g.fillText('3× RESET DAILY − 3× ENDPOINTS  (%P)', 0, 0); g.restore();
    }
  }
  // the capped-zone labels: each on a small dark plate, at the end of the zone the lit routes leave clear
  drawCapLabels() {
    const g = this.g, o = this.o, spec = this.capSpec || []; this.capBoxes = [];
    if (!spec.length) return;
    const hot = this.trace(this.focus).concat(this.trace(this.focus2), this.livePts());
    const x0 = this.X(o.xr[0]), x1 = this.X(o.xr[1]);
    g.save(); g.font = '600 10px "Barlow Condensed", sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
    for (const c of spec) {
      const tw = g.measureText(c.text).width, y = c.y, cost = x => hot.filter(([px, py]) => px > x - 10 && px < x + tw + 10 && py > y - 12 && py < y + 12).length;
      const left = x0 + 8, right = x1 - 8 - tw, bx = cost(right) < cost(left) ? right : left;
      g.fillStyle = 'rgba(12,15,18,0.72)'; g.beginPath(); g.roundRect(bx - 5, y - 8, tw + 10, 15, 3); g.fill();
      g.fillStyle = c.color; g.fillText(c.text, bx, y);
      this.capBoxes.push({ x: bx - 5, y: y - 8, w: tw + 10, h: 15 });
    }
    g.restore();
  }
  drawRails() {
    const g = this.g, o = this.o, x0 = this.X(o.xr[0]), x1 = this.X(o.xr[1]);
    for (const s of [o.sat, -o.sat]) {
      const y = this.Y(s);
      this.engrave(() => { g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); }, 1, 0.9);
      g.save(); g.setLineDash([2, 6]); g.strokeStyle = s > 0 ? 'rgba(80,140,255,0.25)' : 'rgba(255,90,20,0.25)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); g.restore();
    }
    if (o.payScale && !o.compact) this.drawPayScale();
  }
  drawPayScale() {
    // right-edge payout dial: route end height reads as the split
    const g = this.g, o = this.o, x = this.X(o.xr[1]) + 22, yT = this.Y(o.sat), yB = this.Y(-o.sat), y0 = this.Y(0);
    const grd = g.createLinearGradient(0, yT, 0, yB); grd.addColorStop(0, 'rgba(61,123,255,0.9)'); grd.addColorStop(0.5, 'rgba(200,206,212,0.6)'); grd.addColorStop(1, 'rgba(255,77,0,0.95)');
    g.fillStyle = grd; g.fillRect(x, yT, 4, yB - yT);
    g.font = '10.5px "Fragment Mono", monospace'; g.textAlign = 'left'; g.textBaseline = 'middle';
    const lab = (y, a, b, col) => { g.fillStyle = col; g.fillText(a, x + 12, y - 7); g.fillStyle = 'rgba(160,170,180,0.6)'; g.fillText(b, x + 12, y + 7); };
    if (this.w >= 640) { lab(yT, 'TREND 200', 'DECAY 0', 'rgba(120,165,255,0.95)'); lab(y0, '100 : 100', 'even', 'rgba(220,226,232,0.85)'); lab(yB, 'DECAY 200', 'TREND 0', 'rgba(255,120,60,0.95)'); }
    for (let p = -5; p <= 5; p++) { const y = this.Y(p / 100); g.fillStyle = 'rgba(220,226,232,0.5)'; g.fillRect(x - 4, y, 3, 1); }
  }
  drawBar() {
    const g = this.g, o = this.o, x0 = this.X(o.xr[0]) - 10, x1 = this.X(o.xr[1]) + 10, y = this.Y(0), th = o.compact ? 3.5 : 10;
    const grd = g.createLinearGradient(0, y - th, 0, y + th);
    grd.addColorStop(0, '#5f666d'); grd.addColorStop(0.35, '#e8edf1'); grd.addColorStop(0.55, '#aeb6be'); grd.addColorStop(1, '#3d4349');
    g.save(); g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 8; g.shadowOffsetY = 3;
    g.fillStyle = grd; g.beginPath(); g.roundRect(x0, y - th / 2, x1 - x0, th, th / 2); g.fill(); g.restore();
    // specular glint following the light band
    const lx = this.pointer ? this.pointer.x : this.w * (0.5 + 0.32 * Math.sin(this.t / 9000));
    const sp = g.createRadialGradient(lx, y - th * 0.15, 0, lx, y, 140); sp.addColorStop(0, 'rgba(255,255,255,0.55)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
    g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = sp; g.fillRect(x0, y - th / 2, x1 - x0, th); g.restore();
    // where each week ended: a notch cut into the bar at S7/S0, coloured by the side it paid
    if (!o.compact && o.notches !== false) for (const r of this.routes) { const e = r.pts[r.pts.length - 1]; if (r.pts.length < 8) continue; const nx = this.X(e.x);
      g.fillStyle = 'rgba(10,12,14,0.85)'; g.fillRect(nx - 0.8, y - th / 2, 1.6, th);
      g.fillStyle = e.y < 0 ? 'rgba(255,106,36,0.9)' : 'rgba(91,143,255,0.9)'; g.fillRect(nx - 0.8, e.y < 0 ? y + th / 2 : y - th / 2 - 3, 1.6, 3); }
  }
  pathOf(r) { const g = this.g; return () => { g.beginPath(); r.pts.forEach((p, i) => { const x = this.X(p.x), y = this.Y(p.y); i ? g.lineTo(x, y) : g.moveTo(x, y); }); }; }
  drawGhost(r) {
    const g = this.g, pts = r.pts, cmp = this.o.compact;
    this.engrave(this.pathOf(r), cmp ? 1 : 1.4, this.o.ghostAlpha);
    g.save(); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round'; g.lineWidth = cmp ? 0.9 : 1.3;
    for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], c = this.segColor(a, b);
      g.strokeStyle = c === 'heat' ? `rgba(255,96,30,${0.26 * this.o.ghostAlpha})` : c === 'cool' ? `rgba(80,130,255,${0.3 * this.o.ghostAlpha})` : `rgba(200,208,216,${0.14 * this.o.ghostAlpha})`;
      g.beginPath(); g.moveTo(this.X(a.x), this.Y(a.y)); g.lineTo(this.X(b.x), this.Y(b.y)); g.stroke(); }
    g.restore();
  }
  segColor(a, b) { return b.y < a.y - 1e-9 ? 'heat' : b.y > a.y + 1e-9 ? 'cool' : 'ink'; }
  drawHot(r, alpha = 1, main = false) {
    const g = this.g, cmp = this.o.compact;
    let pts = r.pts;
    if ((main || r === this.focus2) && this.o.reveal && !RM) { const f = clamp((this.t - this.rv0 - 300) / (this.o.revealMs || 2600), 0, 1); if (f < 1) { const n = (pts.length - 1) * (1 - Math.pow(1 - f, 2)); const i = Math.floor(n), fr = n - i; pts = pts.slice(0, i + 1); if (i + 1 < r.pts.length) { const a = r.pts[i], b = r.pts[i + 1]; pts.push({ x: lerp(a.x, b.x, fr), y: lerp(a.y, b.y, fr) }); } if (pts.length < 2) return; this.revealing = true; } else this.revealing = false; }
    const C = { heat: ['255,77,0', '255,150,90', '255,226,205'], cool: ['61,123,255', '120,165,255', '215,228,255'], ink: ['200,206,212', '220,226,232', '245,247,250'] };
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], c = C[this.segColor(a, b)];
        g.save(); g.lineCap = 'round'; g.globalAlpha = alpha;
        if (pass === 0) { g.shadowColor = `rgba(${c[0]},1)`; g.shadowBlur = cmp ? 8 : 30; g.strokeStyle = `rgba(${c[0]},0.6)`; g.lineWidth = cmp ? 3 : 9; }
        if (pass === 1) { g.strokeStyle = `rgba(${c[1]},0.95)`; g.lineWidth = cmp ? 1.8 : 3.6; }
        if (pass === 2) { g.strokeStyle = `rgba(${c[2]},0.95)`; g.lineWidth = cmp ? 0.7 : 1.4; }
        g.beginPath(); g.moveTo(this.X(a.x), this.Y(a.y)); g.lineTo(this.X(b.x), this.Y(b.y)); g.stroke(); g.restore();
      }
    }
    // stamps (rivets) at each S_k
    pts.forEach((p, i) => { if (i === 0) return; this.rivet(this.X(p.x), this.Y(p.y), i === pts.length - 1 ? (cmp ? 3.5 : 5) : (cmp ? 2 : 3), i === pts.length - 1); });
    if (main && !RM && !this.revealing) this.drawPulse(r);
    // gap caliper at S7 between bar and route end
    const e = pts[pts.length - 1]; if (pts.length > 2 && !cmp && !this.revealing) this.caliper(e);
  }
  rivet(x, y, rad, strong) {
    const g = this.g; const gr = g.createRadialGradient(x - rad * 0.35, y - rad * 0.35, 0, x, y, rad);
    gr.addColorStop(0, '#f7f9fb'); gr.addColorStop(0.6, '#9aa3ac'); gr.addColorStop(1, '#2b3036');
    g.save(); g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 4; g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill(); g.restore();
  }
  caliper(e) {
    const g = this.g, x = this.X(e.x), yb = this.Y(0), ye = this.Y(e.y), col = e.y < 0 ? '255,120,60' : '120,165,255';
    if (Math.abs(ye - yb) < 3) return;
    g.save(); g.strokeStyle = `rgba(${col},0.9)`; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(x + 12, yb); g.lineTo(x + 20, yb); g.moveTo(x + 16, yb); g.lineTo(x + 16, ye); g.moveTo(x + 12, ye); g.lineTo(x + 20, ye); g.stroke();
    // S7 pin on the bar
    this.drawPin(x, yb, 6.5, false); g.restore();
  }
  drawHaze(r) {
    const g = this.g, pts = r.pts; if (pts.length < 3) return;
    g.save(); g.beginPath(); pts.forEach((p, i) => { const x = this.X(p.x), y = this.Y(p.y); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    const e = pts[pts.length - 1]; g.lineTo(this.X(e.x), this.Y(0)); g.closePath();
    const below = e.y < 0, cy = this.Y(e.y * 0.5);
    const flick = 0.85 + 0.15 * Math.sin(this.t / 700) * Math.sin(this.t / 1900);
    const gr = g.createLinearGradient(0, this.Y(0), 0, this.Y(e.y));
    gr.addColorStop(0, below ? `rgba(255,77,0,${0.05 * flick})` : `rgba(61,123,255,${0.05 * flick})`); gr.addColorStop(1, below ? `rgba(255,77,0,${0.32 * flick})` : `rgba(61,123,255,${0.3 * flick})`);
    g.fillStyle = gr; g.fill('evenodd'); g.restore();
  }
  drawPulse(r) {
    const g = this.g, pts = r.pts; if (pts.length < 2) return;
    // continuous energy pulse running S0 -> S7 along the route
    const segL = []; let tot = 0;
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(this.X(pts[i].x) - this.X(pts[i - 1].x), this.Y(pts[i].y) - this.Y(pts[i - 1].y)); segL.push(l); tot += l; }
    const period = 4200 + tot * 2.2, ph = (this.t % period) / period, at = ph * tot;
    let acc = 0, i = 0; while (i < segL.length - 1 && acc + segL[i] < at) { acc += segL[i]; i++; }
    const f = segL[i] ? (at - acc) / segL[i] : 0, a = pts[i], b = pts[i + 1] || a;
    const x = lerp(this.X(a.x), this.X(b.x), f), y = lerp(this.Y(a.y), this.Y(b.y), f), c = this.segColor(a, b) === 'cool' ? '150,190,255' : '255,190,140';
    const gr = g.createRadialGradient(x, y, 0, x, y, 26); gr.addColorStop(0, `rgba(${c},0.95)`); gr.addColorStop(1, `rgba(${c},0)`);
    g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.beginPath(); g.arc(x, y, 26, 0, Math.PI * 2); g.fill(); g.restore();
  }
  drawPin(x, y, R, origin) {
    const g = this.g;
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.75)'; g.shadowBlur = R * 1.4; g.shadowOffsetY = R * 0.4;
    const collar = g.createRadialGradient(x - R * 0.4, y - R * 0.5, R * 0.2, x, y, R * 1.45);
    collar.addColorStop(0, '#80888f'); collar.addColorStop(1, '#23272b');
    g.fillStyle = collar; g.beginPath(); g.arc(x, y, R * 1.45, 0, Math.PI * 2); g.fill();
    g.shadowColor = 'transparent';
    const top = g.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.05, x, y, R);
    top.addColorStop(0, '#ffffff'); top.addColorStop(0.45, '#c3cad1'); top.addColorStop(1, '#5d646b');
    g.fillStyle = top; g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fill();
    // lathe rings
    g.strokeStyle = 'rgba(40,44,48,0.35)'; g.lineWidth = 0.6;
    for (let k = 1; k < 4; k++) { g.beginPath(); g.arc(x, y, R * k / 4, 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = '#14171a'; g.beginPath(); g.arc(x, y, R * 0.28, 0, Math.PI * 2); g.fill();
    if (origin && !this.o.compact) {
      // day gauge: arc fills with the real time of day until the next 00:00 UTC stamp
      const fr = T.dayFrac(), r0 = R * 2.25;
      g.strokeStyle = 'rgba(220,226,232,0.12)'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, r0, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(235,240,245,0.85)'; g.lineWidth = 3; g.lineCap = 'butt';
      g.beginPath(); g.arc(x, y, r0, -Math.PI / 2, -Math.PI / 2 + fr * Math.PI * 2); g.stroke();
      for (let hh = 0; hh < 24; hh++) { const a = -Math.PI / 2 + hh / 24 * Math.PI * 2, r1 = r0 + 5, r2 = r0 + (hh % 6 === 0 ? 11 : 8); g.strokeStyle = 'rgba(200,208,216,0.5)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1); g.lineTo(x + Math.cos(a) * r2, y + Math.sin(a) * r2); g.stroke(); }
    }
    g.restore();
  }
  drawCross() {
    const g = this.g, o = this.o, p = this.pointer, x0 = this.X(o.xr[0]), x1 = this.X(o.xr[1]), yT = this.Y(o.yr[1]), yB = this.Y(o.yr[0]);
    if (p.x < x0 || p.x > x1 || p.y < yT || p.y > yB) return;
    const gy = this.invY(p.y), px = o.xr[0] + (p.x - this.pl) / (this.w - this.pl - this.pr) * (o.xr[1] - o.xr[0]), pay = DC.payout(-gy);
    g.save(); g.strokeStyle = 'rgba(235,240,245,0.22)'; g.lineWidth = 1; g.setLineDash([1, 4]);
    g.beginPath(); g.moveTo(x0, p.y); g.lineTo(x1, p.y); g.moveTo(p.x, yT); g.lineTo(p.x, yB); g.stroke(); g.setLineDash([]);
    const tx = `price ${F.pct(px - 1, 1)} · gap ${F.pp(gy, 2)} → DECAY ${pay.decay.toFixed(0)} / TREND ${pay.trend.toFixed(0)}`;
    g.font = '11px "Fragment Mono", monospace'; const tw = g.measureText(tx).width + 16; const bx = clamp(p.x + 14, x0, x1 - tw), by = p.y + 14 > yB - 24 ? p.y - 34 : p.y + 14;
    g.fillStyle = 'rgba(12,14,16,0.82)'; g.strokeStyle = 'rgba(200,208,216,0.25)'; g.beginPath(); g.roundRect(bx, by, tw, 22, 3); g.fill(); g.stroke();
    g.fillStyle = gy < 0 ? '#ffb38a' : gy > 0 ? '#b7ceff' : '#e9edf0'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText(tx, bx + 8, by + 11); g.restore();
  }
  // every running week's current point: before S2 each one rides the bar
  drawLives() {
    const g = this.g, br = 0.55 + 0.45 * Math.sin(this.t / 640);
    for (const p of this.lives) { const x = this.X(p.x), y = this.Y(p.y), gr = g.createRadialGradient(x, y, 0, x, y, 11);
      gr.addColorStop(0, `rgba(240,246,255,${0.75 * br})`); gr.addColorStop(1, 'rgba(240,246,255,0)');
      g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.fill(); g.restore(); this.rivet(x, y, 2.6, true); }
  }
  // every point the live mark covers on the plate: the path's segments, or the single point
  livePts() { const l = this.live; if (!l) return []; if (Array.isArray(l.pts)) return l.pts.length > 1 ? this.trace(l) : l.pts.map(q => [this.X(q.x), this.Y(q.y)]); return [[this.X(l.x), this.Y(l.y)]]; }
  drawLive() {
    if (Array.isArray(this.live.pts)) return this.drawLivePath(this.live);
    // the running week's current point (from the latest 0x0807 read); before S2 it rides the bar exactly
    const g = this.g, p = this.live, x = this.X(p.x), y = this.Y(p.y), br = 0.6 + 0.4 * Math.sin(this.t / 520);
    const gr = g.createRadialGradient(x, y, 0, x, y, 18); gr.addColorStop(0, `rgba(240,246,255,${0.9 * br})`); gr.addColorStop(1, 'rgba(240,246,255,0)');
    g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.beginPath(); g.arc(x, y, 18, 0, Math.PI * 2); g.fill(); g.restore();
    g.save(); g.strokeStyle = 'rgba(240,246,255,0.85)'; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath(); g.moveTo(this.X(1), this.Y(0)); g.lineTo(x, y); g.stroke(); g.restore();
    this.rivet(x, y, 3.4, true);
  }
  // this week as a path: the stamps the chain holds as a solid line, the live price since the last stamp as a dashed tail
  drawLivePath(lp) {
    const g = this.g, cmp = this.o.compact, pts = lp.pts, n = clamp(lp.settledCount, 1, pts.length), tip = pts[pts.length - 1], br = 0.6 + 0.4 * Math.sin(this.t / 520);
    if (n > 1) {
      g.save(); g.strokeStyle = 'rgba(240,246,255,0.92)'; g.lineWidth = cmp ? 1.4 : 2; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); for (let i = 0; i < n; i++) { const x = this.X(pts[i].x), y = this.Y(pts[i].y); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); g.restore();
      for (let i = 1; i < n; i++) this.rivet(this.X(pts[i].x), this.Y(pts[i].y), cmp ? 1.8 : 2.6, false);
    }
    if (lp.preview) {
      const a = pts[n - 1], col = tip.y < -1e-6 ? 'rgba(255,150,100,0.88)' : tip.y > 1e-6 ? 'rgba(143,179,255,0.88)' : 'rgba(240,246,255,0.82)';
      g.save(); g.setLineDash([4, 4]); g.strokeStyle = col; g.lineWidth = cmp ? 1.2 : 1.8; g.lineCap = 'round';
      g.beginPath(); g.moveTo(this.X(a.x), this.Y(a.y)); g.lineTo(this.X(tip.x), this.Y(tip.y)); g.stroke(); g.restore();
    }
    const x = this.X(tip.x), y = this.Y(tip.y), gr = g.createRadialGradient(x, y, 0, x, y, 18);
    gr.addColorStop(0, `rgba(240,246,255,${0.9 * br})`); gr.addColorStop(1, 'rgba(240,246,255,0)');
    g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.beginPath(); g.arc(x, y, 18, 0, Math.PI * 2); g.fill(); g.restore();
    this.rivet(x, y, 3.4, true);
  }
}
Plate.all = new Set();
let lastT = performance.now();
function frame(now) { const dt = Math.min(64, now - lastT); lastT = now; for (const p of Plate.all) if (p.visible !== false && p.host.isConnected && p.host.offsetParent !== null) p.draw(RM ? 0 : dt); for (const f of Ticker.fns) f(dt); requestAnimationFrame(frame); }
const Ticker = { fns: new Set(), add(f) { this.fns.add(f); return () => this.fns.delete(f); } };
requestAnimationFrame(frame);

/* ---------- Specimen tags (DOM, hung from a plate point by a cord) ---------- */
class Tag {
  constructor(layer, html, o = {}) {
    this.layer = layer; this.o = Object.assign({ dx: 30, dy: -60, tone: 'ink', tilt: 0 }, o);
    this.node = el('div', 'tag tone-' + this.o.tone, `<i class="tag-hole"></i><div class="tag-body">${html}</div>`);
    this.cord = document.createElementNS('http://www.w3.org/2000/svg', 'path'); this.cord.setAttribute('class', 'tag-cord');
    layer.svg.appendChild(this.cord); layer.appendChild(this.node); (layer.tags = layer.tags || []).push(this);
  }
  set(html) { $('.tag-body', this.node).innerHTML = html; }
  /* avoid: points in layer coords the tag body must not cover. With it the tag picks the clearest of eight
     positions around the anchor (configured offset and its mirrors), away from sibling tags, inside o.inset. */
  place(ax, ay, avoid) {
    const n = this.node; if (n.hidden) return;
    const w = n.offsetWidth, h = n.offsetHeight, LW = this.layer.clientWidth, LH = this.layer.clientHeight, I = this.o.inset || [6, 6, 6, 6];
    let x = ax + this.o.dx, y = ay + this.o.dy - h / 2;
    if (avoid) {
      const ox = this.o.dx + w / 2, oy = this.o.dy, C = [[ox, oy], [-ox, oy], [ox, -oy], [-ox, -oy], [ox * 0.55, oy * 1.8], [-ox * 0.55, oy * 1.8], [ox * 0.55, -oy * 1.8], [-ox * 0.55, -oy * 1.8]];
      // last resort on a crowded plate: the same rows pushed to either edge of the layer
      for (const sy of [oy, -oy]) C.push([LW - I[1] - w / 2 - ax, sy], [I[3] + w / 2 - ax, sy]);
      let best = null;
      C.forEach(([cx, cy], i) => {
        let qx = ax + cx - w / 2, qy = ay + cy - h / 2; const px0 = qx, py0 = qy;
        qx = clamp(qx, I[3], LW - w - I[1]); qy = clamp(qy, I[0], LH - h - I[2]);
        let sc = i * 3 + (Math.abs(qx - px0) + Math.abs(qy - py0)) * 0.5;
        if (ax > qx - 12 && ax < qx + w + 12 && ay > qy - 12 && ay < qy + h + 12) sc += 500;
        for (const [px, py] of avoid) if (px > qx - 8 && px < qx + w + 8 && py > qy - 8 && py < qy + h + 8) sc += 40;
        for (const t of this.layer.tags) if (t !== this && !t.node.hidden && t.box) { const b = t.box; sc += Math.max(0, Math.min(qx + w, b.x + b.w) - Math.max(qx, b.x)) * Math.max(0, Math.min(qy + h, b.y + b.h) - Math.max(qy, b.y)) * 2; }
        if (i === this.ci) sc -= 30;
        if (!best || sc < best.sc) best = { sc, x: qx, y: qy, i };
      });
      x = best.x; y = best.y; this.ci = best.i;
    }
    x = clamp(x, I[3], LW - w - I[1]); y = clamp(y, I[0], LH - h - I[2]); this.box = { x, y, w, h };
    // glide toward the target instead of jumping between positions (time constant ~110 ms); snap when it first appears
    const now = performance.now(), dt = this.lt ? now - this.lt : 1e9; this.lt = now;
    if (this.px == null || RM || dt > 400) { this.px = x; this.py = y; this.qx = ax; this.qy = ay; }
    else { const k = 1 - Math.exp(-dt / 110); this.px += (x - this.px) * k; this.py += (y - this.py) * k; this.qx += (ax - this.qx) * k; this.qy += (ay - this.qy) * k; }
    n.style.transform = `translate(${this.px.toFixed(1)}px,${this.py.toFixed(1)}px) rotate(${this.o.tilt}deg)`;
    const hx = this.px + 14, hy = this.py + 14, qx = this.qx, qy = this.qy;
    const mx = (qx + hx) / 2, my = Math.max(qy, hy) + 18;
    this.cord.setAttribute('d', `M${qx.toFixed(1)},${qy.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${hx.toFixed(1)},${hy.toFixed(1)}`);
  }
  hide(b) { this.node.hidden = b; this.cord.style.display = b ? 'none' : ''; }
  remove() { this.node.remove(); this.cord.remove(); const a = this.layer.tags; if (a) a.splice(a.indexOf(this), 1); }
}
function tagLayer(host) {
  const L = el('div', 'tag-layer'); const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'tag-svg');
  L.appendChild(svg); L.svg = svg; host.appendChild(L); return L;
}

/* ---------- mark (SVG) ---------- */
const MARK = `<svg class="mark" viewBox="0 0 120 64" aria-hidden="true"><path d="M14 32 C30 2, 90 2, 106 32 L97 32 C84 13, 36 13, 23 32 Z" fill="var(--cool)"/><polygon class="w1" points="16,32 30,58 44,32" fill="var(--heat)"/><polygon class="w2" points="46,32 56,50 66,32" fill="var(--heat)" opacity=".8"/><polygon class="w3" points="68,32 74,42 80,32" fill="var(--heat)" opacity=".58"/><rect x="12" y="28.5" width="96" height="7" rx="3.5" fill="var(--ink)"/><circle cx="14" cy="32" r="9.5" fill="var(--ink)"/><circle cx="14" cy="32" r="3.6" fill="var(--plate-0)"/><circle cx="106" cy="32" r="9.5" fill="var(--ink)"/><circle cx="106" cy="32" r="3.6" fill="var(--plate-0)"/></svg>`;

/* ---------- the project's own places outside this site: source first, then the account ----------
   Written as their addresses in the colophon's mono, like every other address on the site. New tab, no referrer, no parameters. */
const EXT = [['https://github.com/pathdecay/decay', 'github.com/pathdecay/decay'], ['https://x.com/pathdecay', 'x.com/pathdecay']];
const extLinks = () => `<span class="ext mono">${EXT.map(([href, text]) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`).join(' · ')}</span>`;
// an onboarding link off the site (bridge, swap, pair page): new tab, no referrer
const obLink = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text} ↗</a>`;

/* ---------- router + menu ---------- */
const PAGES = {};   // id -> {title, mount(root, arg), unmount?}
const NAV = [['route', 'Route'], ['epochs', 'Epochs'], ['record', 'Record'], ['token', '$DECAY'], ['docs', 'Docs']];
function buildMenu() {
  const m = el('header', 'menu');
  const left = NAV.slice(0, 3).map(([id, t]) => `<a href="#${id}" data-nav="${id}">${t}</a>`).join('');
  const right = NAV.slice(3).map(([id, t]) => `<a href="#${id}" data-nav="${id}">${t}</a>`).join('');
  m.innerHTML = `<div class="menu-rail"><nav class="menu-l">${left}</nav><a class="menu-mark" href="#route" aria-label="decay home">${MARK}<span class="wordmark">decay</span></a><nav class="menu-r">${right}</nav>
  <div class="menu-act"><button class="btn-cal" id="btn-cal" title="Calibrate the plate (tour)">?</button><button class="btn-connect" id="btn-connect">Connect</button></div>
  <button class="menu-burger" id="btn-burger" aria-label="Menu"><i></i><i></i></button></div>
  <div class="menu-drawer" id="menu-drawer" hidden>${NAV.map(([id, t]) => `<a href="#${id}" data-nav="${id}">${t}</a>`).join('')}<button class="btn-connect" data-connect>Connect</button>${extLinks()}</div>`;
  document.body.prepend(m);
  $('#btn-burger').onclick = () => { const d = $('#menu-drawer'); d.hidden = !d.hidden; };
  $$('[data-nav]', m).forEach(a => a.addEventListener('click', () => { $('#menu-drawer').hidden = true; }));
  $('#btn-connect').onclick = () => Wallet.open(); $('[data-connect]').onclick = () => Wallet.open();
  $('#btn-cal').onclick = () => Tour.start();
}
let current = null;
function route() {
  const h = (location.hash || '#route').slice(1);
  let id = h, arg = null;
  if (h.startsWith('epoch-')) { id = 'epoch'; arg = h.slice(6); }
  else if (h.startsWith('record/')) { id = 'record'; arg = h.slice(7); }
  if (!PAGES[id]) { id = 'route'; arg = null; }
  if (arg != null) try { arg = decodeURIComponent(arg); } catch (e) {}
  // the page already on screen takes a new week in place: Record opens, switches or closes its inspection, an epoch pins a week
  if (current && current === PAGES[id] && current.applyHash && current.applyHash(arg) !== false) return;
  const root = $('#app');
  if (current && current.unmount) current.unmount();
  Adapter.clearView();
  Wallet.context = null;
  for (const p of Array.from(Plate.all)) if (!p.host.isConnected || root.contains(p.host)) p.destroy();
  root.innerHTML = ''; root.className = 'page page-' + id;
  current = PAGES[id]; current.mount(root, arg);
  $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === (id === 'epoch' ? 'epochs' : id)));
  document.title = 'decay' + (current.title ? ' · ' + current.title : '');
  window.scrollTo(0, 0);
}

/* ---------- tour: "Calibration" ---------- */
const Tour = {
  steps: [], i: 0,
  start() {
    const page = current && current.tour ? current.tour() : [];
    this.steps = page.filter(s => !s.sel || $(s.sel)); if (!this.steps.length) return;
    this.i = 0; this.ui = el('div', 'tour'); this.ui.innerHTML = `<div class="tour-spot"></div><div class="tour-card"><div class="tour-k"></div><h4></h4><p></p><div class="tour-bar"></div><div class="tour-nav"><button data-a="prev">Back</button><button data-a="next" class="pri">Next</button><span class="esc">Esc to leave</span></div></div>`;
    document.body.appendChild(this.ui);
    $('[data-a=prev]', this.ui).onclick = () => this.go(this.i - 1); $('[data-a=next]', this.ui).onclick = () => this.go(this.i + 1);
    this.key = e => { if (e.key === 'Escape') this.end(); if (e.key === 'ArrowRight') this.go(this.i + 1); if (e.key === 'ArrowLeft') this.go(this.i - 1); };
    document.addEventListener('keydown', this.key); this.go(0);
  },
  go(i) {
    if (i >= this.steps.length) return this.end(); this.i = clamp(i, 0, this.steps.length - 1); const s = this.steps[this.i];
    const t = s.sel ? $(s.sel) : null; if (t && s.scroll !== false) t.scrollIntoView({ block: 'center', behavior: 'instant' });
    requestAnimationFrame(() => {
      if (!this.ui) return;
      const spot = $('.tour-spot', this.ui), card = $('.tour-card', this.ui);
      if (t) { const r = t.getBoundingClientRect(); const pad = s.pad || 10; Object.assign(spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px', opacity: 1 });
        const below = r.bottom + 220 < innerHeight; card.style.left = clamp(r.left, 16, innerWidth - 376) + 'px'; card.style.top = (below ? r.bottom + 22 : Math.max(16, r.top - 22 - card.offsetHeight)) + 'px'; }
      else { spot.style.opacity = 0; card.style.left = (innerWidth - 360) / 2 + 'px'; card.style.top = innerHeight * 0.3 + 'px'; }
      $('.tour-k', card).textContent = 'CALIBRATION ' + (this.i + 1) + ' / ' + this.steps.length; $('h4', card).textContent = s.t; $('p', card).textContent = s.d;
      $('.tour-bar', card).innerHTML = this.steps.map((_, k) => `<i class="${k <= this.i ? 'on' : ''}"></i>`).join('');
      $('[data-a=next]', card).textContent = this.i === this.steps.length - 1 ? 'Done' : 'Next';
    });
  },
  end() { if (this.ui) this.ui.remove(); this.ui = null; document.removeEventListener('keydown', this.key); }
};

/* ---------- shared bits ---------- */
function splitBar(w, big) { return `<div class="split${big ? ' big' : ''}"><i class="s-d" style="flex:${w}"></i><i class="s-t" style="flex:${1 - w}"></i></div>`; }
function routesOf(names, opt = {}) { const out = []; for (const n of names) for (const w of MK[n].weeks) out.push({ id: n + '@' + w.t0, market: n, w, pts: w.run.pts }); return out; }
// every closed week the snapshot holds for a market, oldest first. The pages draw the last HISTORY_WEEKS (m.weeks);
// a link can still name an older one. Weeks inside the window are the same objects as m.weeks.
function allWeeks(m) {
  const src = (DATA.markets[m.name] || {}).weeks || [], last = m.weeks[m.weeks.length - 1], c = m.allWk;
  if (c && c.src === src && c.last === last) return c.list;
  const own = new Map(m.weeks.map(w => [w.t0, w]));
  const list = src.length ? src.map(w => own.get(w.t0) || { t0: w.t0, S: w.S, run: DC.run(w.S) }) : m.weeks.slice();
  m.allWk = { src, last, list }; return list;
}
// a week of m from 2026-W06 (any case), its start date 2026-02-02, or W06 (the latest W06); null when there is none
function findWeek(m, token) {
  if (!m || typeof token !== 'string') return null;
  const s = token.trim(), list = allWeeks(m);
  let q = /^(\d{4})-w(\d{1,2})$/i.exec(s);
  if (q) { const key = q[1] + '-W' + q[2].padStart(2, '0'); return list.find(w => T.wkKey(w.t0) === key) || null; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return list.find(w => T.isoDate(w.t0) === s) || null;
  q = /^w(\d{1,2})$/i.exec(s);
  if (q) { const n = +q[1]; for (let i = list.length - 1; i >= 0; i--) if (T.isoWeek(list[i].t0) === n) return list[i]; }
  return null;
}
// a week inside the drawn window keeps its short name; an older one carries its year
const wkName = (m, t0) => m && m.weeks.some(w => w.t0 === t0) ? T.wk(t0) : T.wkKey(t0);
function weekTag(r) { const w = r.w, m = MK[r.market], pay = DC.payout(w.run.D); return `<div class="t-code">${m.label} · ${wkName(m, w.t0)} · ${T.range(w.t0)}</div><div class="t-big ${F.side(w.run.D)}">D ${F.pp(w.run.D)}</div><div class="t-sub">price ${F.pct(w.run.move)} · DECAY ${pay.decay.toFixed(2)} · TREND ${pay.trend.toFixed(2)}</div>`; }
// this week's path at leverage L: the stamps the chain holds (in order, stopping at the first gap), then the live price as
// an unsettled tail until S7. With no running epoch it starts from the week's S0 alone. Same DC.run as the contract.
function livePath(m, L = 3) {
  const ep = Adapter.running(m, L), stamped = [];
  if (ep && ep.phase === 'RUNNING' && Adapter.stamp(m, ep, 0) > 0) {
    for (let k = 0; k < 8; k++) { const px = Adapter.stamp(m, ep, k); if (!(px > 0)) break; stamped.push(px); }
  } else { const { S0 } = Adapter.currentWeek(m); if (S0 > 0) stamped.push(S0); }
  if (!stamped.length) return null;
  const settledCount = stamped.length, settledRun = DC.run(stamped, L);
  const hasNow = Number.isFinite(m.cur?.now) && m.cur.now > 0, preview = settledCount < 8 && hasNow;
  const series = preview ? stamped.concat(m.cur.now) : stamped, run = DC.run(series, L), tip = run.pts[run.pts.length - 1];
  return { ep, L, stamped, settledCount, nextK: settledCount < 8 ? settledCount : null, hasNow, now: hasNow ? m.cur.now : null,
    preview, gapLive: series.length >= 3, run, settledRun, pts: run.pts, tip };
}
function liveRun(m, L = 3) { return livePath(m, L)?.run || null; }

window.addEventListener('hashchange', route);
document.addEventListener('DOMContentLoaded', () => { buildMenu(); Adapter.start(); route(); });
