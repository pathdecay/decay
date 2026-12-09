/* $DECAY: SLOT-30 priority loading and the market bond */
// a $DECAY amount in dollars once the pair has a price; empty otherwise
const tkUsd = (tokens, note = '') => { const usd = Adapter.decayUsd(tokens); return usd ? `(${usd}${note})` : ''; };
const TK_RULES = {
  get THRESH() { return Adapter.tokenParam('slotThreshold'); },
  get BOND() { return Adapter.tokenParam('marketBond'); },
  SLOT: 0.3, LEVS: [2, 3, 5],
};
// 0x0807 index. The chain read covers eight markets; for the xyz dex the precompile index is 10000 + the Hyperliquid meta
// index (TSLA 1 -> 10001, NVDA 2 -> 10002, MSTR 17 -> 10017, ANT 138 -> 10138 all match). GOLD and SP500 meta indexes: 3 and 52.
const TK_XYZ_META = { 'xyz:GOLD': 3, 'xyz:SP500': 52 };
function tkIdx(m) { if (m.idx0807 != null) return m.idx0807; return TK_XYZ_META[m.name] != null ? 10000 + TK_XYZ_META[m.name] : null; }

/* matched-only escrow with SLOT-30 on the crowded side.
   o = {od, ot: others' USDC on DECAY / TREND, side, d: your deposit, ho: other holders' USDC already on your side} */
function tkLoad(o) {
  const vd = o.od + (o.side === 'decay' ? o.d : 0), vt = o.ot + (o.side === 'trend' ? o.d : 0);
  const M = Math.min(vd, vt), V = o.side === 'decay' ? vd : vt, Vo = o.side === 'decay' ? vt : vd;
  const heavy = vd > vt ? 'decay' : vt > vd ? 'trend' : null;
  const P = heavy ? TK_RULES.SLOT * M : 0;
  const res = hold => {
    if (V <= Vo) return { fill: o.d, back: 0, PF: 0, yp: 0, dr: o.d, R: V, crowded: false };
    const H = Math.min(o.ho, V - o.d) + (hold ? o.d : 0);
    const PF = Math.min(H, P), yp = hold && H > 0 ? PF * o.d / H : 0;
    const R = V - PF, S = M - PF, dr = o.d - yp;
    const fill = yp + (R > 0 ? S / R * dr : 0);
    return { fill, back: o.d - fill, PF, yp, dr, R, crowded: true };
  };
  return { vd, vt, M, V, Vo, heavy, P, without: res(false), holding: res(true) };
}

function tkNice(v) { const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-9)))), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }

/* ---------- the load frame: two deposit columns, a crosshead at the matched size ---------- */
class TkFrame {
  constructor(host) {
    this.host = host; this.cv = el('canvas', 'plate-cv tk-cv'); host.prepend(this.cv); this.g = this.cv.getContext('2d');
    this.s = null; this.a = null; this.t = 0; this.pointer = null; this.padT = 160; this.padB = 64; this.cx = null; this.cw = 120; this.drag = null;
    this.ro = new ResizeObserver(() => { if (this.host.isConnected) this.resize(); }); this.ro.observe(host); this.resize();
    host.addEventListener('pointermove', e => { const r = this.cv.getBoundingClientRect(); this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top }; this.onMove(e); });
    host.addEventListener('pointerleave', () => { this.pointer = null; });
    host.addEventListener('pointerdown', e => this.onDown(e));
    window.addEventListener('pointerup', this.up = () => { this.drag = null; });
  }
  resize() {
    const r = this.host.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(10, r.width); this.h = Math.max(10, r.height); this.dpr = dpr;
    this.cv.width = Math.round(this.w * dpr); this.cv.height = Math.round(this.h * dpr); this.cv.style.width = this.w + 'px'; this.cv.style.height = this.h + 'px';
    this.metal = Metal.get(this.w, this.h, dpr, 19);
    if (this.onResize) this.onResize();
  }
  set(s) { this.s = s; if (!this.a) this.a = Object.assign({}, s); }
  geo() {
    const a = this.a, yB = this.h - this.padB, yT = this.padT, K = (yB - yT) / Math.max(1, a.scale);
    const cx = this.cx || [this.w * 0.33, this.w * 0.67];
    return { yB, yT, K, cx, cw: this.cw };
  }
  colAt(x) { const { cx, cw } = this.geo(); for (let i = 0; i < 2; i++) if (Math.abs(x - cx[i]) < cw / 2 + 10) return i; return -1; }
  onDown(e) { if (!this.a || e.pointerType === 'touch') return; const r = this.cv.getBoundingClientRect(); const i = this.colAt(e.clientX - r.left); if (i < 0) return; this.drag = i; this.onMove(e); }
  onMove(e) {
    const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (this.drag == null) { this.host.style.cursor = this.a && e.pointerType !== 'touch' && this.colAt(x) >= 0 ? 'ns-resize' : ''; return; }
    const { yB, K } = this.geo(); const v = Math.max(0, (yB - y) / K);
    if (this.onDrag) this.onDrag(this.drag === 0 ? 'decay' : 'trend', v);
  }
  engrave(path, width = 1, alpha = 1) {
    const g = this.g; g.save(); g.lineWidth = width; g.lineCap = 'round';
    g.translate(0, 1); g.strokeStyle = `rgba(215,224,232,${0.18 * alpha})`; path(); g.stroke();
    g.translate(0, -1); g.strokeStyle = `rgba(2,3,5,${0.9 * alpha})`; path(); g.stroke(); g.restore();
  }
  text(s, x, y, o = {}) {
    const g = this.g; g.save(); g.font = o.font || '10.5px "Fragment Mono", monospace'; g.textAlign = o.align || 'left'; g.textBaseline = o.base || 'middle';
    if (o.engr !== false) { g.fillStyle = 'rgba(0,0,0,.75)'; g.fillText(s, x, y - 1); }
    g.fillStyle = o.color || 'rgba(170,180,190,.75)'; g.fillText(s, x, y); g.restore();
  }
  draw(dt) {
    if (!this.a || !this.s) return;
    const g = this.g, w = this.w, h = this.h, a = this.a, s = this.s, narrow = w < 640;
    this.t += dt; const e = RM ? 1 : 1 - Math.exp(-dt / 120);
    for (const k of ['vd', 'vt', 'M', 'P', 'PF', 'yp', 'dr', 'R', 'scale', 'bandOn']) a[k] += (s[k] - a[k]) * e;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.drawImage(this.metal, 0, 0, w, h);
    const lx = this.pointer ? this.pointer.x : w * (0.5 + 0.3 * Math.sin(this.t / 8000));
    const sh = g.createLinearGradient(lx - 280, 0, lx + 280, 0); sh.addColorStop(0, 'rgba(230,236,242,0)'); sh.addColorStop(0.5, `rgba(230,236,242,${this.pointer ? 0.08 : 0.05})`); sh.addColorStop(1, 'rgba(230,236,242,0)');
    g.globalCompositeOperation = 'screen'; g.fillStyle = sh; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';

    const { yB, yT, K, cx, cw } = this.geo();
    const sides = ['decay', 'trend'], V = [a.vd, a.vt], you = s.side === 'decay' ? 0 : 1;
    const heavyI = s.heavy === 'decay' ? 0 : s.heavy === 'trend' ? 1 : -1, yP = yB - a.P * K;
    // scale ticks on the outer flanks (labels give way to the SLOT-30 dimension label)
    const step = tkNice(a.scale / (narrow ? 4 : 6));
    for (let v = 0; v <= a.scale + 1e-6; v += step / 2) {
      const y = yB - v * K, major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      for (const i of [0, 1]) {
        const xo = i === 0 ? cx[0] - cw / 2 - 30 : cx[1] + cw / 2 + 30, d = i === 0 ? -1 : 1, L = major ? 10 : 5;
        this.engrave(() => { g.beginPath(); g.moveTo(xo, y); g.lineTo(xo + d * L, y); }, 1, major ? 1 : 0.6);
        const busy = i === heavyI && a.P > 0.5 && y > Math.min(yP, yB - 36) - 14 && y < Math.min(yP, yB - 36) + 28;
        if (major && !narrow && !busy && v > 0) this.text(F.int(Math.round(v)), xo + d * 16, y, { align: i === 0 ? 'right' : 'left', color: 'rgba(160,170,180,.6)' });
      }
    }
    // base plate
    const bx0 = cx[0] - cw / 2 - (narrow ? 24 : 70), bx1 = cx[1] + cw / 2 + (narrow ? 24 : 70);
    const bg = g.createLinearGradient(0, yB, 0, yB + 16); bg.addColorStop(0, '#596169'); bg.addColorStop(0.3, '#2c3238'); bg.addColorStop(1, '#14171a');
    g.save(); g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 12; g.shadowOffsetY = 4; g.fillStyle = bg; g.beginPath(); g.roundRect(bx0, yB + 2, bx1 - bx0, 14, 3); g.fill(); g.restore();
    for (const x of [bx0 + 12, bx1 - 12]) this.rivet(x, yB + 9, 3.2);

    // tie rods: the register plate is bolted to the frame
    if (this.idBottom != null) for (const c of cx) {
      const y0 = this.idBottom - 4, y1 = yT - 16; if (y1 - y0 < 8) break;
      const rg = g.createLinearGradient(c - 4, 0, c + 4, 0); rg.addColorStop(0, '#3b4248'); rg.addColorStop(0.45, '#d9dfe4'); rg.addColorStop(1, '#2a2f34');
      g.save(); g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 6; g.fillStyle = rg; g.fillRect(c - 3.5, y0, 7, y1 - y0); g.restore();
      for (const y of [y0 + 5, y1 - 4]) { g.save(); g.fillStyle = '#2b3036'; g.strokeStyle = 'rgba(220,228,236,.25)'; g.beginPath(); for (let q = 0; q < 6; q++) { const an = Math.PI / 6 + q * Math.PI / 3; g.lineTo(c + Math.cos(an) * 9, y + Math.sin(an) * 5); } g.closePath(); g.fill(); g.stroke(); g.restore(); }
    }
    this.youAt = null;
    for (let i = 0; i < 2; i++) this.column(i, cx[i], V[i], sides[i], { yB, yT, K, cw, heavy: i === heavyI, you: i === you });

    // crosshead at the matched size
    const yM = yB - a.M * K, th = narrow ? 10 : 14, x0 = cx[0] - cw / 2 - 24, x1 = cx[1] + cw / 2 + 24;
    const grd = g.createLinearGradient(0, yM - th, 0, yM + th); grd.addColorStop(0, '#5f666d'); grd.addColorStop(0.35, '#e8edf1'); grd.addColorStop(0.55, '#aeb6be'); grd.addColorStop(1, '#3d4349');
    g.save(); g.shadowColor = 'rgba(0,0,0,.65)'; g.shadowBlur = 10; g.shadowOffsetY = 4; g.fillStyle = grd; g.beginPath(); g.roundRect(x0, yM - th / 2, x1 - x0, th, th / 2); g.fill(); g.restore();
    const sp = g.createRadialGradient(lx, yM - th * 0.2, 0, lx, yM, 150); sp.addColorStop(0, 'rgba(255,255,255,.55)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
    g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = sp; g.fillRect(x0, yM - th / 2, x1 - x0, th); g.restore();
    for (const c of cx) this.rivet(c, yM, narrow ? 3.2 : 4.4);
    const mid = (cx[0] + cx[1]) / 2, above = yM - yT > 46;
    const ly = above ? yM - th / 2 - 18 : yM + th / 2 + 18;
    this.text(narrow ? 'M' : 'LOAD-MATCH  M = MIN(DECAY, TREND)', mid, ly - (above ? 14 : 0), { align: 'center', font: '600 10.5px "Barlow Condensed", sans-serif', color: 'rgba(170,180,190,.7)' });
    this.text(F.usd(s.M) + (narrow ? '' : ' per side'), mid, ly + (above ? 2 : 16), { align: 'center', font: (narrow ? 12 : 13) + 'px "Fragment Mono", monospace', color: 'rgba(236,240,244,.95)' });
    // pool in play, engraved at the foot between the columns
    if (!narrow && yB - yM > 64) { const py = yM + th / 2 + 18; this.text('POOL IN PLAY', mid, py, { align: 'center', font: '600 10.5px "Barlow Condensed", sans-serif' }); this.text(F.usd(2 * s.M), mid, py + 16, { align: 'center', font: '15px "Fragment Mono", monospace', color: 'rgba(236,240,244,.9)' }); }
    // column captions under the base
    for (let i = 0; i < 2; i++) {
      const col = i === 0 ? 'rgba(255,138,76,.95)' : 'rgba(143,179,255,.95)';
      this.text(sides[i].toUpperCase(), cx[i], yB + 32, { align: 'center', font: `600 ${narrow ? 12 : 13}px "Barlow Condensed", sans-serif`, color: col, engr: false });
      this.text(F.usd(i === 0 ? s.vd : s.vt), cx[i], yB + 48, { align: 'center', font: `${narrow ? 11 : 12}px "Fragment Mono", monospace`, color: 'rgba(220,226,232,.85)', engr: false });
    }
    if (this.after) this.after(g, this);
  }
  column(i, cx, Vv, side, o) {
    const g = this.g, a = this.a, s = this.s, { yB, yT, K, cw } = o, x0 = cx - cw / 2, x1 = cx + cw / 2;
    const yv = yB - Vv * K, ym = yB - Math.min(Vv, a.M) * K, heat = side === 'decay';
    // the well
    const wg = g.createLinearGradient(x0, 0, x1, 0); wg.addColorStop(0, '#050607'); wg.addColorStop(0.5, '#0d1013'); wg.addColorStop(1, '#050607');
    g.save(); g.fillStyle = wg; g.beginPath(); g.roundRect(x0 - 5, yT - 16, cw + 10, yB - yT + 18, 9); g.fill();
    g.strokeStyle = 'rgba(220,228,236,.10)'; g.lineWidth = 1; g.stroke(); g.restore();
    for (let v = 0; v < 1; v += 0.1) { const y = yT + (yB - yT) * v; g.fillStyle = 'rgba(220,228,236,.05)'; g.fillRect(x0 + 3, y, 6, 1); }
    // light from the loaded column spills onto the plate
    const c0 = heat ? '255,77,0' : '61,123,255', mh = Math.min(Vv, a.M) * K;
    if (mh > 1) { const rg = g.createRadialGradient(cx, yB, 0, cx, yB, cw * 1.6 + mh * 0.5); rg.addColorStop(0, `rgba(${c0},.20)`); rg.addColorStop(1, `rgba(${c0},0)`); g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = rg; g.fillRect(cx - cw * 2.5 - mh, yT - 20, cw * 5 + mh * 2, yB - yT + 60); g.restore(); }
    // matched body
    const c = heat ? ['90,20,0', '214,62,0', '255,120,60', '255,178,140'] : ['14,34,96', '42,91,214', '91,143,255', '170,198,255'];
    const mg = g.createLinearGradient(x0, 0, x1, 0);
    mg.addColorStop(0, `rgb(${c[0]})`); mg.addColorStop(0.22, `rgb(${c[1]})`); mg.addColorStop(0.42, `rgb(${c[3]})`); mg.addColorStop(0.6, `rgb(${c[2]})`); mg.addColorStop(1, `rgb(${c[0]})`);
    if (yB - ym > 0.5) {
      g.save(); g.shadowColor = `rgba(${c[2]},.75)`; g.shadowBlur = 28; g.fillStyle = mg; g.fillRect(x0, ym, cw, yB - ym); g.restore();
      // slow standing glow at the meniscus (the line the crosshead rests on)
      g.save(); g.globalCompositeOperation = 'lighter'; const mm = g.createLinearGradient(0, ym, 0, ym + 26); mm.addColorStop(0, `rgba(${c[3]},.55)`); mm.addColorStop(1, `rgba(${c[3]},0)`); g.fillStyle = mm; g.fillRect(x0, ym, cw, 26); g.restore();
    }
    // excess: returned at 00:00 (stripes drift up and out)
    if (ym - yv > 0.5) {
      g.save(); g.beginPath(); g.rect(x0, yv, cw, ym - yv); g.clip();
      g.fillStyle = `rgba(${c[2]},.10)`; g.fillRect(x0, yv, cw, ym - yv);
      const off = RM ? 0 : (this.t * 0.018) % 12;
      g.strokeStyle = `rgba(${c[3]},.42)`; g.lineWidth = 1.4;
      for (let y = ym + cw + 12 - off; y > yv - 12; y -= 12) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y - cw); g.stroke(); }
      g.restore();
      g.save(); g.strokeStyle = `rgba(${c[3]},.55)`; g.setLineDash([3, 4]); g.lineWidth = 1; g.beginPath(); g.moveTo(x0, yv); g.lineTo(x1, yv); g.stroke(); g.restore();
    }
    // glass: a cold vertical highlight down the well
    const gl = g.createLinearGradient(x0, 0, x1, 0); gl.addColorStop(0.08, 'rgba(255,255,255,0)'); gl.addColorStop(0.16, 'rgba(255,255,255,.10)'); gl.addColorStop(0.22, 'rgba(255,255,255,0)'); gl.addColorStop(0.86, 'rgba(255,255,255,0)'); gl.addColorStop(0.9, 'rgba(255,255,255,.05)'); gl.addColorStop(0.95, 'rgba(255,255,255,0)');
    g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = gl; g.fillRect(x0, yT - 12, cw, yB - yT + 12); g.restore();
    // SLOT-30 on the crowded side: capacity bracket, and the band holders fill
    const outer = i === 0 ? -1 : 1, bxo = (i === 0 ? x0 : x1) + outer * 15;
    if (o.heavy && a.P > 0.5) {
      const yP = yB - a.P * K;
      g.save(); g.strokeStyle = 'rgba(236,240,244,.75)'; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(bxo - outer * 6, yB); g.lineTo(bxo, yB); g.lineTo(bxo, yP); g.lineTo(bxo - outer * 6, yP); g.stroke(); g.restore();
      const lab = this.w < 640 ? 'SLOT-30' : 'SLOT-30 · FIRST 30% OF M';
      if (this.w >= 640) {
        const ly = Math.min(yP + 2, yB - 34);
        this.text(lab, bxo + outer * 33, ly, { align: i === 0 ? 'right' : 'left', font: '600 11px "Barlow Condensed", sans-serif', color: 'rgba(236,240,244,.85)' });
        this.text(F.usd(s.P) + ' USDC', bxo + outer * 33, ly + 14, { align: i === 0 ? 'right' : 'left', color: 'rgba(200,208,216,.75)' });
      }
      if (o.you && a.PF > 0.5) {
        const yF = yB - a.PF * K;
        g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = `rgba(255,255,255,${0.10 + 0.04 * Math.sin(this.t / 900)})`; g.fillRect(x0, yF, cw, yB - yF); g.restore();
        g.save(); g.shadowColor = '#fff'; g.shadowBlur = 12; g.fillStyle = 'rgba(255,255,255,.95)'; g.fillRect(x0, yF - 1, cw, 2); g.restore();
      }
    }
    // your lanes, at the inner edge of your column
    if (o.you && s.d > 0) {
      const inner = i === 0 ? x1 : x0, dir = i === 0 ? -1 : 1;
      const lane = (yTop, yBot, wFrac, cut) => {
        const lw = Math.max(3, cw * clamp(wFrac, 0, 1)), lx0 = dir < 0 ? inner - lw : inner;
        if (yBot - yTop < 0.5) return;
        const ys = clamp(cut, yTop, yBot);
        g.save();
        if (yBot - ys > 0.3) { const lg = g.createLinearGradient(lx0, 0, lx0 + lw, 0); lg.addColorStop(0, 'rgba(255,255,255,.62)'); lg.addColorStop(0.5, 'rgba(255,255,255,.92)'); lg.addColorStop(1, 'rgba(255,255,255,.62)'); g.shadowColor = 'rgba(255,255,255,.6)'; g.shadowBlur = 14; g.fillStyle = lg; g.fillRect(lx0, ys, lw, yBot - ys); }
        g.restore();
        if (ys - yTop > 0.3) { g.save(); g.beginPath(); g.rect(lx0, yTop, lw, ys - yTop); g.clip(); g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(lx0, yTop, lw, ys - yTop); g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.2; const off = RM ? 0 : (this.t * 0.018) % 8; for (let y = ys + lw + 8 - off; y > yTop - 8; y -= 8) { g.beginPath(); g.moveTo(lx0, y); g.lineTo(lx0 + lw, y - lw); g.stroke(); } g.restore(); }
        g.save(); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.2; g.strokeRect(lx0 + 0.5, yTop + 0.5, lw - 1, yBot - yTop - 1); g.restore();
        return { x: lx0 + lw / 2, y: yTop };
      };
      const yF = yB - a.PF * K, yM = yB - a.M * K;
      let top = null;
      if (a.yp > 0.5 && a.PF > 0.5) top = lane(yF, yB, a.yp / a.PF, yF) || top;
      if (a.dr > 0.5 && a.R > 0.5) top = lane(yB - (a.PF + a.R) * K, yF, a.dr / a.R, yM) || top;
      this.youAt = top;
    }
  }
  rivet(x, y, r) {
    const g = this.g, gr = g.createRadialGradient(x - r * 0.35, y - r * 0.35, 0, x, y, r);
    gr.addColorStop(0, '#f7f9fb'); gr.addColorStop(0.6, '#9aa3ac'); gr.addColorStop(1, '#2b3036');
    g.save(); g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 4; g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.restore();
  }
  destroy() { this.ro.disconnect(); window.removeEventListener('pointerup', this.up); }
}

function tkGauge(id, cap) {
  let ticks = '';
  for (let i = 0; i <= 10; i++) { const an = Math.PI * (1 - i / 10), r1 = i % 5 ? 56 : 52, r2 = 62; ticks += `<line x1="${(80 + Math.cos(an) * r1).toFixed(2)}" y1="${(84 - Math.sin(an) * r1).toFixed(2)}" x2="${(80 + Math.cos(an) * r2).toFixed(2)}" y2="${(84 - Math.sin(an) * r2).toFixed(2)}"/>`; }
  return `<div class="tk-g" id="${id}"><svg viewBox="0 0 160 106" aria-hidden="true"><path class="tk-g-trk" d="M12 84 A68 68 0 0 1 148 84"/><path class="tk-g-arc" d="M12 84 A68 68 0 0 1 148 84" pathLength="100"/><g class="tk-g-tk">${ticks}</g>
    <g class="tk-g-ndl"><path d="M80 84 L80 26"/><circle cx="80" cy="84" r="7"/><circle class="h" cx="80" cy="84" r="2.6"/></g><text x="12" y="103" text-anchor="middle">0%</text><text x="148" y="103" text-anchor="middle">100%</text></svg>
    <b class="mono tk-g-v">0.00</b><span class="tk-g-p mono">0% plays</span><span class="label">${cap}</span></div>`;
}

PAGES.token = {
  title: '$DECAY',
  mount(root) {
    const R = TK_RULES, nv = MK['xyz:NVDA'];
    const st = { od: 2400, ot: 900, side: 'decay', d: 1000, hold: true, ho: 0 };
    // the official asset: the token DecayVault links and its official pool, ahead of the frame, so a lookalike can be told apart at once
    const asset = Adapter.officialAsset();
    const cpBtn = (value, what) => `<button class="tk-cp" data-copy="${value}" aria-label="Copy the ${what}"><span>Copy</span><span>Copied</span></button>`;
    root.innerHTML = `${asset ? `
    <section class="wrap tk-asset" id="tk-asset" aria-label="Official asset identity">
      <div class="tk-as-plate"><i class="tk-rv"></i><i class="tk-rv"></i><i class="tk-rv"></i><i class="tk-rv"></i>
        <div class="tk-as-top"><span class="label">Official asset identity</span><span class="tk-as-chain"><span class="label">Chain</span><b>Elysium (99901)</b></span>
          <div class="ob-links mono tk-as-links">${obLink(asset.explorer, 'Elysium Explorer')}<i>·</i>${obLink(asset.dexscreener, 'DexScreener')}<i>·</i>${obLink(asset.gecko, 'GeckoTerminal')}</div></div>
        <div class="tk-as-v"><div class="tk-as-h"><span class="label">Official $DECAY</span>${cpBtn(asset.token, 'official $DECAY address')}</div><code class="mono" id="tk-as-token">${asset.token}</code></div>
        <div class="tk-as-v"><div class="tk-as-h"><span class="label">Official Uniswap v4 pool</span>${cpBtn(asset.pool, 'official pool ID')}</div><code class="mono" id="tk-as-pool">${asset.pool}</code></div>
        <p class="tk-as-note">Check <span class="mono">DecayVault.decayToken()</span> on chain to verify — unrelated pools may share the ticker.</p>
      </div>
    </section>` : ''}
    <section class="tk-hero" id="tk-hero">
      <div class="tk-rig plate" id="tk-frame">
        <div class="tk-id" id="tk-id"><i class="tk-rv"></i><i class="tk-rv"></i><i class="tk-rv"></i><i class="tk-rv"></i>
          <div class="tk-id-name"><span class="label">Register</span><h1 class="engr">$DECAY</h1></div>
          <div class="tk-id-rows">
            <div class="tk-id-row"><b class="mono">${Adapter.value(() => F.int(R.THRESH))}<em>+</em></b><span>Register it and you load first when your side is crowded.<small class="usd-est">${Adapter.value(() => tkUsd(R.THRESH, ' · refundable'))}</small></span></div>
            <div class="tk-id-row"><b class="mono">${Adapter.value(() => F.int(R.BOND))}</b><span>Bond it to open a new market for one week, or burn it to list one for good.<small class="usd-est">${Adapter.value(() => tkUsd(R.BOND, ' · returned on single run'))}</small></span></div>
          </div>
          <div class="ob-links mono tk-ob">${Adapter.links().swapDecay ? `${obLink(Adapter.links().swapDecay, 'Swap $DECAY on Uniswap')}<i>·</i>${obLink(Adapter.links().dexscreener, 'DexScreener')}<i class="ob-wide">·</i><span class="ob-br ob-narrow" aria-hidden="true"></span>` : ''}${obLink(Adapter.links().bridge, 'Bridge to Elysium')}</div>
        </div>
        <div class="tk-hint mono" id="tk-hint">drag a column to load it</div>
      </div>
      <div class="tk-base wrap" id="tk-base">
        <div class="tk-ch tk-you" id="tk-you">
          <div class="tk-ch-h"><span class="label">Your deposit</span><output class="mono" id="tk-d-v"></output></div>
          <input type="range" id="tk-d" min="0" max="5000" step="10" value="${st.d}" aria-label="Your deposit in USDC">
          <div class="tk-side" id="tk-side" role="radiogroup" aria-label="Your side"><button data-s="decay" role="radio">DECAY</button><button data-s="trend" role="radio">TREND</button></div>
          <div class="tk-ch-r mono" id="tk-ry"></div>
        </div>
        <div class="tk-ch decay" id="tk-ch-d"><div class="tk-ch-h"><span class="label">Others on DECAY</span><output class="mono" id="tk-od-v"></output></div><input type="range" id="tk-od" min="0" max="5000" step="10" value="${st.od}" aria-label="Other DECAY deposits"><div class="tk-ch-r mono" id="tk-rd"></div></div>
        <div class="tk-gauges" id="tk-gauges">${tkGauge('tk-g0', 'Without $DECAY')}${tkGauge('tk-g1', 'Registered ' + F.int(R.THRESH) + '+')}<p class="tk-delta" id="tk-delta"></p></div>
        <div class="tk-ch trend" id="tk-ch-t"><div class="tk-ch-h"><span class="label">Others on TREND</span><output class="mono" id="tk-ot-v"></output></div><input type="range" id="tk-ot" min="0" max="5000" step="10" value="${st.ot}" aria-label="Other TREND deposits"><div class="tk-ch-r mono" id="tk-rt"></div></div>
        <div class="tk-ch tk-keyc" id="tk-keyc">
          <button class="tk-key" id="tk-key" aria-pressed="true"><i class="tk-knob"><i></i></i><span><b>${Adapter.value(() => `Register ${F.int(R.THRESH)} $DECAY`)}</b><em id="tk-key-s"></em></span></button>
          <div class="tk-ch-h"><span class="label">Priority ahead of you</span><output class="mono" id="tk-ho-v"></output></div>
          <input type="range" id="tk-ho" min="0" max="5000" step="10" value="${st.ho}" aria-label="Priority deposits from others on your side">
          <div class="tk-ch-r mono" id="tk-rk"></div>
        </div>
      </div>
    </section>

    <section class="sec tk-open" id="tk-open">
      <div class="wrap">
        <div class="sec-h"><div class="label">${Adapter.value(() => `createMarket · bond ${F.int(R.BOND)} $DECAY${tkUsd(R.BOND) ? ' ' + tkUsd(R.BOND) : ''}`)}</div><h2 class="engr">Open any market the oracle prices.</h2>
          <p>Pick an asset Hyperliquid's oracle prices, once its index is verified, and a leverage of 2×, 3× or 5×. Post the bond and the market opens on ${Adapter.value(() => T.dShort(Adapter.nextT0()))} at 00:00 UTC. A single run returns the bond after its week. A permanent listing burns it, and anyone can open each new week.</p></div>
        <div class="tk-bench" id="tk-bench">
          <div class="tk-sel">
            <div class="tk-keys" id="tk-keys" role="radiogroup" aria-label="Asset">${MARKETS.filter(m => m.weeks.length).map(m => `<button class="tk-mk" data-m="${m.name}" role="radio"><i class="tk-mk-pin"></i><b>${m.label}</b><span class="mono"><i>oraclePx(</i>${tkIdx(m)}<i>)</i></span><em>${m.kind}</em></button>`).join('')}</div>
            <div class="tk-lev" id="tk-lev" role="radiogroup" aria-label="Leverage"><i class="tk-lev-th" id="tk-lev-th"></i>${R.LEVS.map(L => `<button data-l="${L}" role="radio"><b>${L}×</b><span class="mono" data-tl="${L}"></span></button>`).join('')}</div>
          </div>
          <div class="tk-tally" id="tk-tally"></div>
          <div class="plate tk-bplate" id="tk-bplate"></div>
          <div class="tk-weeks" id="tk-weeks"></div>
          <div class="tk-bond" id="tk-bondline"></div>
        </div>
      </div>
    </section>
    <footer class="foot"><div class="wrap">${MARK}<nav><a href="#route">Route</a><a href="#epochs">Epochs</a><a href="#record">Record</a><a href="#docs">Docs</a></nav><div class="foot-c"><span class="mono">Elysium 99901 · block ${Adapter.value(() => F.int(DATA.chain.elysium_block))}</span>${extLinks()}</div></div></footer>`;

    this.off = [];
    /* ---- official asset: copy the exact string; the button keeps its width while its label flips ---- */
    $$('.tk-cp', root).forEach(b => {
      let timer = null;
      b.onclick = () => {
        const value = b.dataset.copy, done = () => { b.classList.add('ok'); clearTimeout(timer); timer = setTimeout(() => b.classList.remove('ok'), 1600); };
        const plain = () => { const t = el('textarea'); t.value = value; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px;top:0'; root.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); if (ok) done(); };
        try { navigator.clipboard.writeText(value).then(done, plain); } catch (e) { plain(); }
      };
      this.off.push(() => clearTimeout(timer));
    });
    /* ---- load frame ---- */
    const frame = new TkFrame($('#tk-frame')); this.frame = frame;
    const ui = TxUI.token({ root }); this.off.push(() => ui.destroy());
    const tagL = tagLayer($('#tk-frame'));
    const tYou = new Tag(tagL, '', { tone: 'ink', dx: 28, dy: -46, tilt: -1.5 });
    const placeCols = () => {
      const H = $('#tk-frame').getBoundingClientRect(), a = $('#tk-ch-d').getBoundingClientRect(), b = $('#tk-ch-t').getBoundingClientRect(), id = $('#tk-id').getBoundingClientRect();
      const narrow = H.width < 640;
      frame.cx = [a.left + a.width / 2 - H.left, b.left + b.width / 2 - H.left];
      frame.cw = narrow ? Math.min(84, (frame.cx[1] - frame.cx[0]) * 0.46) : clamp(a.width * 0.52, 90, 150);
      frame.idBottom = id.bottom - H.top;
      frame.padT = Math.round(id.bottom - H.top + (narrow ? 140 : 60)); frame.padB = narrow ? 64 : 70;
    };
    frame.onResize = () => { if ($('#tk-frame')) placeCols(); }; const roB = new ResizeObserver(() => { if ($('#tk-frame')) placeCols(); }); roB.observe($('#tk-base')); placeCols(); this.off.push(() => { roB.disconnect(); if (frame.ro) frame.ro.disconnect(); });
    const out = (id, v) => { $(id).textContent = F.usd(v, 0) + ' USDC'; };
    const gauge = (id, fill, d, on) => {
      const n = $(id), p = d > 0 ? fill / d : 0;
      $('.tk-g-ndl', n).style.transform = `rotate(${(-90 + 180 * p).toFixed(2)}deg)`;
      $('.tk-g-arc', n).style.strokeDasharray = `${(p * 100).toFixed(2)} 100`;
      $('.tk-g-v', n).textContent = F.usd(fill); $('.tk-g-p', n).textContent = (p * 100).toFixed(1) + '% plays';
      n.classList.toggle('on', on);
    };
    const update = () => {
      const hoMax = st.side === 'decay' ? st.od : st.ot; st.ho = Math.min(st.ho, hoMax);
      const ho = $('#tk-ho'); ho.max = Math.max(10, hoMax); ho.value = st.ho; ho.disabled = hoMax <= 0;
      const L = tkLoad(st), r = st.hold ? L.holding : L.without;
      const yourHeavy = L.heavy === st.side;
      frame.set({ vd: L.vd, vt: L.vt, M: L.M, P: L.P, PF: r.PF, yp: r.yp, dr: r.dr, R: r.R, scale: (() => { const mx = Math.max(L.vd, L.vt, 400), st5 = tkNice(mx / 5); return Math.ceil(mx * 1.1 / st5) * st5; })(), bandOn: yourHeavy ? 1 : 0, heavy: L.heavy, side: st.side, d: st.d });
      for (const [id, V] of [['#tk-rd', L.vd], ['#tk-rt', L.vt]]) $(id).innerHTML = `<span>side total<b>${F.usd(V)}</b></span><span>plays<b>${F.usd(L.M)}</b></span><span>returned<b>${F.usd(V - L.M)}</b></span>`;
      $('#tk-ry').innerHTML = `<span>you play<b>${F.usd(r.fill)}</b></span><span>returned<b>${F.usd(r.back)}</b></span>`;
      const Hn = yourHeavy ? Math.min(st.ho, L.V - st.d) + (st.hold ? st.d : 0) : 0;
      $('#tk-rk').innerHTML = L.heavy ? `<span>SLOT-30 on<b>${L.heavy.toUpperCase()}</b></span><span>first 30% of M<b>${F.usd(L.P)}</b></span>${yourHeavy ? `<span>priority in line<b>${F.usd(Hn)}</b></span>` : ''}` : `<span>SLOT-30<b>sides even</b></span>`;
      out('#tk-d-v', st.d); out('#tk-od-v', st.od); out('#tk-ot-v', st.ot); out('#tk-ho-v', st.ho);
      $$('#tk-side button').forEach(b => { const on = b.dataset.s === st.side; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
      $('#tk-you').className = 'tk-ch tk-you ' + st.side;
      const key = $('#tk-key'); key.setAttribute('aria-pressed', st.hold); key.classList.toggle('on', st.hold);
      $('#tk-key-s').textContent = st.hold ? 'SLOT-30 counts you' : 'Not registered';
      gauge('#tk-g0', L.without.fill, st.d, !st.hold); gauge('#tk-g1', L.holding.fill, st.d, st.hold);
      const dl = L.holding.fill - L.without.fill;
      $('#tk-delta').innerHTML = st.d <= 0 ? 'Set a deposit to see what plays.'
        : L.Vo <= 0 ? 'The other side is empty, so nothing plays this week. Your full deposit comes back.'
        : !yourHeavy ? `Your side is the lighter one. All ${F.usd(st.d)} plays, with or without $DECAY.`
        : dl > 0.005 ? `With priority, <b class="mono">${F.usd(dl)}</b> more of your deposit plays. The rest is claimable from 00:00 with <span class="mono">claimExcess</span>.`
        : `Priority ahead of you already fills the first 30%. Your share comes from what is left.`;
      tYou.set(`<div class="t-code">YOU · ${st.side.toUpperCase()} · ${F.usd(st.d)} USDC</div><div class="t-big">${F.usd(r.fill)} <small>plays</small></div><div class="t-sub">${F.usd(r.back)} returned${st.hold && r.yp > 0.005 ? ` · ${F.usd(r.yp)} from SLOT-30` : ''}</div>`);
      tYou.node.className = 'tag tone-' + (st.side === 'decay' ? 'heat' : 'cool');
    };
    frame.after = (g, f) => {
      const p = f.youAt; tYou.hide(!p || st.d <= 0); if (!p) return;
      const narrow = f.w < 640, w = tYou.node.offsetWidth;
      tYou.o.dx = narrow ? (st.side === 'decay' ? -20 : -(w - 20)) : (st.side === 'decay' ? 30 : -(w + 30));
      const th = tYou.node.offsetHeight, yM = f.geo().yB - f.a.M * f.geo().K;
      tYou.o.dy = narrow ? (f.padT - 30 - th / 2) - p.y : Math.min(-40, (yM - 62 - th / 2) - p.y);
      tYou.place(p.x, p.y);
    };
    frame.onDrag = (side, total) => { const v = Math.round(clamp(total - (st.side === side ? st.d : 0), 0, 5000) / 10) * 10; if (side === 'decay') { st.od = v; $('#tk-od').value = v; } else { st.ot = v; $('#tk-ot').value = v; } update(); $('#tk-hint').classList.add('gone'); };
    $('#tk-d').oninput = e => { st.d = +e.target.value; update(); };
    $('#tk-od').oninput = e => { st.od = +e.target.value; update(); };
    $('#tk-ot').oninput = e => { st.ot = +e.target.value; update(); };
    $('#tk-ho').oninput = e => { st.ho = +e.target.value; update(); };
    $$('#tk-side button').forEach(b => b.onclick = () => { st.side = b.dataset.s; update(); });
    $('#tk-key').onclick = () => { st.hold = !st.hold; update(); };
    update();
    this.off.push(Ticker.add(dt => { if (frame.host.isConnected) frame.draw(RM ? 0 : dt); }), () => frame.destroy());

    /* ---- bench: open a market, see its real weeks at that leverage ---- */
    const bench = { m: nv, L: 3, pick: null };
    const bp = new Plate($('#tk-bplate'), { hoverable: true, ghostAlpha: 0.9, padR: 124, padT: 30, padB: 60, crosshair: true, metalSeed: 23 });
    const tagB = tagLayer($('#tk-bplate'));
    const payFit = () => { const wide = bp.w >= 640; bp.o.payScale = wide; bp.pr = wide ? 124 : 22; }; payFit(); bp.on('resize', payFit);
    const tF = new Tag(tagB, '', { dx: 26, dy: -64, tilt: -1.5 }), tH = new Tag(tagB, '', { dx: 26, dy: 70, tilt: 1 }); tH.hide(true);
    // engraved scale that names the leverage in use
    bp.drawScale = function () {
      const g = this.g, o = this.o, y0 = this.Y(o.yr[0]), y1 = this.Y(o.yr[1]), x0 = this.X(o.xr[0]), x1 = this.X(o.xr[1]), narrow = this.w < 640;
      g.font = '10.5px "Fragment Mono", ui-monospace, monospace'; g.textBaseline = 'middle';
      const xs = (o.xr[1] - o.xr[0]) > 0.6 ? 5 : 1, xl = xs * ((o.xr[1] - o.xr[0]) > 0.6 ? 4 : 5);
      for (let p = Math.ceil(o.xr[0] * 100 / xs) * xs; p <= Math.floor(o.xr[1] * 100); p += xs) {
        const x = this.X(p / 100), major = p % xl === 0;
        this.engrave(() => { g.beginPath(); g.moveTo(x, y0 + 6); g.lineTo(x, y0 + 6 + (major ? 9 : 4)); }, 1, major ? 1 : 0.7);
        if (major && !(narrow && (p - 100) % (xl * 2))) { g.fillStyle = 'rgba(160,170,180,0.62)'; g.textAlign = 'center'; const v = p - 100; g.fillText((v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%', x, y0 + 26); }
      }
      for (const sg of [1, -1]) { const ya = this.Y(sg * o.sat), yb = this.Y(sg > 0 ? o.yr[1] : o.yr[0]); const top = Math.min(ya, yb), hh = Math.abs(yb - ya);
        g.save(); g.beginPath(); g.rect(x0, top, x1 - x0, hh); g.clip(); g.strokeStyle = sg > 0 ? 'rgba(91,143,255,0.07)' : 'rgba(255,106,36,0.08)'; g.lineWidth = 1; for (let k = -hh; k < x1 - x0; k += 9) { g.beginPath(); g.moveTo(x0 + k, top + hh); g.lineTo(x0 + k + hh, top); g.stroke(); } g.restore();
        if (!narrow && hh > 16) { g.fillStyle = sg > 0 ? 'rgba(143,179,255,0.55)' : 'rgba(255,150,100,0.6)'; g.font = '600 10px "Barlow Condensed", sans-serif'; g.textAlign = 'left'; g.fillText(sg > 0 ? 'OVER +5%P · TREND TAKES ALL 200' : 'UNDER −5%P · DECAY TAKES ALL 200', x0 + 8, top + hh / 2 + 3); } }
      const ys = [-5, 0, 5]; for (let p = Math.ceil(o.yr[0] * 100); p <= Math.floor(o.yr[1] * 100); p++) { const inner = Math.abs(p) <= 5; if (!inner && p % 5) continue; const y = this.Y(p / 100), major = p % 5 === 0;
        this.engrave(() => { g.beginPath(); g.moveTo(x0 - 6 - (major ? 9 : 4), y); g.lineTo(x0 - 6, y); }, 1, major ? 1 : 0.7);
        if (major && p !== 0 && (ys.includes(p) || !narrow)) { g.fillStyle = 'rgba(160,170,180,0.55)'; g.textAlign = 'right'; g.font = '10.5px "Fragment Mono", monospace'; g.fillText((p > 0 ? '+' : '−') + Math.abs(p), x0 - 20, y); } }
      g.save(); g.fillStyle = 'rgba(150,160,170,0.55)'; g.font = '600 10.5px "Barlow Condensed", sans-serif'; g.textAlign = 'center';
      g.fillText('PRICE VS S0 · 00:00 UTC', (x0 + x1) / 2, y0 + 44);
      if (!narrow) { g.translate(x0 - 44, (y0 + y1) / 2); g.rotate(-Math.PI / 2); g.fillText(`${bench.L}× RESET DAILY − ${bench.L}× ENDPOINTS  (%P)`, 0, 0); }
      g.restore();
    };
    const weekTagL = r => { const w = r.w, pay = DC.payout(r.run.D); return `<div class="t-code">${MK[r.market].label} ${bench.L}× · ${T.wk(w.t0)} · ${T.range(w.t0)}</div><div class="t-big ${F.side(r.run.D)}">D ${F.pp(r.run.D)}</div><div class="t-sub">price ${F.pct(r.run.move)} · DECAY ${pay.decay.toFixed(2)} · TREND ${pay.trend.toFixed(2)}</div>`; };
    const tallyOf = (m, L) => { let dw = 0, tw = 0, cap = 0, sd = 0; for (const w of m.weeks) { const r = DC.run(w.S, L), p = DC.payout(r.D); if (r.D > 0) dw++; else if (r.D < 0) tw++; if (Math.abs(r.D) >= DC.C / 2) cap++; sd += p.decay; } return { n: m.weeks.length, dw, tw, cap, sd, st: m.weeks.length * 200 - sd }; };
    let routes = [];
    // the bond line alone redraws when the account's reads change; the bench above keeps its picked week
    const drawBond = () => {
      const m = bench.m, L = bench.L;
      const start = Adapter.loading(m, L)?.t0 ?? Adapter.nextT0();
      const open = Boolean(Adapter.market(m, L) && (Adapter.market(m, L).permanent || Adapter.loading(m, L))), call = `createMarket(${tkIdx(m)}, ${L}, permanent)`;
      $('#tk-bondline').innerHTML = `
        <div class="tk-bs"><span class="label">1 · Post</span><b class="mono">${call}</b><p>${F.int(TK_RULES.BOND)} $DECAY${Adapter.value(() => tkUsd(TK_RULES.BOND) ? ' ' + tkUsd(TK_RULES.BOND) : '')} goes into the bond. ${m.label} at ${L}× gets its own plate.</p></div>
        <i class="tk-bc"></i>
        <div class="tk-bs"><span class="label">2 · Run</span><b class="mono">${T.wk(start)} · ${T.range(start)}</b><p>Deposits load until ${T.day(start)} 00:00 UTC. Eight stamps, one per midnight, from <span class="mono">oraclePx(${tkIdx(m)})</span>.</p></div>
        <i class="tk-bc"></i>
        <div class="tk-bs tk-fork"><span class="label">3 · Settle</span><div><b class="mono">bond returned</b><p>The week settles, voids or goes unmatched, and the full bond comes back.</p></div><div class="burn"><b class="mono">bond burned</b><p>A permanent listing burns the bond when it is created.</p></div></div>
        <div class="tk-act">${open ? `<p><b>${m.label} at ${L}× is already open.</b> ${Adapter.value(() => {
          const loading = Adapter.loading(m, L), pool = Adapter.pool(loading);
          return loading && pool.seeded ? T.wk(loading.t0) + ' is loading with ' + F.int(pool.vD) + '\u00a0/\u00a0' + F.int(pool.vT) + ' in its pools, house-seeded.'
            : Adapter.phase(loading || Adapter.displayEpoch(m, L));
        })}</p><a class="tk-btn" href="#epoch-${m.slug}">Load ${T.wk(start)} →</a>`
          : `<p><b>${m.label} at ${L}× ${Adapter.market(m, L) ? 'has no epoch loading' : 'is not open yet'}.</b> Post the bond to open it.</p><button class="tk-btn" id="tk-post">Post ${F.int(TK_RULES.BOND)} $DECAY</button>`}</div>`;
      ui.bond(bench, open);
    };
    const setBench = () => {
      const m = bench.m, L = bench.L;
      routes = m.weeks.map(w => { const run = DC.run(w.S, L); return { id: m.name + '@' + w.t0 + 'x' + L, market: m.name, w, run, pts: run.pts }; });
      let span = 0.06, ymin = -0.065, ymax = 0.065;
      for (const r of routes) for (const p of r.pts) { span = Math.max(span, Math.abs(p.x - 1)); ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y); }
      bp.o.xr = [1 - span - 0.015, 1 + span + 0.015]; bp.o.yr = [ymin - 0.012, ymax + 0.012];
      bp.setRoutes(routes); bench.pick = routes[routes.length - 1]; bp.focus = bench.pick;
      $$('#tk-keys .tk-mk').forEach(b => { const on = b.dataset.m === m.name; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
      $$('#tk-lev button').forEach((b, i) => { const on = +b.dataset.l === L; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); if (on) { const th = $('#tk-lev-th'); th.style.transform = `translateX(${i * 100}%)`; } });
      for (const LL of TK_RULES.LEVS) { const t = tallyOf(m, LL); $(`[data-tl="${LL}"]`).textContent = t.n ? `DECAY ${(100 * t.sd / (t.n * 200)).toFixed(1)}%` : ''; }
      const t = tallyOf(m, L);
      $('#tk-tally').innerHTML = !t.n ? TxUI.noRecord(m) : `<div class="tk-tc decay"><span class="label">Went to DECAY</span><b class="mono">${t.dw}<i>/${t.n}</i></b><em>weeks</em></div>
        <div class="tk-tc"><span class="label">All ${t.n} pools of 200</span>${splitBar(t.sd / (t.n * 200), true)}<em class="mono"><span class="decay">DECAY ${F.usd(t.sd)}</span> · <span class="trend">TREND ${F.usd(t.st)}</span></em></div>
        <div class="tk-tc"><span class="label">Full pool to one side</span><b class="mono">${t.cap}<i>/${t.n}</i></b><em>weeks past ±5%p</em></div>
        <div class="tk-tc trend"><span class="label">Went to TREND</span><b class="mono">${t.tw}<i>/${t.n}</i></b><em>weeks</em></div>`;
      $('#tk-weeks').innerHTML = routes.map((r, i) => { const p = DC.payout(r.run.D); return `<button class="tk-wk ${F.side(r.run.D)}" data-i="${i}"><span class="mono">${T.wk(r.w.t0)}</span><em>${T.dShort(r.w.t0)}</em><b class="mono">${F.pp(r.run.D, 1)}</b>${splitBar(p.w)}</button>`; }).join('');
      $$('#tk-weeks .tk-wk').forEach(b => { const r = routes[+b.dataset.i];
        b.onmouseenter = () => { bp.focus = r; markWk(); }; b.onmouseleave = () => { bp.focus = bench.pick; markWk(); };
        b.onclick = () => { bench.pick = r; bp.focus = r; markWk(); }; b.onfocus = b.onmouseenter; });
      markWk();
      drawBond();
    };
    const markWk = () => { const i = routes.indexOf(bp.focus); if (!bp.focus) { tF.hide(true); return; } tF.hide(false); $$('#tk-weeks .tk-wk').forEach((b, k) => { b.classList.toggle('on', k === i); b.classList.toggle('pick', routes[k] === bench.pick); }); tF.set(weekTagL(bp.focus)); tF.node.className = 'tag tone-' + (bp.focus.run.D > 0 ? 'heat' : 'cool'); };
    bp.on('hover', r => { if (!r || r === bp.focus) { tH.hide(true); return; } tH.set(weekTagL(r)); tH.node.className = 'tag tone-' + (r.run.D > 0 ? 'heat' : 'cool'); tH.hide(false); });
    bp.on('pick', r => { bench.pick = r; bp.focus = r; markWk(); });
    bp.extra.push((g, p) => {
      if (!p.focus) return;
      const e = p.focus.pts[p.focus.pts.length - 1], a = p.anchor(e), narrow = p.w < 640;
      if (narrow) { tF.o.dx = 10 - a.x; tF.o.dy = 10 + tF.node.offsetHeight / 2 - a.y; }
      else { tF.o.dx = a.x > p.w * 0.55 ? -(tF.node.offsetWidth + 28) : 30; tF.o.dy = a.y > p.h * 0.5 ? -96 : 80; }
      tF.place(a.x, a.y, narrow ? null : p.trace(p.focus).concat([[p.X(1), p.Y(0)]]));
      if (p.hover && p.hover !== p.focus) { const h = p.hover.pts[p.hover.pts.length - 1], b = p.anchor(h); tH.o.dx = b.x > p.w * 0.55 ? -(tH.node.offsetWidth + 28) : 30; tH.place(b.x, b.y); }
    });
    $$('#tk-keys .tk-mk').forEach(b => b.onclick = () => { bench.m = MK[b.dataset.m]; setBench(); });
    $$('#tk-lev button').forEach(b => b.onclick = () => { bench.L = +b.dataset.l; setBench(); });
    ui.keys(bench, setBench, drawBond);
    setBench();
  },
  unmount() { (this.off || []).forEach(f => f()); this.off = []; },
  tour() {
    return [
      { sel: '#tk-id', t: 'The $DECAY register', d: `Two numbers decide what $DECAY does. Register ${F.int(TK_RULES.THRESH)} to load first on a crowded side. Bond ${F.int(TK_RULES.BOND)} to open a new market.` },
      { sel: '#tk-frame', t: 'The load frame', d: 'Each column is one side\'s deposits. The crosshead rests at the smaller side, the matched size M. Anything above it can be claimed back from 00:00.', pad: -30 },
      { sel: '#tk-keyc', t: 'Turn the key', d: 'With the threshold registered, a priority deposit fills SLOT-30, the first 30% of the crowded side\'s matched size.' },
      { sel: '#tk-gauges', t: 'What plays', d: 'Both gauges are computed from the same pools. The left one is without $DECAY, the right one with it registered.' },
      { sel: '#tk-keys', t: 'Pick a market', d: 'Any asset Hyperliquid\'s oracle prices can get its own plate once its index is verified. The number is its 0x0807 index.' },
      { sel: '#tk-lev', t: 'Pick a leverage', d: '2×, 3× or 5×. The plate below recomputes every real week of that market at the leverage you pick.' },
      { sel: '#tk-bplate', t: 'Its real weeks', d: 'Each groove is one real seven-day week, priced at 00:00 UTC. Hover a groove or a week to read what each side would have been paid.', pad: -20 },
      { sel: '#tk-bondline', t: 'The bond', d: `createMarket posts ${F.int(TK_RULES.BOND)} $DECAY. A single run gets it back with claimBond. A permanent listing burns it.` },
    ];
  }
};
