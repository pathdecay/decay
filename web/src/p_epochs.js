/* Epochs: the frame of plates (W49 running, W50 loading) and one market's epoch page */
(() => {
const LEVS = [2, 3, 5], HOUR = 3600000;
const bond = () => Adapter.tokenParam('marketBond');
const hold = () => Adapter.tokenParam('slotThreshold');
const poolAt = m => Adapter.pool(Adapter.loading(m));
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dow = t => DOW[new Date(t).getUTCDay()];
const hm = t => { const d = new Date(t); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
const clock = t => { const d = new Date(t); return [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(v => String(v).padStart(2, '0')).join(':'); };
const sideOf = D => D > 0 ? 'decay' : D < 0 ? 'trend' : 'even';
const NAME = { decay: 'DECAY', trend: 'TREND', even: 'Neither side' };
const runsAt = (m, L = 3) => m.weeks.map(w => ({ t0: w.t0, S: w.S, run: L === 3 ? w.run : DC.run(w.S, L) }));
const routesAt = (m, L = 3) => runsAt(m, L).map(w => ({ id: m.name + '@' + w.t0, market: m.name, w, pts: w.run.pts }));
const getSide = () => { try { const s = sessionStorage.getItem('decay.side'); return s === 'decay' || s === 'trend' ? s : null; } catch (e) { return null; } };
const putSide = s => { try { sessionStorage.setItem('decay.side', s); } catch (e) {} };
const footer = () => `<footer class="foot"><div class="wrap">${MARK}<nav><a href="#route">Route</a><a href="#epochs">Epochs</a><a href="#record">Record</a><a href="#token">$DECAY</a><a href="#docs">Docs</a></nav><div class="foot-c"><span class="mono">Elysium 99901 · block ${Adapter.value(() => F.int(DATA.chain.elysium_block))}</span>${extLinks()}</div></div></footer>`;

function domain(routes, minY = 0.07) {
  let span = 0.06, ymin = -minY, ymax = minY;
  for (const r of routes) for (const p of r.pts) { span = Math.max(span, Math.abs(p.x - 1)); ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y); }
  span += 0.02; return { xr: [1 - span, 1 + span], yr: [ymin - 0.012, ymax + 0.012] };
}
function tally(runs) { let d = 0, t = 0, e = 0; for (const w of runs) { if (w.run.D > 0) d++; else if (w.run.D < 0) t++; else e++; } return { d, t, e, n: runs.length }; }
function notchStrip(runs, cls = '') {
  return `<div class="ep-notch ${cls}" role="img" aria-label="${runs.length} weeks: notches below went to DECAY, notches above went to TREND">${runs.map(w => { const s = sideOf(w.run.D), h = Math.max(0.1, Math.abs(w.run.w - 0.5) * 2); return `<i class="${s}" style="--h:${h.toFixed(3)}" title="${T.wk(w.t0)} · ${T.range(w.t0)} · D ${F.pp(w.run.D)}"></i>`; }).join('')}</div>`;
}
const payLine = D => { const p = DC.payout(D); return `<span class="decay">DECAY ${p.decay.toFixed(2)}</span> · <span class="trend">TREND ${p.trend.toFixed(2)}</span>`; };
// a $DECAY amount in dollars, in brackets, once the pair has a price
const usdOf = tokens => { const usd = Adapter.decayUsd(tokens); return usd ? ` (${usd})` : ''; };
// the running week at the live mark: the gap so far with the price since the last stamp (unsettled), or before S1 the price alone
function estRow(m) {
  const ep = Adapter.running(m), lp = ep && ep.phase === 'RUNNING' ? livePath(m, 3) : null;
  if (!lp || !(lp.gapLive || lp.hasNow)) return '';
  const D = lp.run.D, dd = lp.gapLive ? `<span class="${sideOf(D)}">est. D ${F.pp(D)}</span><i>·</i><span>${payLine(D)}</span>`
    : `<span>S${lp.nextK} est. ${F.px(lp.now)}</span><i>·</i><span>gap opens after S1</span>`;
  return `<div class="eps-live"><dt>Live mark · unsettled</dt><dd class="mono eps-live-est">${dd}</dd></div>`;
}
function lastLine(m, w, L) {
  if (!w) return 'No recorded weeks.';
  const r = w.run, s = sideOf(r.D), p = DC.payout(r.D);
  if (s === 'even') return `${m.label} ended ${T.wk(w.t0)} ${F.pct(r.move)}. Both ${L}× counts finished level, so the rule splits the pool 100 : 100.`;
  return `${m.label} ended ${T.wk(w.t0)} ${F.pct(r.move)}. The ${L}× reset every midnight finished ${F.pp(Math.abs(r.D)).slice(1)} ${s === 'decay' ? 'under' : 'over'} the endpoint ${L}×, so the rule gives ${NAME[s]} ${(s === 'decay' ? p.decay : p.trend).toFixed(2)} of each 200.`;
}
function engraveLine(g, x1, y1, x2, y2, a = 1) {
  g.save(); g.lineWidth = 1; g.lineCap = 'round';
  g.strokeStyle = `rgba(215,224,232,${0.2 * a})`; g.beginPath(); g.moveTo(x1, y1 + 1); g.lineTo(x2, y2 + 1); g.stroke();
  g.strokeStyle = `rgba(2,3,5,${0.9 * a})`; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.restore();
}
function rivet(g, x, y, r) {
  const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.35, 0, x, y, r);
  gr.addColorStop(0, '#f7f9fb'); gr.addColorStop(0.6, '#9aa3ac'); gr.addColorStop(1, '#2b3036');
  g.save(); g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 4; g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.restore();
}
function socket(g, x, y, r) {
  g.save(); g.fillStyle = '#07090b'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(215,224,232,0.4)'; g.lineWidth = 1.2; g.beginPath(); g.arc(x, y + 0.6, r, 0.1 * Math.PI, 0.9 * Math.PI); g.stroke();
  g.strokeStyle = 'rgba(120,130,140,0.35)'; g.lineWidth = 1; g.beginPath(); g.arc(x, y, r + 2.5, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.9)'; g.beginPath(); g.arc(x, y - 0.4, r, 1.15 * Math.PI, 1.85 * Math.PI); g.stroke(); g.restore();
}
/* on a narrow plate the 5% labels collide: keep core's ticks and recess, label every 10% instead */
function adaptScale(p) {
  const ds = p.drawScale.bind(p);
  p.drawScale = () => {
    const o = p.o; if (o.compact || p.w >= 560) return ds();
    o.compact = true; ds(); o.compact = false;
    const g = p.g, y0 = p.Y(o.yr[0]), y1 = p.Y(o.yr[1]), x0 = p.X(o.xr[0]), x1 = p.X(o.xr[1]);
    if (o.frame !== false) {
      const fx0 = x0 - 14, fx1 = x1 + 14, fy0 = y1 - 14, fy1 = y0 + 4;
      g.save(); g.fillStyle = 'rgba(0,0,0,0.18)'; g.beginPath(); g.roundRect(fx0, fy0, fx1 - fx0, fy1 - fy0, 10); g.fill(); g.restore();
      p.engrave(() => { g.beginPath(); g.roundRect(fx0, fy0, fx1 - fx0, fy1 - fy0, 10); }, 1, 0.9);
      for (const [sx, sy] of [[fx0 + 10, fy0 + 10], [fx1 - 10, fy0 + 10], [fx0 + 10, fy1 - 10], [fx1 - 10, fy1 - 10]]) p.rivet(sx, sy, 3.2, false);
    }
    g.save(); g.font = '10px "Fragment Mono", monospace'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(160,170,180,0.62)'; g.textAlign = 'center';
    for (let v = Math.ceil((o.xr[0] - 1) * 10) * 10; v <= Math.floor((o.xr[1] - 1) * 10) * 10; v += 10) g.fillText((v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%', p.X(1 + v / 100), y0 + 26);
    g.textAlign = 'right'; for (const v of [-10, -5, 5, 10]) if (v / 100 > o.yr[0] && v / 100 < o.yr[1]) g.fillText((v > 0 ? '+' : '−') + Math.abs(v), x0 - 20 + 6, p.Y(v / 100));
    g.font = '600 10px "Barlow Condensed", sans-serif';
    // the capped-zone labels are drawn after the grooves (capLabels), so no route runs through their letters
    p._caps = [{ text: 'OVER +5%P · TREND CAPPED', color: 'rgba(143,179,255,0.62)', y: (p.Y(o.sat) + y1) / 2 + 3 }, { text: 'UNDER −5%P · DECAY CAPPED', color: 'rgba(255,150,100,0.66)', y: (p.Y(-o.sat) + y0) / 2 + 3 }];
    g.fillStyle = 'rgba(150,160,170,0.55)'; g.textAlign = 'center'; g.fillText('PRICE VS S0 · 00:00 UTC', (x0 + x1) / 2, y0 + 44); g.restore();
  };
  p.extra.unshift(capLabels);
}
/* each capped-zone label on a small dark plate, at the end of its zone that the lit routes and the engraved name leave clear */
function capLabels(g, pl) {
  const caps = pl._caps; pl._caps = null; pl._capBoxes = [];
  if (!caps) return;
  const hot = pl.trace(pl.focus).concat(pl.trace(pl.focus2), pl.livePts());
  const x0 = pl.X(pl.o.xr[0]), x1 = pl.X(pl.o.xr[1]);
  g.save(); g.font = '600 10px "Barlow Condensed", sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
  for (const c of caps) {
    const tw = g.measureText(c.text).width, y = c.y;
    const cost = x => hot.filter(([px, py]) => px > x - 10 && px < x + tw + 10 && py > y - 12 && py < y + 12).length
      + ((pl._avoid || []).some(([ax, ay, bx, by]) => x - 5 < bx && x + tw + 5 > ax && y - 8 < by && y + 7 > ay) ? 1000 : 0);
    const left = x0 + 8, right = x1 - 8 - tw, bx = cost(right) < cost(left) ? right : left;
    g.fillStyle = 'rgba(12,15,18,0.72)'; g.beginPath(); g.roundRect(bx - 5, y - 8, tw + 10, 15, 3); g.fill();
    g.fillStyle = c.color; g.fillText(c.text, bx, y);
    pl._capBoxes.push([bx - 5, y - 8, bx + tw + 5, y + 7]);
  }
  g.restore();
}
/* find the quietest place on a plate for a tag: fewest grooves under it, never on the focus end, the name or a plate label */
function quietSpot(pl, tw, th, tilt = 0) {
  const avoid = (pl._avoid || []).concat(pl._capBoxes || [], (pl.capBoxes || []).map(b => [b.x, b.y, b.x + b.w, b.y + b.h]));
  const key = [pl.w, pl.h, tw, th, tilt, pl.focus && pl.focus.id, avoid.map(b => b.map(Math.round).join(',')).join(';')].join(':'); if (pl._qs && pl._qs.key === key) return pl._qs;
  const x0 = pl.X(pl.o.xr[0]), x1 = pl.X(pl.o.xr[1]), yb = pl.Y(0), yB = pl.Y(pl.o.yr[0]), yT = pl.Y(pl.o.yr[1]);
  const samples = [];
  for (const r of pl.routes) { const wgt = r === pl.focus ? 6 : 1; for (let i = 1; i < r.pts.length; i++) { const a = pl.anchor(r.pts[i - 1]), b = pl.anchor(r.pts[i]), n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6)); for (let k = 0; k <= n; k++) samples.push([lerp(a.x, b.x, k / n), lerp(a.y, b.y, k / n), wgt]); } }
  const e = pl.anchor(pl.focus.pts[pl.focus.pts.length - 1]), pin = { x: pl.X(1), y: yb };
  let best = null;
  // 8px clear of the name and labels, counting the corners a tilted tag lifts above and below its box
  const lift = tw * Math.sin(Math.abs(tilt) * Math.PI / 180) / 2;
  const hit = (x, y, [ax, ay, bx, by]) => x < bx + 8 && x + tw > ax - 8 && y - lift < by + 8 && y + th + lift > ay - 8;
  const spots = [x0 + 6, (x0 + x1) / 2 - tw / 2, x1 - tw - 6].flatMap(x => [yT + 26, yb - th - 40, yb + 40, yB - th - 26].map(y => [x, y]));
  // a spot that only meets the name or a label is also tried just above and just below it
  for (const [x, y] of spots.slice()) for (const b of avoid) if (hit(x, y, b)) spots.push([x, b[1] - 9 - lift - th], [x, b[3] + 9 + lift]);
  for (const [x, y] of spots) {
    if (y < 6 || y + th > pl.h - 6) continue;
    let c = 0; for (const [sx, sy, wgt] of samples) if (sx > x - 8 && sx < x + tw + 8 && sy > y - 8 && sy < y + th + 8) c += wgt;
    if (e.x > x - 16 && e.x < x + tw + 16 && e.y > y - 16 && e.y < y + th + 16) c += 500;
    if (pin.x > x - 30 && pin.x < x + tw + 30 && pin.y > y - 30 && pin.y < y + th + 30) c += 200;
    for (const b of avoid) if (hit(x, y, b)) c += 1000;
    c += Math.hypot(x + tw / 2 - e.x, y + th / 2 - e.y) / 60;
    if (!best || c < best.c) best = { x, y, c };
  }
  pl._qs = Object.assign(best, { key }); return pl._qs;
}
function engraveName(p, name, sub) {
  const ds = p.drawScale.bind(p);
  p.drawScale = () => {
    ds(); const g = p.g, x1 = p.X(p.o.xr[1]), y = p.Y(p.o.yr[1]) + 8, big = p.w < 380 ? 26 : 32;
    g.save(); g.textAlign = 'right'; g.textBaseline = 'top'; g.font = `700 ${big}px "Barlow Semi Condensed", sans-serif`;
    // a cut into the plate: the upper wall in shadow, a faint lit lower lip, and a freshly cut floor of cool metal grey a little
    // lighter than the plate that carries the reading; the floor shades from under the upper wall to the lower lip (same font, size and place)
    const m = g.measureText(name), floor = g.createLinearGradient(0, y - m.actualBoundingBoxAscent, 0, y + m.actualBoundingBoxDescent);
    floor.addColorStop(0, 'rgb(82,87,94)'); floor.addColorStop(1, 'rgb(116,122,130)');
    g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillText(name, x1 - 2, y - 1); g.fillStyle = 'rgba(225,232,238,0.16)'; g.fillText(name, x1 - 2, y + 1.2); g.fillStyle = floor; g.fillText(name, x1 - 2, y);
    p._name = { x1, y, big, nw: g.measureText(name).width }; g.restore();
  };
  // the line under the name reads the chain each frame; drawn after the grooves on a small dark plate, like the zone labels
  p.extra.unshift((g, pl) => {
    const n = pl._name; if (!n) return; const s = typeof sub === 'function' ? sub() : sub, sy = n.y + n.big + 4;
    g.save(); g.textAlign = 'right'; g.textBaseline = 'top'; g.font = '500 10.5px "Fragment Mono", monospace';
    const sw = g.measureText(s).width;
    g.fillStyle = 'rgba(12,15,18,0.72)'; g.beginPath(); g.roundRect(n.x1 - 7 - sw, sy - 3, sw + 10, 16, 3); g.fill();
    g.fillStyle = 'rgba(160,170,180,0.6)'; g.fillText(s, n.x1 - 2, sy); g.restore();
    pl._avoid = [[n.x1 - 8 - Math.max(n.nw, sw), n.y - 4, n.x1 + 4, sy + 14]];
  });
}
function canvasHost(host) {
  const cv = el('canvas'); cv.style.position = 'absolute'; cv.style.inset = '0'; host.appendChild(cv);
  const o = { cv, g: cv.getContext('2d'), w: 10, h: 10, dpr: 1 };
  o.resize = () => { const r = host.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2); o.w = Math.max(10, r.width); o.h = Math.max(10, r.height); o.dpr = dpr; cv.width = Math.round(o.w * dpr); cv.height = Math.round(o.h * dpr); cv.style.width = o.w + 'px'; cv.style.height = o.h + 'px'; };
  o.ro = new ResizeObserver(() => { if (host.isConnected) o.resize(); }); o.ro.observe(host); o.resize(); return o;
}

/* ---------- the week rail: W49 running (stamps S0..S7) over W50 loading; both end on the same 00:00 stamp ---------- */
class WeekRail {
  constructor(host) {
    this.host = host; this.c = canvasHost(host); this.t = 0;
    this.off = Ticker.add(dt => { this.t += RM ? 0 : dt; if (host.isConnected && host.offsetParent !== null) this.draw(); });
  }
  destroy() { this.off(); this.c.ro.disconnect(); }
  X(t) { return this.x0 + (t - RUN_T0) / (7 * DAY) * (this.x1 - this.x0); }
  groove(x0, x1, y, th) {
    const g = this.c.g; g.save(); g.fillStyle = '#06080a'; g.beginPath(); g.roundRect(x0, y - th / 2, x1 - x0, th, th / 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x0 + th / 2, y + th / 2 + 0.5); g.lineTo(x1 - th / 2, y + th / 2 + 0.5); g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.9)'; g.beginPath(); g.moveTo(x0 + th / 2, y - th / 2 + 0.5); g.lineTo(x1 - th / 2, y - th / 2 + 0.5); g.stroke(); g.restore();
  }
  draw() {
    const { g, w, h, dpr } = this.c, nar = w < 640, now = T.now();
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    this.x0 = nar ? 16 : 26; this.x1 = w - (nar ? 22 : 34);
    const x0 = this.x0, x1 = this.x1, xn = clamp(this.X(now), x0, x1);
    const yA = nar ? 52 : 56, yB = nar ? 90 : 96, tA = nar ? 10 : 12, tB = nar ? 7 : 8;
    // six-hour ticks above the running rail
    for (let k = 0; k <= 28; k++) { const x = this.X(RUN_T0 + k * 6 * HOUR), maj = k % 4 === 0, yt = yA - tA / 2 - 5; engraveLine(g, x, yt - (maj ? 9 : 4), x, yt, maj ? 1 : 0.6); }
    this.groove(x0, x1, yA, tA);
    // elapsed part of the week: polished steel, a glint sliding along it
    if (xn > x0 + 4) {
      const gr = g.createLinearGradient(0, yA - tA / 2, 0, yA + tA / 2);
      gr.addColorStop(0, '#5f666d'); gr.addColorStop(0.35, '#e8edf1'); gr.addColorStop(0.55, '#aeb6be'); gr.addColorStop(1, '#3d4349');
      g.fillStyle = gr; g.beginPath(); g.roundRect(x0 + 1.5, yA - tA / 2 + 1.5, xn - x0 - 1.5, tA - 3, (tA - 3) / 2); g.fill();
      const gx = x0 + (xn - x0) * (0.5 + 0.5 * Math.sin(this.t / 2600));
      const sp = g.createRadialGradient(gx, yA, 0, gx, yA, 60); sp.addColorStop(0, 'rgba(255,255,255,0.7)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
      g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = sp; g.beginPath(); g.roundRect(x0 + 1.5, yA - tA / 2 + 1.5, xn - x0 - 1.5, tA - 3, (tA - 3) / 2); g.fill(); g.restore();
    }
    // arrival windows: each stamp has until 02:00
    for (let k = 0; k < 8; k++) { const t = RUN_T0 + k * DAY, xa = this.X(t), xb = this.X(t + 2 * HOUR); g.fillStyle = t + 2 * HOUR < now ? 'rgba(200,208,216,0.3)' : 'rgba(255,106,36,0.85)'; g.fillRect(xa, yA + tA / 2 + 3, Math.max(2, xb - xa), 3); }
    // loading rail
    this.groove(x0, x1, yB, tB);
    if (xn > x0 + 3) {
      g.save(); g.beginPath(); g.roundRect(x0 + 1, yB - tB / 2 + 1, xn - x0 - 1, tB - 2, (tB - 2) / 2); g.clip();
      g.fillStyle = '#e2561a'; g.fillRect(x0, yB - tB / 2, xn - x0, tB / 2); g.fillStyle = '#3768e6'; g.fillRect(x0, yB, xn - x0, tB / 2); g.restore();
    }
    // the joint: S7 of this week is S0 of the next
    const jg = g.createLinearGradient(x1 - 3, 0, x1 + 3, 0); jg.addColorStop(0, '#3d4349'); jg.addColorStop(0.45, '#d9dfe4'); jg.addColorStop(1, '#3d4349');
    g.save(); g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 6; g.fillStyle = jg; g.fillRect(x1 - 2.5, yA, 5, yB - yA); g.restore();
    // stamps
    g.font = `600 ${nar ? 11 : 13}px "Barlow Condensed", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const nextK = Math.floor((now - RUN_T0) / DAY) + 1;
    for (let k = 0; k < 8; k++) {
      const t = RUN_T0 + k * DAY, x = this.X(t), done = t <= now, R = nar ? 5.5 : 7;
      if (done) { g.save(); g.shadowColor = 'rgba(255,190,140,0.55)'; g.shadowBlur = 12; rivet(g, x, yA, R + 1); g.restore(); } else socket(g, x, yA, R);
      if (k === nextK) {
        const fr = (now - (t - DAY)) / DAY, r0 = R + 5;
        g.save(); g.strokeStyle = 'rgba(220,226,232,0.14)'; g.lineWidth = 2; g.beginPath(); g.arc(x, yA, r0, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(240,244,248,0.9)'; g.beginPath(); g.arc(x, yA, r0, -Math.PI / 2, -Math.PI / 2 + fr * Math.PI * 2); g.stroke(); g.restore();
      }
      g.fillStyle = done ? 'rgba(233,237,240,0.95)' : k === nextK ? 'rgba(233,237,240,0.85)' : 'rgba(160,170,180,0.7)';
      g.fillText('S' + k, x, yA - tA / 2 - 22);
      g.fillStyle = 'rgba(140,150,160,0.75)'; g.font = `500 ${nar ? 9.5 : 10.5}px "Fragment Mono", monospace`;
      if (k === 7) g.textAlign = 'right';
      g.fillText(nar ? String(new Date(t).getUTCDate()) : dow(t).toUpperCase() + ' ' + new Date(t).getUTCDate(), k === 7 ? x - 10 : x, yA + tA / 2 + 15);
      g.textAlign = 'center';
      g.font = `600 ${nar ? 11 : 13}px "Barlow Condensed", sans-serif`;
    }
    // the meeting pin at the end of the loading rail
    const pr = nar ? 6.5 : 8;
    g.save(); g.shadowColor = 'rgba(0,0,0,0.75)'; g.shadowBlur = 8; g.shadowOffsetY = 2;
    const col = g.createRadialGradient(x1 - pr * 0.4, yB - pr * 0.5, pr * 0.2, x1, yB, pr * 1.45); col.addColorStop(0, '#80888f'); col.addColorStop(1, '#23272b');
    g.fillStyle = col; g.beginPath(); g.arc(x1, yB, pr * 1.45, 0, Math.PI * 2); g.fill(); g.restore();
    const top = g.createRadialGradient(x1 - pr * 0.35, yB - pr * 0.4, pr * 0.05, x1, yB, pr); top.addColorStop(0, '#ffffff'); top.addColorStop(0.45, '#c3cad1'); top.addColorStop(1, '#5d646b');
    g.fillStyle = top; g.beginPath(); g.arc(x1, yB, pr, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#14171a'; g.beginPath(); g.arc(x1, yB, pr * 0.28, 0, Math.PI * 2); g.fill();
    // now: a needle through both rails, driven by the real clock
    const br = 0.65 + 0.35 * Math.sin(this.t / 600);
    g.save(); g.shadowColor = `rgba(255,255,255,${0.7 * br})`; g.shadowBlur = 10; g.strokeStyle = 'rgba(244,248,252,0.95)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(xn, 18); g.lineTo(xn, yB + tB / 2 + 6); g.stroke();
    g.fillStyle = '#f4f8fc'; g.beginPath(); g.moveTo(xn - 5, 12); g.lineTo(xn + 5, 12); g.lineTo(xn, 19); g.closePath(); g.fill(); g.restore();
    g.font = `500 ${nar ? 10 : 11}px "Fragment Mono", monospace`; g.textBaseline = 'middle';
    const lab = 'NOW ' + clock(now) + ' UTC', lw = g.measureText(lab).width, right = xn + 10 + lw < w - 4;
    g.fillStyle = 'rgba(233,237,240,0.92)'; g.textAlign = right ? 'left' : 'right'; g.fillText(lab, right ? xn + 10 : xn - 10, 13);
  }
}

/* ---------- SAT-500 curve: w_decay against D, with this market's real weeks as points ---------- */
class SatCurve {
  constructor(host) {
    this.host = host; this.c = canvasHost(host); this.t = 0; this.pts = []; this.hl = null; this.sel = null; this.live = false; this.ptr = null; this.ls = {}; this.R = 0.08;
    this.layer = tagLayer(host); this.tag = new Tag(this.layer, '', { dx: 26, dy: -64 }); this.tag.hide(true);
    host.addEventListener('pointermove', e => { const r = this.c.cv.getBoundingClientRect(); this.ptr = { x: e.clientX - r.left, y: e.clientY - r.top }; this.pick(); });
    host.addEventListener('pointerleave', () => { this.ptr = null; if (this.hov) { this.hov = null; this.emit('hover', null); } });
    host.addEventListener('click', () => { if (this.hov) this.emit('pick', this.hov); });
    this.off = Ticker.add(dt => { this.t += RM ? 0 : dt; if (host.isConnected && host.offsetParent !== null) this.draw(); });
  }
  on(ev, f) { (this.ls[ev] = this.ls[ev] || []).push(f); }
  emit(ev, v) { (this.ls[ev] || []).forEach(f => f(v)); }
  destroy() { this.off(); this.c.ro.disconnect(); }
  geo() { const { w, h } = this.c, nar = w < 560; return { x0: nar ? 54 : 64, x1: w - (nar ? 16 : 30), y0: 30, y1: h - (nar ? 48 : 56), nar }; }
  X(D) { const q = this.geo(); return q.x0 + (clamp(D, -this.R, this.R) + this.R) / (2 * this.R) * (q.x1 - q.x0); }
  Y(v) { const q = this.geo(); return q.y0 + (1 - v) * (q.y1 - q.y0); }
  pick() {
    let best = null, bd = 16 * 16;
    if (this.ptr) for (const p of this.pts) { const dx = this.X(p.D) - this.ptr.x, dy = this.Y(p.w) - this.ptr.y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = p.r; } }
    if (best !== this.hov) { this.hov = best; this.host.style.cursor = best ? 'pointer' : ''; this.emit('hover', best); }
  }
  hatch(xa, xb, ya, yb, col) {
    const g = this.c.g; g.save(); g.beginPath(); g.rect(xa, ya, xb - xa, yb - ya); g.clip(); g.strokeStyle = col; g.lineWidth = 1;
    const hh = yb - ya; for (let k = -hh; k < xb - xa; k += 9) { g.beginPath(); g.moveTo(xa + k, yb); g.lineTo(xa + k + hh, ya); g.stroke(); } g.restore();
  }
  draw() {
    const { g, w, h, dpr } = this.c, q = this.geo(), R = this.R;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.drawImage(Metal.get(w, h, dpr, 23), 0, 0, w, h);
    const lx = this.ptr ? this.ptr.x : w * (0.5 + 0.32 * Math.sin(this.t / 9000));
    const sh = g.createLinearGradient(lx - 240, 0, lx + 240, 0); sh.addColorStop(0, 'rgba(230,236,242,0)'); sh.addColorStop(0.5, `rgba(230,236,242,${this.ptr ? 0.08 : 0.05})`); sh.addColorStop(1, 'rgba(230,236,242,0)');
    g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = sh; g.fillRect(0, 0, w, h); g.restore();
    const xm = this.X(-0.05), xp = this.X(0.05);
    this.hatch(q.x0, xm, q.y0, q.y1, 'rgba(91,143,255,0.08)'); this.hatch(xp, q.x1, q.y0, q.y1, 'rgba(255,106,36,0.09)');
    g.font = `600 ${q.nar ? 9.5 : 10.5}px "Barlow Condensed", sans-serif`; g.textBaseline = 'middle';
    g.textAlign = 'center'; const ym = this.Y(0.5);
    g.fillStyle = 'rgba(143,179,255,0.75)'; g.fillText('TREND', (q.x0 + xm) / 2, ym - 8); g.fillText('TAKES ALL', (q.x0 + xm) / 2, ym + 7);
    g.fillStyle = 'rgba(255,150,100,0.8)'; g.fillText('DECAY', (xp + q.x1) / 2, ym - 8); g.fillText('TAKES ALL', (xp + q.x1) / 2, ym + 7);
    // scale
    g.font = `${q.nar ? 9.5 : 10.5}px "Fragment Mono", monospace`;
    for (let p = -8; p <= 8; p++) {
      const x = this.X(p / 100), maj = p % 2 === 0; engraveLine(g, x, q.y1 + 6, x, q.y1 + 6 + (maj ? 9 : 4), maj ? 1 : 0.6);
      if (maj && (!q.nar || p % 4 === 0)) { g.fillStyle = 'rgba(160,170,180,0.66)'; g.textAlign = 'center'; g.fillText((p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p), x, q.y1 + 25); }
    }
    for (const v of [0, 0.25, 0.5, 0.75, 1]) { const y = this.Y(v); engraveLine(g, q.x0 - 14, y, q.x0 - 6, y, 1); g.fillStyle = 'rgba(160,170,180,0.62)'; g.textAlign = 'right'; g.fillText(String(v * 200), q.x0 - 18, y); }
    g.save(); g.setLineDash([2, 6]); g.strokeStyle = 'rgba(220,226,232,0.2)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(this.X(0), q.y0); g.lineTo(this.X(0), q.y1); g.moveTo(q.x0, this.Y(0.5)); g.lineTo(q.x1, this.Y(0.5)); g.stroke(); g.restore();
    g.save(); g.fillStyle = 'rgba(150,160,170,0.6)'; g.font = `600 ${q.nar ? 9.5 : 10.5}px "Barlow Condensed", sans-serif`; g.textAlign = 'center';
    g.fillText('D = 3× ENDPOINTS − 3× RESET DAILY (%P)', (q.x0 + q.x1) / 2, q.y1 + 42);
    g.translate(q.nar ? 11 : 16, (q.y0 + q.y1) / 2); g.rotate(-Math.PI / 2); g.fillText('DECAY GETS, OF 200', 0, 0); g.restore();
    // the curve, three passes like a lit groove
    const segs = [[-R, 0, -0.05, 0, '61,123,255'], [-0.05, 0, 0.05, 1, null], [0.05, 1, R, 1, '255,77,0']];
    for (let pass = 0; pass < 3; pass++) for (const [da, va, db, vb, c] of segs) {
      const xa = this.X(da), ya = this.Y(va), xb = this.X(db), yb = this.Y(vb);
      let st; if (c) st = c; else { const gr = g.createLinearGradient(xa, 0, xb, 0); const a = pass === 0 ? 0.55 : 0.95; gr.addColorStop(0, `rgba(${pass === 2 ? '215,228,255' : '91,143,255'},${a})`); gr.addColorStop(0.5, `rgba(${pass === 2 ? '245,247,250' : '205,212,220'},${a})`); gr.addColorStop(1, `rgba(${pass === 2 ? '255,226,205' : '255,106,36'},${a})`); st = gr; }
      g.save(); g.lineCap = 'round';
      if (pass === 0) { g.shadowColor = c ? `rgba(${c},1)` : 'rgba(230,235,240,0.8)'; g.shadowBlur = 22; g.lineWidth = 7; g.strokeStyle = c ? `rgba(${c},0.5)` : st; }
      if (pass === 1) { g.lineWidth = 3; g.strokeStyle = c ? `rgba(${c === '61,123,255' ? '120,165,255' : '255,150,90'},0.95)` : st; }
      if (pass === 2) { g.lineWidth = 1.2; g.strokeStyle = c ? `rgba(${c === '61,123,255' ? '215,228,255' : '255,226,205'},0.95)` : st; }
      g.beginPath(); g.moveTo(xa, ya); g.lineTo(xb, yb); g.stroke(); g.restore();
    }
    // a slow light runs along the curve: the rule itself, at rest
    if (!RM) { const f = (this.t % 7000) / 7000, D = -R + f * 2 * R, x = this.X(D), y = this.Y(DC.split(D)), c = D < 0 ? '150,190,255' : '255,190,140';
      const gr = g.createRadialGradient(x, y, 0, x, y, 22); gr.addColorStop(0, `rgba(${c},0.8)`); gr.addColorStop(1, `rgba(${c},0)`);
      g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.beginPath(); g.arc(x, y, 22, 0, Math.PI * 2); g.fill(); g.restore(); }
    // weeks
    for (const p of this.pts) {
      const x = this.X(p.D), y = this.Y(p.w), on = p.r === this.hl || p.r === this.hov, sel = p.r === this.sel, over = Math.abs(p.D) > R;
      const c = p.D > 0 ? '255,120,60' : p.D < 0 ? '120,165,255' : '220,226,232';
      if (on || sel) { g.save(); g.strokeStyle = `rgba(${c},0.95)`; g.lineWidth = 1.6; g.beginPath(); g.arc(x, y, on ? 11 : 9, 0, Math.PI * 2); g.stroke(); g.restore(); }
      g.save(); g.shadowColor = `rgba(${c},0.9)`; g.shadowBlur = 10; rivet(g, x, y, on ? 5.5 : 4.2); g.restore();
      if (over) { const dir = Math.sign(p.D), ax = x + dir * 12; g.save(); g.strokeStyle = `rgba(${c},0.95)`; g.lineWidth = 1.6; g.beginPath(); g.moveTo(ax - dir * 4, y - 5); g.lineTo(ax, y); g.lineTo(ax - dir * 4, y + 5); g.stroke();
        g.font = '11px "Fragment Mono", monospace'; g.textAlign = dir > 0 ? 'right' : 'left';
        // the value sits on a small dark plate, so the lit curve never runs through its sign
        const s = F.pp(p.D), tw = g.measureText(s).width, tx = x - dir * 10, ty = y + (p.w > 0.5 ? 18 : -18);
        g.fillStyle = 'rgba(12,15,18,0.72)'; g.beginPath(); g.roundRect(dir > 0 ? tx - tw - 4 : tx - 4, ty - 8, tw + 8, 15, 3); g.fill();
        g.fillStyle = `rgba(${c},0.95)`; g.fillText(s, tx, ty); g.restore(); }
    }
    if (this.live) {
      // this week's point at its live gap: unsettled until S7, so it pulses on the rule instead of sitting as a rivet
      const lv = this.live, x = this.X(clamp(lv.D, -R, R)), y = this.Y(lv.w), br = 0.5 + 0.5 * Math.sin(this.t / 520);
      const c = lv.D > 1e-9 ? '255,150,100' : lv.D < -1e-9 ? '143,179,255' : '240,246,255';
      g.save(); g.strokeStyle = `rgba(${c},${0.35 + 0.5 * br})`; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 9 + 5 * br, 0, Math.PI * 2); g.stroke(); g.restore();
      g.save(); g.globalCompositeOperation = 'lighter'; const gr = g.createRadialGradient(x, y, 0, x, y, 16); gr.addColorStop(0, `rgba(240,246,255,${0.8 * br})`); gr.addColorStop(1, 'rgba(240,246,255,0)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, 16, 0, Math.PI * 2); g.fill(); g.restore();
      // the label reads below-right of the rising rule, or above-left when flipped left, on a dark plate so the lit curve never crosses its letters
      const text = (q.nar ? lv.short : lv.label) || ''; g.font = '11px "Fragment Mono", monospace';
      const tw = g.measureText(text).width, fitsR = x + 16 + tw <= q.x1, fitsL = x - 16 - tw >= q.x0;
      const lx = fitsR ? x + 16 : fitsL ? x - 16 - tw : clamp(x + 16, q.x0, q.x1 - tw);
      const onLeft = !fitsR && fitsL;
      const ty = onLeft ? (y - 20 >= q.y0 + 16 ? y - 20 : y + 30) : (y + 30 <= q.y1 - 4 ? y + 30 : y - 20);
      g.save(); g.fillStyle = 'rgba(12,15,18,0.72)'; g.beginPath(); g.roundRect(lx - 5, ty - 11, tw + 10, 16, 3); g.fill();
      g.fillStyle = 'rgba(240,246,255,0.92)'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText(text, lx, ty); g.restore();
    }
    // read any gap off the rule
    if (this.ptr && !this.hov && this.ptr.x > q.x0 && this.ptr.x < q.x1 && this.ptr.y > q.y0 - 10 && this.ptr.y < q.y1 + 10) {
      const D = (this.ptr.x - q.x0) / (q.x1 - q.x0) * 2 * R - R, v = DC.split(D), y = this.Y(v), pay = DC.payout(D);
      g.save(); g.strokeStyle = 'rgba(235,240,245,0.3)'; g.setLineDash([1, 4]); g.beginPath(); g.moveTo(this.ptr.x, q.y0); g.lineTo(this.ptr.x, q.y1); g.stroke(); g.setLineDash([]);
      rivet(g, this.ptr.x, y, 3.5);
      const tx = `D ${F.pp(D)} → DECAY ${pay.decay.toFixed(2)} · TREND ${pay.trend.toFixed(2)}`;
      g.font = '11px "Fragment Mono", monospace'; const tw = g.measureText(tx).width + 16, bx = clamp(this.ptr.x + 12, q.x0, q.x1 - tw), by = clamp(y + (v > 0.5 ? 14 : -36), q.y0, q.y1 - 22);
      g.fillStyle = 'rgba(12,14,16,0.85)'; g.strokeStyle = 'rgba(200,208,216,0.25)'; g.beginPath(); g.roundRect(bx, by, tw, 22, 3); g.fill(); g.stroke();
      g.fillStyle = D > 0 ? '#ffb38a' : D < 0 ? '#b7ceff' : '#e9edf0'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(tx, bx + 8, by + 11); g.restore();
    }
    // tag on the hovered (or linked) week
    const tr = this.hov || this.hl;
    if (tr) { const p = this.pts.find(x => x.r === tr); if (p) { this.tag.set(weekTag(tr)); this.tag.node.className = 'tag tone-' + (p.D > 0 ? 'heat' : 'cool'); this.tag.hide(false); const x = this.X(p.D), y = this.Y(p.w); this.tag.o.dx = x > w * 0.55 ? -(this.tag.node.offsetWidth + 24) : 24; this.tag.o.dy = p.w > 0.5 ? 70 : -70; this.tag.place(x, y); } }
    else this.tag.hide(true);
  }
}

/* =================================================================== */
/* Epochs: the frame of plates                                          */
/* =================================================================== */
PAGES.epochs = {
  title: 'Epochs',
  mount(root) {
    const fl = FLAGSHIP.map(n => MK[n]), rest = MARKETS.filter(m => !m.flagship);
    const flDom = domain(fl.flatMap(m => routesAt(m)));
    const W49 = T.wk(RUN_T0), W50 = T.wk(LOAD_T0);
    const bay = (m, i) => {
      const runs = runsAt(m), ty = tally(runs), cur = m.cur;
      const run = () => Adapter.running(m), pool = () => poolAt(m);
      const week = () => Adapter.currentWeek(m, run()?.t0);
      return `<article class="eps-bay" data-i="${i}">
        <a class="plate eps-plate" href="#epoch-${m.slug}" aria-label="${m.label} plate"></a>
        <div class="eps-np">
          <div class="eps-np-h"><div class="eps-name"><b>${m.label}</b><span class="mono">${m.name} · 3×</span></div><span class="eps-seed mono"${pool().seeded ? '' : ' hidden'}>HOUSE-SEEDED</span></div>
          <dl class="eps-dl">
            <div><dt>${Adapter.value(() =>T.wk(week().t0) + ' ' + Adapter.phase(run(), 'no epoch yet'))}</dt><dd class="mono"><span>${Adapter.value(() => 'S0 ' + F.px(week().S0))}</span><i>→</i><span>${Adapter.value(() => 'now ' + F.px(cur.now))}</span><em class="${week().S0 > cur.now ? 'decay' : 'trend'}">${Adapter.value(() => {const {S0} = week(); return S0 ? F.pct(cur.now / S0 - 1) : '—';})}</em></dd></div>${estRow(m)}
            <div><dt>${Adapter.value(() => W50 + (Adapter.loading(m) ? ' loading' : ' next'))}</dt><dd class="eps-pool mono"><span class="decay">${Adapter.value(() => F.int(pool().vD))}</span>${splitBar(pool().split)}<span class="trend">${Adapter.value(() => F.int(pool().vT))}</span></dd></div>
            <div><dt>Record</dt><dd class="eps-rec">${notchStrip(runs)}<span class="mono"><span class="decay">${ty.d}</span> : <span class="trend">${ty.t}</span></span></dd></div>
          </dl>
          <div class="eps-cta"><div class="splitbtn"><a class="sd" href="#epoch-${m.slug}" data-side="decay">DECAY</a><div class="sm"><b>Load ${W50}</b><span>USDC · 3×</span></div><a class="st" href="#epoch-${m.slug}" data-side="trend">TREND</a></div></div>
        </div>
      </article>`;
    };
    const card = m => {
      const runs = runsAt(m), ty = tally(runs), lw = runs[runs.length - 1], D = lw?.run.D;
      return `<article class="eps-card" data-market="${m.slug}">
        <a class="plate eps-cplate" href="#epoch-${m.slug}" aria-label="${m.label} plate"></a>
        <div class="eps-cb">
          <div class="eps-ch"><a href="#epoch-${m.slug}"><b>${Adapter.value(() => m.label)}</b></a><span class="mono">${Adapter.value(() => m.name)}</span></div>
          <div class="eps-cl mono">${lw ? `${T.wk(lw.t0)} <span class="${sideOf(D)}">D ${F.pp(D)}</span>` : 'No recorded weeks.'}</div>
          <div class="eps-cl mono">${lw ? payLine(D) : '—'}</div>
          <div class="eps-rec">${notchStrip(runs)}<span class="mono"><span class="decay">${ty.d}</span> : <span class="trend">${ty.t}</span></span></div>
          <div class="eps-cf"><span class="mono">${Adapter.value(() => { const L = TxUI.lev(m); return Adapter.phase(Adapter.running(m, L) || Adapter.loading(m, L)); })}</span>${TxUI.cardLink(m)}</div>
        </div>
      </article>`;
    };
    root.innerHTML = `
    <section class="eps-hero">
      <div class="eps-head">
        <div class="label">${Adapter.value(() => `Epochs · ${W49} ${fl.some(m => Adapter.running(m)) ? 'running' : 'this week'} · ${W50} ${fl.some(m => Adapter.loading(m)) ? 'loading' : 'next'}`)}</div>
        <h1 class="engr">Pick a plate for next week.</h1>
        <p>${Adapter.value(() => fl.every(m => Adapter.pool(Adapter.running(m)).seeded)
          ? fl.map(m => m.label).join(', ').replace(/, ([^,]*)$/, ' and $1') + ' run ' + T.wk(RUN_T0) + ' at 3× on a house seed. Deposits for ' + T.wk(LOAD_T0) + ' meet at the same midnight stamp that closes this week.'
          : Adapter.deployed() ? 'See the recorded pools and stamp status for each market.' : 'Contracts are not deployed.')}</p>
      </div>
      <div class="eps-frame" id="eps-frame">
        <i class="eps-screw" style="left:9px;top:9px"></i><i class="eps-screw" style="right:9px;top:9px"></i><i class="eps-screw" style="left:9px;bottom:9px"></i><i class="eps-screw" style="right:9px;bottom:9px"></i>
        <div class="eps-cross" id="eps-cross">
          <div class="eps-cr"><div><span class="label">${Adapter.value(() => `${W49} · ${fl.some(m => Adapter.running(m)) ? 'running' : 'this week'}`)}</span><span class="mono">${T.dShort(RUN_T0)} 00:00 → ${T.dShort(LOAD_T0)} 00:00 UTC</span></div><div class="mono eps-cd">next stamp <b id="eps-nk">S1</b> in <b id="eps-next">--:--:--</b></div></div>
          <div class="eps-rail" id="eps-rail"></div>
          <div class="eps-cr"><div><span class="label">${Adapter.value(() => `${W50} · ${fl.some(m => Adapter.loading(m)) ? 'loading' : 'next'}`)}</span><span class="mono">deposits meet at ${T.dShort(LOAD_T0)} 00:00 UTC, the ${W49} S7 stamp</span></div><div class="mono eps-cd">in <b id="eps-meet">--</b></div></div>
        </div>
        <div class="eps-bays" id="eps-bays">${fl.map(bay).join('')}</div>
      </div>
    </section>
    <section class="sec eps-rack" id="eps-rack">
      <div class="wrap">
        <div class="sec-h"><div class="label">${rest.length} more markets</div><h2 class="engr">${rest.length === 7 && rest.every(m => !Adapter.market(m)) ? 'Seven more plates are waiting for a bond.' : rest.length + ' more plates.'}</h2>
        <p>Each one already has a record from Hyperliquid's 00:00 UTC prices. A bond opens it for one week, or lists it permanently so anyone can open each new week, stamped the same way as the three above.</p></div>
        <div class="eps-grid" id="eps-grid">${rest.map(card).join('')}
          <article class="eps-bond" id="eps-bond">
            <div class="label">Open a plate</div>
            <h3>Any verified oracle index.</h3>
            <p>Pick the asset and 2×, 3× or 5×. The bond opens it for anyone to load.</p>
            <pre class="mono"><span class="k">createMarket</span>(index, L, permanent)
<span class="c">bond</span>   ${F.int(bond())} $DECAY<span class="usd-est">${Adapter.value(() => usdOf(bond()))}</span></pre>
            <ul><li>Comes back once the week settles, voids or goes unmatched.</li><li>Burns if the market is listed permanently.</li></ul>
            <a class="eps-bond-go" href="#token">Get $DECAY →</a>${Adapter.links().swapDecay ? `<div class="ob-links mono">${obLink(Adapter.links().swapDecay, 'Swap on Uniswap')}</div>` : ''}
          </article>
        </div>
      </div>
    </section>${footer()}`;

    this.off = [];
    const rail = new WeekRail($('#eps-rail')); this.off.push(() => rail.destroy());
    const bays = [];
    $$('.eps-bay', root).forEach((b, i) => {
      b._est = estRow(fl[i]);
      const m = fl[i], host = $('.eps-plate', b);
      const p = new Plate(host, { xr: flDom.xr, yr: flDom.yr, padL: 40, padR: 26, padT: 30, padB: 50, payScale: false, ghostAlpha: 0.85, reveal: true, metalSeed: 5 + i * 6 });
      // the engraving names this plate's epoch as the chain holds it: running, else loading, else none this week
      adaptScale(p); engraveName(p, m.label, () => { const ep = Adapter.running(m) || Adapter.loading(m);
        return '3× · ' + (ep ? T.wk(ep.t0) + ' ' + Adapter.phase(ep) : T.wk(Adapter.currentWeek(m).t0) + ' no epoch yet').toUpperCase(); });
      const rs = routesAt(m); p.setRoutes(rs); p.focus = rs[rs.length - 1]; p.live = livePath(m); p.t = -i * 420; bays[i] = p;
      const fw = p.focus.w, D = fw.run.D;
      const tg = new Tag(tagLayer(host), `<div class="t-code">${T.wk(fw.t0)} · ${T.range(fw.t0)}</div><div class="t-big ${sideOf(D)}">D ${F.pp(D)}</div><div class="t-sub">${payLine(D)}</div>`, { tone: D > 0 ? 'heat' : 'cool', tilt: i % 2 ? 1.2 : -1.2 });
      tg.node.classList.add('eps-tag');
      // the tag hangs in the quiet corner across from where last week ended
      p.extra.push((g, pl) => {
        const e = pl.focus.pts[pl.focus.pts.length - 1], a = pl.anchor(e), tw = tg.node.offsetWidth, th = tg.node.offsetHeight, vis = RM || pl.t > 2900;
        tg.node.style.opacity = vis ? 1 : 0; tg.cord.style.opacity = vis ? 1 : 0;
        const q = quietSpot(pl, tw, th, tg.o.tilt);
        tg.o.dx = q.x - a.x; tg.o.dy = q.y + th / 2 - a.y; tg.place(a.x, a.y);
      });
    });
    const fitCard = (c, i, m) => {
      // a thumbnail scaled to its own record, so each plate shows its own shape
      const host = $('.eps-cplate', c), rr = routesAt(m);
      let sx = 0.04, sy = 0.012; for (const r of rr) for (const q of r.pts) { sx = Math.max(sx, Math.abs(q.x - 1)); sy = Math.max(sy, Math.abs(q.y)); }
      const p = new Plate(host, { xr: [1 - sx * 1.12, 1 + sx * 1.12], yr: [-sy * 1.25, sy * 1.25], inner: 0, rails: false, compact: true, padL: 14, padR: 14, padT: 14, padB: 16, payScale: false, ghostAlpha: 1.7, metalSeed: 31 + i * 3 });
      const rs = routesAt(m); p.setRoutes(rs); p.focus = rs[rs.length - 1];
      // this week's point is part of the shape too: the scale widens to hold it inside the plate
      const live = () => { p.live = livePath(m); const q = p.live ? p.live.pts : [];
        const s = Math.max(sx, ...q.map(v => Math.abs(v.x - 1))) * 1.12, t = Math.max(sy, ...q.map(v => Math.abs(v.y))) * 1.25; p.o.xr = [1 - s, 1 + s]; p.o.yr = [-t, t]; };
      live(); this.off.push(Adapter.on(live));
    };
    $$('.eps-card', root).forEach((c, i) => fitCard(c, i, rest[i]));
    this.off.push(Adapter.on(() => {
      fl.forEach((m, i) => {
        const node = $('.eps-bay[data-i="' + i + '"]', root);
        $('.eps-seed', node).hidden = !poolAt(m).seeded;
        const split = poolAt(m).split;
        $('.s-d', node).style.flex = split; $('.s-t', node).style.flex = 1 - split;
        // the plate's live path and the live mark line follow every read
        if (bays[i]) bays[i].live = livePath(m);
        const est = estRow(m), row = $('.eps-live', node);
        if (est !== node._est) { if (row) row.remove(); if (est) $('.eps-dl > div', node).insertAdjacentHTML('afterend', est); node._est = est; }
      });
      const more = MARKETS.filter(m => !m.flagship);
      for (const [i, market] of more.entries()) {
        if ($('.eps-card[data-market="' + market.slug + '"]', root)) continue;
        $('#eps-bond').insertAdjacentHTML('beforebegin', card(market));
        fitCard($('#eps-bond').previousElementSibling, i, market);
      }
    }));
    $$('.eps-cta a', root).forEach(a => a.addEventListener('click', () => putSide(a.dataset.side)));
    this.off.push(Ticker.add(() => {
      const now = T.now(), k = Math.floor((now - RUN_T0) / DAY) + 1;
      const a = $('#eps-next'), b = $('#eps-meet'), c = $('#eps-nk');
      if (a) a.textContent = T.hms(RUN_T0 + k * DAY - now); if (c) c.textContent = 'S' + k; if (b) b.textContent = T.hms(LOAD_T0 - now);
    }));
  },
  unmount() { (this.off || []).forEach(f => f()); this.off = []; },
  tour() {
    const seed = Adapter.pool(Adapter.running(MK[FLAGSHIP[0]]));
    return [
      { sel: '#eps-cross', t: 'One clock for every plate', d: `The week started ${T.day(RUN_T0)} 00:00 UTC. A price is stamped every midnight and each stamp has until 02:00 to arrive. The last stamp of this week is the first stamp of the next.` },
      { sel: '.eps-bay[data-i="0"] .eps-plate', t: 'A plate per market', d: 'Every groove is one real week of this market, pinned at the same start. The lit groove is last week and its tag shows where the rule sends the pool.' },
      { sel: '.eps-bay[data-i="0"] .eps-dl', t: 'Running and loading', d: seed.seeded
        ? `This week's pools hold ${F.int(seed.vD)} / ${F.int(seed.vT)}, with the house on both sides, labeled HOUSE-SEEDED on chain. Deposits for next week meet at the closing stamp.`
        : 'Deposits for next week meet at the closing stamp.' },
      { sel: '.eps-bay[data-i="0"] .eps-rec', t: 'The record', d: 'One notch per week. A notch below the line went to DECAY, above it to TREND. The longer the notch, the more one-sided the split.' },
      { sel: '#eps-grid', t: `${MARKETS.filter(m => !m.flagship).length} more plates`, d: 'These markets have the same kind of record. A bond opens any of them.' },
      { sel: '#eps-bond', t: 'Open one', d: `Post a ${F.int(bond())} $DECAY bond with createMarket. A single run gets it back after its week. A permanent listing burns it.` },
    ];
  }
};

/* =================================================================== */
/* Epoch: one market                                                    */
/* =================================================================== */
PAGES.epoch = {
  title: 'Epoch',
  mount(root, arg) {
    // #epoch-<slug> or #epoch-<slug>/<week>: the week a link names is pinned on the plate
    const [slug, wkTok] = (arg || '').split('/');
    const m = bySlug(slug || '') || MK[FLAGSHIP[0]];
    this.title = m.label + ' epoch'; this.slug = m.slug;
    let L = Adapter.market(m)?.leverage || DATA.epochs.markets.find(row => row.index === m.idx0807)?.leverage || 3;
    const open = Boolean(Adapter.market(m, L)), W49 = T.wk(RUN_T0), W50 = T.wk(LOAD_T0);
    const actualEpoch = () => Adapter.displayEpoch(m, L);
    const loading = () => Adapter.loading(m, L);
    // this week's static receipt (/r/<slug>-<yyyy>-w<ww>/), linked only when the build made one for a flagship 3× epoch
    const receiptLink = () => {
      const ep = actualEpoch();
      if (!m.flagship || L !== 3 || !ep || !['RUNNING', 'SETTLED', 'VOIDED'].includes(ep.phase)) return '';
      const wk = T.wkKey(ep.t0), id = m.slug + '-' + wk.toLowerCase();
      return (SITE_CONFIG.receipts || []).includes(id) ? `<a class="ep-rcpt" href="/r/${id}/">${wk} receipt →</a>` : '';
    };
    const showReceipt = () => { const n = $('#ep-rcpt', root), h = receiptLink(); if (n && n.innerHTML !== h) n.innerHTML = h; };
    const panel = TxUI.panelMode(m, L);
    let side = panel === 'load' ? getSide() : null, amt = 50;
    const currentPool = () => Adapter.pool(loading());
    Wallet.context = actualEpoch()?.epochId ?? loading()?.epochId ?? null;
    let runs = runsAt(m, L), routes = routesAt(m, L), dom = domain(routes);
    const idx = m.idx0807 != null ? m.idx0807 : 'index';

    const loadPanel = panel === 'next' ? TxUI.nextPanel(m, L) : panel === 'load' ? `
      <div class="ep-lh"><div><span class="label">Load ${W50}</span><b class="mono" id="ep-meet">--</b></div></div>
      <p class="ep-lsub">Deposits from 1 USDC, no $DECAY required. Both sides meet at ${T.dShort(LOAD_T0)} 00:00 UTC.</p>
      <div class="ep-side" id="ep-side" role="radiogroup" aria-label="Side">
        <button class="sd" data-side="decay" role="radio">DECAY<small>pays when the week chops</small></button>
        <button class="st" data-side="trend" role="radio">TREND<small>pays when the week runs</small></button>
      </div>
      <div class="ep-amt"><label class="label" for="ep-amt">Amount</label><div class="ep-in"><input id="ep-amt" inputmode="decimal" autocomplete="off" value="${amt}"><span>USDC</span></div>
        <div class="ep-pre">${[10, 50, 100, 250].map(v => `<button data-v="${v}">${F.int(v)}</button>`).join('')}</div></div>
      <div class="ep-gauge" id="ep-gauge"></div>
      <dl class="ep-out" id="ep-out"></dl>
      <p class="ep-prio" id="ep-prio"></p>
      <button class="ep-go" id="ep-go">Connect to load</button>
      <div class="ob-links mono" id="ep-ob"><span>Need Elysium USDC?</span><span class="ob-br" aria-hidden="true"></span>${obLink(Adapter.links().bridge, 'Bridge')}<i>·</i>${obLink(Adapter.links().swapUsdc, 'Swap on Uniswap')}</div>` : `
      <div class="ep-lh"><div><span class="label">Open ${m.label}</span><b>${Adapter.market(m, L) ? 'No epoch loading' : 'No epoch yet'}</b></div></div>
      <p class="ep-lsub">Anyone can open this market with a bond, for one week or permanently.</p>
      <div class="ep-amt"><span class="label">Leverage</span><div class="ep-lev" id="ep-lev" role="radiogroup" aria-label="Leverage">${LEVS.map(l => `<button data-l="${l}" role="radio" class="${l === L ? 'on' : ''}">${l}×</button>`).join('')}</div>
        <p class="fine ep-levnote">The plate, the curve and the record on this page follow the leverage you pick.</p></div>
      <pre class="ep-code mono" id="ep-code"></pre>
      <dl class="ep-out ep-bondout">
        <div><dt>Bond</dt><dd class="mono">${F.int(bond())} $DECAY<span class="usd-est">${Adapter.value(() => usdOf(bond()))}</span></dd></div>
        <div><dt>Comes back</dt><dd>after a single run</dd></div>
        <div><dt>Burns</dt><dd>on a permanent listing</dd></div>
        <div><dt>Stamps</dt><dd class="mono">0x0807 · oraclePx(${idx})</dd></div>
      </dl>
      <button class="ep-go" id="ep-go">Connect to open</button>
      <div class="ob-links mono" id="ep-ob">${Adapter.links().swapDecay ? `${obLink(Adapter.links().swapDecay, 'Swap $DECAY on Uniswap')}<i>·</i>${obLink(Adapter.links().dexscreener, 'DexScreener')}<span class="ob-br" aria-hidden="true"></span>` : ''}<a href="#token">How bonds work →</a></div>`;

    const railCells = () => [0, 1, 2, 3, 4, 5, 6, 7].map(k => { const t = (actualEpoch()?.t0 ?? RUN_T0) + k * DAY;
      const head = `<span class="ep-sock"><svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/></svg></span><b>S${k}</b><time class="mono">${dow(t)} ${T.dShort(t)} · 00:00</time>`;
      if (!open) return `<li class="off">${head}<em class="mono">—</em></li>`;
      // an open market with no epoch in this week: nothing is stamped here, and nothing waits or arrives
      if (!actualEpoch()) return t === loading()?.t0 ? `<li class="first">${head}<em class="mono">first stamp</em><small class="mono">${T.wk(t)} S0</small></li>`
        : `<li class="none">${head}<em class="mono">—</em><small class="mono">no epoch yet</small></li>`;
      const price = Adapter.stamp(m, actualEpoch(), k);
      if (price !== null) return `<li class="done">${head}<em class="mono">${F.px(price)}</em><small class="mono">stamped 00:00 UTC</small></li>`;
      const missed = TxUI.missed(actualEpoch(), k);
      if (missed) return `<li class="miss" data-miss="${k}">${head}${missed}</li>`;
      const voided = actualEpoch()?.phase === 'VOIDED', late = Date.now() > t + 2 * HOUR;
      return `<li data-k="${k}">${head}<em class="mono">${voided ? (late ? 'missed' : '—') : 'pending'}</em><small class="mono">${voided ? (late ? '02:00 passed' : 'week voided') : 'arrives by 02:00'}</small></li>`; }).join('');

    const stampHead = () => {
      const lab = `${T.wk(RUN_T0)} · ${T.range(RUN_T0)}`;
      if (!open) return [lab, 'Stamps start when it opens.', `${m.label} has no epoch this week. Once a bond opens it, a price is stamped at 00:00 UTC every day, the same way as the running plates.`];
      if (actualEpoch()) return [lab, 'This week, one stamp a day.', 'A stamp lands at 00:00 UTC each day and has until 02:00 to reach Elysium. If one misses it, anyone can void the week and every deposit comes back.'];
      const ld = loading();
      return ld ? [lab, `Stamps start when ${T.wk(ld.t0)} opens.`, `${m.label} has no epoch this week. ${T.wk(ld.t0)} is loading, and its first stamp is ${T.dShort(ld.t0)} 00:00 UTC. From then a price is stamped at 00:00 UTC every day and has until 02:00 to reach Elysium.`]
        : [lab, 'Stamps start when the next epoch opens.', `${m.label} has no epoch this week. Once its next epoch opens, a price is stamped at 00:00 UTC every day, the same way as the running plates.`];
    };
    const [sLab, sHead, sText] = stampHead();
    root.innerHTML = `
    <section class="ep-top">
      <div class="ep-head">
        <div class="ep-nav"><a class="ep-back" href="#epochs">← All epochs</a><span id="ep-rcpt">${receiptLink()}</span></div>
        <div class="label">${Adapter.value(() => `${m.name} · ${m.kind}${m.idx0807 != null ? ' · oracle index ' + m.idx0807 : ''} · ${Adapter.pool(actualEpoch()).seeded ? 'HOUSE-SEEDED' : Adapter.phase(actualEpoch() || loading(), 'no epoch yet')}`)}</div>
        <h1 class="engr" id="ep-h">${m.label} <span id="ep-hl">at ${L}×</span></h1>
        <p id="ep-line"></p>
      </div>
      <div class="ep-asm">
        <i class="eps-screw" style="left:9px;top:9px"></i><i class="eps-screw" style="right:9px;top:9px"></i><i class="eps-screw" style="left:9px;bottom:9px"></i><i class="eps-screw" style="right:9px;bottom:9px"></i>
        <div class="plate ep-plate" id="ep-plate"></div>
        <aside class="ep-load ${panel === 'load' ? '' : panel === 'next' ? 'ep-bond ep-next' : 'ep-bond'}" id="ep-load">${loadPanel}</aside>
      </div>
    </section>

    <section class="ep-sec" id="ep-stamps">
      <div class="wrap">
        <div class="ep-sh"><div><div class="label" id="ep-st-l">${sLab}</div><h2 class="engr" id="ep-st-h">${sHead}</h2></div>
        <p id="ep-st-p">${sText}</p></div>
        <div class="ep-rail ${open ? '' : 'off'}" id="ep-rail"><div class="ep-groove"><i></i></div><ol>${railCells()}</ol></div>
        <div class="ep-path mono"><span>HyperEVM 0x0807 · oraclePx(${idx})</span><i>→</i><span>RelayOracle · first read 00:00–00:10</span><i>→</i><span>Elysium inbox 0xce59…2cff</span><i>→</i><span>DecayVault · recordStep(index, day, px)</span></div>
      </div>
    </section>

    <section class="ep-sec" id="ep-sat">
      <div class="wrap">
        <div class="ep-sh"><div><div class="label">SAT-500 · w = clamp(0.5 + D / 0.10, 0, 1)</div><h2 class="engr">How a gap becomes a split.</h2></div>
        <p>Every 1%p of gap moves 20 of the 200 to one side. At 5%p one side takes the whole pool. Each dot is a real week of ${m.label}. Point at the rule to read any gap.</p></div>
        <div class="ep-satg"><div class="ep-curve" id="ep-curve"></div><div class="ep-stats" id="ep-stats"></div></div>
      </div>
    </section>

    <section class="ep-sec" id="ep-weeks">
      <div class="wrap">
        <div class="ep-sh"><div><div class="label">Record · ${m.weeks.length} weeks</div><h2 class="engr">Every week of ${m.label}.</h2></div>
        <p>Eight 00:00 UTC prices a week, the gap they left between the two counts, and how each 200 split. Point at a week to find it on the plate and the curve. Click to pin it.</p></div>
        <div class="ep-hist" id="ep-hist"></div>
      </div>
    </section>

    <section class="ep-sec ep-others-s">
      <div class="wrap"><div class="label">Other plates</div><nav class="ep-others">${FLAGSHIP.map(n => MK[n]).concat(MARKETS.filter(x => !x.flagship)).map(x => `<a href="#epoch-${x.slug}" class="${x === m ? 'on' : ''}${x.flagship ? ' run' : ''}"><b>${x.label}</b><span class="mono">${Adapter.value(() => Adapter.phase(Adapter.running(x) || Adapter.loading(x), 'no epoch yet'))}</span>${notchStrip(runsAt(x))}</a>`).join('')}</nav></div>
    </section>${footer()}`;

    this.off = [];
    const ui = TxUI.epoch({ root, m, L: () => L, panel, loading, actualEpoch, side: () => side, amt: () => amt });
    this.off.push(() => ui.destroy());
    /* ---- plate ---- */
    const host = $('#ep-plate');
    const plate = new Plate(host, { xr: dom.xr, yr: dom.yr, hoverable: true, crosshair: true, reveal: true, ghostAlpha: 0.85, padR: 132, padT: 34, padB: 58, metalSeed: 13 });
    adaptScale(plate);
    plate.setRoutes(routes); plate.focus = routes[routes.length - 1]; plate.live = livePath(m, L);
    let lpNow = plate.live;
    const ds = plate.drawScale.bind(plate);
    plate.drawScale = () => {
      ds(); const g = plate.g, o = plate.o, x0 = plate.X(o.xr[0]), x1 = plate.X(o.xr[1]), yb = plate.Y(0);
      // the half where your side gets paid lights up
      if (side) { const dn = side === 'decay', ye = plate.Y(dn ? o.yr[0] : o.yr[1]), c = dn ? '255,90,20' : '70,130,255', br = 0.8 + 0.2 * Math.sin(plate.t / 1400);
        // an elliptical glow opening from the bar into your half, no hard edges
        const H = Math.abs(ye - yb), cx = (x0 + x1) / 2, sx = (x1 - x0) / 2 / Math.max(1, H);
        g.save(); g.beginPath(); g.rect(x0, Math.min(yb, ye), x1 - x0, H); g.clip();
        g.translate(cx, yb); g.scale(sx, 1);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, H); gr.addColorStop(0, `rgba(${c},${0.3 * br})`); gr.addColorStop(0.45, `rgba(${c},${0.1 * br})`); gr.addColorStop(1, `rgba(${c},0)`);
        g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.fillRect(-H, dn ? 0 : -H, 2 * H, H); g.restore();
        const nar = plate.w < 560; g.save(); g.font = '600 11px "Barlow Condensed", sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = dn ? 'rgba(255,150,100,0.9)' : 'rgba(143,179,255,0.9)';
        g.fillText(nar ? (dn ? 'YOUR SIDE · PAID BELOW' : 'YOUR SIDE · PAID ABOVE') : (dn ? 'YOUR SIDE · DECAY IS PAID BELOW THE BAR' : 'YOUR SIDE · TREND IS PAID ABOVE THE BAR'), x0 + 8, yb + (dn ? 24 : -24)); g.restore(); }
      // engraved serial
      g.save(); g.font = '11px "Fragment Mono", monospace'; g.textAlign = 'right'; g.textBaseline = 'top'; const s = `PLATE ${m.name} · ${L}× · ${runs.length} WEEKS + ${W49}`, sy = plate.Y(o.yr[1]) - 4;
      // same cut as the plate names; the 11 px strokes barely fill a pixel, so the floor sits a step lighter than theirs
      if (plate.w >= 560) { g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillText(s, x1 - 12, sy - 1); g.fillStyle = 'rgba(215,224,232,0.18)'; g.fillText(s, x1 - 12, sy + 1); g.fillStyle = 'rgb(107,113,121)'; g.fillText(s, x1 - 12, sy); } g.restore();
    };
    const fit = () => { const nar = plate.w < 560; plate.o.payScale = !nar; if (nar) plate.pr = 22; };
    plate.on('resize', fit); fit();
    const Lyr = tagLayer(host);
    const tFocus = new Tag(Lyr, '', { tone: 'heat', dx: 34, dy: 64, tilt: -2 });
    const tPin = new Tag(Lyr, '', { dx: -250, dy: -86, tilt: 1.5 });
    const tHover = new Tag(Lyr, '', { dx: 26, dy: -70 }); tHover.hide(true);
    // the stamp the countdown runs to: the next midnight of the shown week
    const nextStampK = () => Math.floor((T.now() - (actualEpoch()?.t0 ?? RUN_T0)) / DAY) + 1;
    const pinSub = () => {
      const lp = lpNow, cd = `<span id="ep-pin-cd">${T.hms(T.toNextStamp())}</span>`;
      if (!lp?.gapLive) return `now ${F.px(m.cur.now)} · next stamp in ${cd}`;
      return `${lp.settledCount}/8 stamped${lp.hasNow ? ' · now ' + F.px(lp.now) : ''} · est. D ${F.pp(lp.run.D)} (unsettled)${lp.nextK != null ? ` · S${nextStampK()} in ${cd}` : ''}`;
    };
    const pinHtml = () => open ? `<div class="t-code">${m.label} · ${T.wk(Adapter.currentWeek(m).t0)} · ${T.dShort(Adapter.currentWeek(m).t0)} 00:00 UTC</div><div class="t-big">${F.px(Adapter.currentWeek(m).S0)}</div><div class="t-sub">${pinSub()}</div>`
      : `<div class="t-code">${m.label} · price at ${T.dShort(m.cur.t0)} 00:00 UTC</div><div class="t-big">${F.px(m.cur.S0)}</div><div class="t-sub">now ${F.px(m.cur.now)} · no epoch yet</div>`;
    tPin.set(pinHtml());
    const setFocusTag = r => { tFocus.hide(!r); if (!r) return; tFocus.set(weekTag(r)); tFocus.node.className = 'tag tone-' + (r.w.run.D > 0 ? 'heat' : 'cool'); };
    setFocusTag(plate.focus);
    plate.extra.push((g, p) => {
      const vis = RM || p.t > 2900; [tFocus, tPin].forEach(t => { t.node.style.opacity = vis ? 1 : 0; t.cord.style.opacity = vis ? 1 : 0; });
      if (!p.focus) return;
      const e = p.focus.pts[p.focus.pts.length - 1], a = p.anchor(e), fw = tFocus.node.offsetWidth, nar = p.w < 560;
      tFocus.node.classList.toggle('eps-tag', nar); tPin.hide(nar);
      if (nar) { const q = quietSpot(p, fw, tFocus.node.offsetHeight, tFocus.o.tilt); tFocus.o.dx = q.x - a.x; tFocus.o.dy = q.y + tFocus.node.offsetHeight / 2 - a.y; }
      else { tFocus.o.dx = a.x > p.w * 0.6 ? -(fw + 30) : 34; tFocus.o.dy = e.y < 0 ? -70 : 70; }
      const av = nar ? null : p.trace(p.focus).concat([[p.X(1), p.Y(0)]]);
      tFocus.place(a.x, a.y, av);
      if (!nar) { tPin.o.dx = -250; tPin.place(p.X(1), p.Y(0) - 28, av); }
      if (p.hover && p.hover !== p.focus) { const hh = p.hover.pts[p.hover.pts.length - 1], b = p.anchor(hh); tHover.o.dx = b.x > p.w * 0.6 ? -(tHover.node.offsetWidth + 26) : 26; tHover.place(b.x, b.y); }
    });

    /* ---- curve ---- */
    const curve = new SatCurve($('#ep-curve'));
    const curveLive = () => {
      const lp = open ? lpNow : null; if (!lp) return null;
      const W = T.wk(lp.ep?.t0 ?? RUN_T0), D = lp.run.D;
      if (lp.gapLive) return { D, w: lp.run.w, unsettled: true, short: `${W} · est. ${F.pp(D)}`,
        label: lp.preview ? `${W} live mark · est. D ${F.pp(D)} (unsettled)` : `${W} · est. D ${F.pp(D)} (unsettled)` };
      if (lp.hasNow) return { D: 0, w: 0.5, unsettled: true, label: `${W} · S${lp.nextK} live ${F.pct(lp.run.move)} · gap opens after S1`, short: `${W} · S${lp.nextK} ${F.pct(lp.run.move)}` };
      return { D: 0, w: 0.5, unsettled: true, label: `${W} so far · D ±0.00%p until S2`, short: `${W} · ±0.00%p` };
    };
    curve.live = curveLive();
    this.off.push(() => curve.destroy());

    /* ---- linked highlight: plate ↔ curve ↔ history ---- */
    let pinned = plate.focus;
    const hl = (r, from) => {
      if (from !== 'plate') plate.hover = r && r !== plate.focus ? r : null;
      if (from !== 'curve') curve.hl = r;
      const show = r && r !== plate.focus; if (show) { tHover.set(weekTag(r)); tHover.node.className = 'tag tone-' + (r.w.run.D > 0 ? 'heat' : 'cool'); } tHover.hide(!show);
      $$('.ep-hrow[data-t0]', root).forEach(row => row.classList.toggle('hl', !!r && +row.dataset.t0 === r.w.t0));
    };
    const pin = r => {
      pinned = r; plate.focus = r; setFocusTag(r); curve.sel = r; tHover.hide(true);
      $$('.ep-hrow[data-t0]', root).forEach(row => row.classList.toggle('sel', +row.dataset.t0 === r.w.t0));
    };
    // a week picked by hand: the address goes back to the plain epoch, so it never names a week that is not pinned
    const userPin = r => { pin(r); if (location.hash.includes('/')) history.replaceState(null, '', '#epoch-' + m.slug); };
    plate.on('hover', r => hl(r, 'plate')); plate.on('pick', userPin);
    curve.on('hover', r => hl(r, 'curve')); curve.on('pick', userPin);
    // a linked week older than this page's record: its own groove, pinned, and listed under the record
    let arch = null;
    const archOf = w => { const run = L === 3 ? w.run : DC.run(w.S, L); return { id: m.name + '@' + w.t0, market: m.name, w: { t0: w.t0, S: w.S, run }, pts: run.pts, arch: true }; };
    const routeAt = t0 => routes.find(x => x.w.t0 === t0) || (arch && arch.w.t0 === t0 ? arch : null);

    /* ---- record: stats + history (follow L for unopened markets) ---- */
    const glyph = (r, s) => {
      const gx = x => 4 + (x - dom.xr[0]) / (dom.xr[1] - dom.xr[0]) * 72, gy = y => 4 + (dom.yr[1] - y) / (dom.yr[1] - dom.yr[0]) * 34;
      return `<svg class="ep-glyph" viewBox="0 0 80 42" aria-hidden="true"><line x1="2" x2="78" y1="${gy(0).toFixed(1)}" y2="${gy(0).toFixed(1)}" class="bar"/><path class="${s}" d="M${r.pts.map(p => gx(p.x).toFixed(1) + ',' + gy(p.y).toFixed(1)).join(' L')}"/><circle cx="${gx(1).toFixed(1)}" cy="${gy(0).toFixed(1)}" r="2.4"/></svg>`;
    };
    let updateLiveRow = () => {};
    const renderRecord = () => {
      const ty = tally(runs), abs = runs.map(w => Math.abs(w.run.D)).sort((a, b) => a - b), n = abs.length;
      const med = n ? (n % 2 ? abs[(n - 1) / 2] : (abs[n / 2 - 1] + abs[n / 2]) / 2) : 0;
      let hi = null, lo = null; for (const w of runs) { if (!hi || w.run.D > hi.run.D) hi = w; if (!lo || w.run.D < lo.run.D) lo = w; }
      const cap = runs.filter(w => Math.abs(w.run.D) >= 0.05).length;
      $('#ep-stats').innerHTML = `<div class="label">Record at ${L}× · ${n} weeks</div>
        <div class="ep-big"><div class="decay"><b class="mono">${ty.d}</b><span>to DECAY</span></div><div class="trend"><b class="mono">${ty.t}</b><span>to TREND</span></div></div>
        ${notchStrip(runs, 'big')}
        <dl class="ep-out">
          <div><dt>Widest toward DECAY</dt><dd class="mono">${hi && hi.run.D > 0 ? `<span class="decay">${F.pp(hi.run.D)}</span> · ${T.wk(hi.t0)}` : 'none'}</dd></div>
          <div><dt>Widest toward TREND</dt><dd class="mono">${lo && lo.run.D < 0 ? `<span class="trend">${F.pp(lo.run.D)}</span> · ${T.wk(lo.t0)}` : 'none'}</dd></div>
          <div><dt>Weeks past the 5%p cap</dt><dd class="mono">${cap} of ${n}</dd></div>
          <div><dt>Median gap</dt><dd class="mono">${F.pp(med).slice(1)}</dd></div>
        </dl>`;
      const head = `<div class="ep-hrow ep-hhead"><span></span><span class="label">Week</span><ol class="ep-hs">${[0, 1, 2, 3, 4, 5, 6, 7].map(k => `<li class="label">S${k}</li>`).join('')}</ol><span class="label">D</span><span class="label">Split of 200</span></div>`;
      // one on-chain epoch as a week row; the live one, or a chain week the price record does not hold
      const chainRow = (ep, chain) => {
        const p = Adapter.pool(ep);
        const cells = ep.stamps.map((raw, k) => {
          const value = Adapter.stamp(m, ep, k);
          return value === null
            ? `<li class="pend"><i>S${k}</i><b>·</b><em>${dow(ep.t0 + k * DAY)}</em></li>`
            : `<li><i>S${k}</i><b>${F.px(value)}</b><em>${T.dShort(ep.t0 + k * DAY)}</em></li>`;
        }).join('');
        const settled = ep.phase === 'SETTLED';
        const label = (p.seeded ? 'HOUSE-SEEDED ' : '') + F.int(p.vD) + ' : ' + F.int(p.vT);
        const weight = asUnits(ep.wDecay, 18);
        const lp = !chain && ep.phase === 'RUNNING' ? livePath(m, L) : null, est = lp && lp.ep?.epochId === ep.epochId && lp.gapLive;
        const hd = est ? `<div class="ep-hd mono"><span class="${sideOf(lp.run.D)}">est. ${F.pp(lp.run.D)}</span><small class="ep-hd-sub">unsettled</small></div>` : `<div class="ep-hd mono">${Adapter.phase(ep)}</div>`;
        const hp = est ? `<div class="ep-hp ep-hp-est">${splitBar(lp.run.w)}<span class="mono">est. ${payLine(lp.run.D)}<br>${label}</span></div>`
          : `<div class="ep-hp">${splitBar(settled ? weight : p.split)}<span class="mono">${settled ? 'DECAY weight ' + (weight * 100).toFixed(2) + '%' : label}</span></div>`;
        return `<div class="ep-hrow ${chain ? 'ep-live ep-chain" data-ep="' + ep.epochId : 'ep-live'}"><span class="ep-glyph ${chain ? 'ep-gl-chain' : 'ep-gl-live'}"><i></i></span><div class="ep-hw"><b>${T.wk(ep.t0)}</b><span class="mono">${T.range(ep.t0)}</span></div><ol class="ep-hs mono">${cells}</ol>${hd}${hp}</div>`;
      };
      const liveRow = () => { const ep = actualEpoch(); return ep ? chainRow(ep) : ''; };
      const row = (w, rt) => { const r = w.run, s = sideOf(r.D), old = rt && rt.arch;
        const cells = w.S.map((v, k) => { const ch = k ? v / w.S[k - 1] - 1 : 0; return `<li><i>S${k}</i><b>${F.px(v)}</b><em class="${k ? (ch >= 0 ? 'up' : 'dn') : ''}">${k ? F.pct(ch, 1) : T.dShort(w.t0)}</em></li>`; }).join('');
        return `<div class="ep-hrow${rt === pinned ? ' sel' : ''}${old ? ' ep-arch' : ''}" data-t0="${w.t0}">${glyph(rt, s)}<div class="ep-hw"><b>${old ? T.wkKey(w.t0) : T.wk(w.t0)}</b><span class="mono">${T.range(w.t0)}</span></div><ol class="ep-hs mono">${cells}</ol><div class="ep-hd mono ${s}">${F.pp(r.D)}</div><div class="ep-hp">${splitBar(r.w)}<span class="mono">${payLine(r.D)}</span></div></div>`; };
      const rows = runs.slice().reverse().map(w => row(w, routes.find(x => x.w.t0 === w.t0))).join('') + (arch ? row(arch.w, arch) : '');
      $('#ep-hist').innerHTML = head + liveRow() + rows;
      updateLiveRow = () => {
        const existing = $('.ep-live:not(.ep-chain)', root), next = liveRow();
        if (existing && existing.outerHTML !== next) existing.outerHTML = next;
        else if (!existing && next) $('.ep-hhead', root).insertAdjacentHTML('afterend', next);
        ui.rows(chainRow);
      };
      ui.rows(chainRow);
      $$('.ep-hrow[data-t0]', root).forEach(row => { const rt = routeAt(+row.dataset.t0);
        row.addEventListener('pointerenter', () => hl(rt, 'hist')); row.addEventListener('pointerleave', () => hl(null, 'hist')); row.addEventListener('click', () => userPin(rt)); });
      curve.pts = routes.concat(arch ? [arch] : []).map(r => ({ r, D: r.w.run.D, w: r.w.run.w })); curve.sel = pinned;
      $('#ep-line').textContent = lastLine(m, runs[runs.length - 1], L);
      $('#ep-hl').textContent = `at ${L}×`;
      showReceipt();
    };
    renderRecord();
    // pin the week a link names (none: the last closed week). An older week widens the plate to hold its groove.
    this.pinWeek = tok => {
      const w = tok ? findWeek(m, tok) : null; if (tok && !w) return false;
      const rt = w && routes.find(x => x.w.t0 === w.t0);
      if (!w || rt) { if (arch) { arch = null; plate.o.xr = dom.xr; plate.o.yr = dom.yr; renderRecord(); } pin(rt || routes[routes.length - 1]); return true; }
      arch = archOf(w);
      let sp = plate.o.xr[1] - 1, [y0, y1] = plate.o.yr;
      for (const p of arch.pts) { sp = Math.max(sp, Math.abs(p.x - 1) + 0.02); y0 = Math.min(y0, p.y - 0.012); y1 = Math.max(y1, p.y + 0.012); }
      plate.o.xr = [1 - sp, 1 + sp]; plate.o.yr = [y0, y1];
      renderRecord(); pin(arch); return true;
    };
    if (wkTok && !this.pinWeek(wkTok)) history.replaceState(null, '', '#epoch-' + m.slug);

    /* ---- load and open actions ---- */
    let refreshPanel = () => {};
    if (panel === 'load') {
      const calc = (s, a) => {
        const p = currentPool(), vd = p.vD + (s === 'decay' ? a : 0), vt = p.vT + (s === 'trend' ? a : 0), ld = DC.load(vd, vt), V = s === 'decay' ? vd : vt, M = ld.M;
        if (ld.heavy !== s) return { vd, vt, M, ld, mine: a, mineH: a, pr: 0 };
        const pr = Math.min(a, ld.slot), mine = M * a / V, mineH = pr + (M - pr) * (a - pr) / (V - pr);
        return { vd, vt, M, ld, mine, mineH, pr };
      };
      const draw = () => {
        const pool = currentPool();
        const SEEDED = 'Pools now' + (pool.seeded ? ' <span class="eps-seed mono">HOUSE-SEEDED</span>' : '');
        $$('#ep-side button').forEach(b => { b.classList.toggle('on', b.dataset.side === side); b.setAttribute('aria-checked', b.dataset.side === side); });
        $('#ep-load').dataset.side = side || '';
        const a = side ? amt : 0, c = calc(side || 'decay', a), max = Math.max(c.vd, c.vt, 1);
        const bar = (s, v) => { const mw = c.M / max * 100, rw = (v - c.M) / max * 100, heavy = c.ld.heavy === s;
          return `<div class="ep-gr ${s}"><span class="label">${NAME[s]}</span><div class="ep-gb"><i class="m" style="width:${mw}%"></i><i class="r" style="width:${rw}%"></i>${heavy && side ? `<i class="p" style="width:${c.ld.slot / max * 100}%"></i>` : ''}</div><output class="mono">${F.usd(v)}</output></div>`; };
        $('#ep-gauge').innerHTML = `${bar('decay', c.vd)}${bar('trend', c.vt)}<i class="ep-mline" style="--x:${c.M / max}"><span class="mono">M ${F.usd(c.M)}</span></i>`;
        const rows = side && amt > 0 ? [
          [SEEDED, `<span class="decay">${F.usd(pool.vD)}</span> · <span class="trend">${F.usd(pool.vT)}</span>`],
          ['With yours', `<span class="decay">${F.usd(c.vd)}</span> · <span class="trend">${F.usd(c.vt)}</span>`],
          ['Matched each side', F.usd(c.M)],
          ['Your matched size', `<b class="${side}">${F.usd(c.mine)}</b>`],
          ['Claimable from 00:00', F.usd(a - c.mine)],
        ] : [[SEEDED, `<span class="decay">${F.usd(pool.vD)}</span> · <span class="trend">${F.usd(pool.vT)}</span>`], ['Matched each side', F.usd(c.M)], ['Your matched size', side ? 'enter an amount' : 'pick a side']];
        $('#ep-out').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd class="mono">${v}</dd></div>`).join('');
        $('#ep-prio').innerHTML = side && amt > 0 && c.pr > 0
          ? `<b>Register ${F.int(hold())} $DECAY${Adapter.decayUsdTag(hold())} or more</b> and the first ${F.usd(c.ld.slot)} of the crowded side fills before anyone else. Your matched size would be <span class="mono ${side}">${F.usd(c.mineH)}</span>.`
          : `<b>Register ${F.int(hold())} $DECAY${Adapter.decayUsdTag(hold())} or more</b> and you fill first whenever your side is the crowded one. The first 30% of its matched size goes to registered holders.`;
        ui.load(c);
      };
      $$('#ep-side button').forEach(b => b.onclick = () => { side = b.dataset.side; putSide(side); draw(); });
      const inp = $('#ep-amt');
      inp.oninput = () => { const v = parseFloat(inp.value.replace(/[^0-9.]/g, '')); amt = isFinite(v) ? clamp(v, 0, 1e9) : 0; draw(); };
      $$('.ep-pre button').forEach(b => b.onclick = () => { amt = +b.dataset.v; inp.value = b.dataset.v; draw(); });
      refreshPanel = draw;
      draw();
    } else if (panel === 'next') {
      refreshPanel = () => ui.next();
      refreshPanel();
    } else {
      const code = () => { $('#ep-code').innerHTML = `<span class="k">createMarket</span>(${idx}, ${L}, permanent)\n<span class="c">bond</span>  ${F.int(bond())} $DECAY\n<span class="c">epoch</span> ${T.dShort(Adapter.nextT0())} 00:00 UTC → ${T.dShort(Adapter.nextT0() + 7 * DAY)} 00:00 UTC`; };
      code();
      $$('#ep-lev button').forEach(b => b.onclick = () => {
        L = +b.dataset.l; $$('#ep-lev button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
        runs = runsAt(m, L); routes = routesAt(m, L); dom = domain(routes); arch = null;
        plate.o.xr = dom.xr; plate.o.yr = dom.yr; plate.o.inner = Math.max(-dom.yr[0], dom.yr[1]) > 0.14 ? 0.6 : 0.74; plate.setRoutes(routes); plate.focus = pinned = routes[routes.length - 1]; plate.hover = null; setFocusTag(plate.focus);
        plate.live = lpNow = livePath(m, L); curve.live = curveLive();
        refreshPanel(); renderRecord();
      });
      $$('#ep-lev button').forEach(x => x.setAttribute('aria-checked', x.classList.contains('on')));
      refreshPanel = () => { code(); ui.bond(); };
      refreshPanel();
    }
    const walletChanged = () => refreshPanel();
    document.addEventListener('decay:wallet', walletChanged);
    this.off.push(() => document.removeEventListener('decay:wallet', walletChanged));
    this.off.push(Adapter.on(() => {
      Wallet.context = actualEpoch()?.epochId ?? loading()?.epochId ?? null;
      plate.live = lpNow = livePath(m, L); curve.live = curveLive();
      tPin.set(pinHtml());
      const cells = railCells(), rail = $('#ep-rail ol', root);
      if (rail.innerHTML !== cells) rail.innerHTML = cells;
      stampHead().forEach((v, i) => { const n = $(['#ep-st-l', '#ep-st-h', '#ep-st-p'][i], root); if (n.textContent !== v) n.textContent = v; });
      updateLiveRow();
      refreshPanel();
      showReceipt();
    }));

    /* ---- live clock ---- */
    this.off.push(Ticker.add(() => {
      const now = T.now(), r0 = actualEpoch()?.t0 ?? RUN_T0, k = Math.floor((now - r0) / DAY) + 1, toK = r0 + k * DAY - now;
      const a = $('#ep-meet'); if (a) a.textContent = 'meets in ' + T.hms(LOAD_T0 - now);
      const b = $('#ep-pin-cd'); if (b) b.textContent = T.hms(toK);
      const rail = $('#ep-rail'); if (rail) rail.style.setProperty('--f', clamp((now - r0) / (7 * DAY), 0, 1).toFixed(5));
      if (open && actualEpoch()) $$('#ep-rail li[data-k]').forEach(li => { const kk = +li.dataset.k, nx = kk === k; li.classList.toggle('next', nx);
        const em = $('em', li), sm = $('small', li), est = nx && lpNow?.hasNow && lpNow.nextK === kk;
        if (sm && sm.dataset.v == null) sm.dataset.v = sm.textContent;
        if (nx) { em.textContent = est ? 'est. ' + F.px(lpNow.now) : 'in ' + T.hms(toK); li.style.setProperty('--d', clamp(1 - toK / DAY, 0, 1).toFixed(4)); } else if (em.textContent !== 'pending') em.textContent = 'pending';
        if (sm) { const s = est ? 'live mark · in ' + T.hms(toK) : sm.dataset.v; if (sm.textContent !== s) sm.textContent = s; } li.classList.toggle('est', Boolean(est)); });
    }));
  },
  unmount() { (this.off || []).forEach(f => f()); this.off = []; this.pinWeek = null; },
  // the same market with another week: pin it in place; another market mounts afresh
  applyHash(arg) {
    const [slug, tok] = (arg || '').split('/');
    if (!this.pinWeek || slug !== this.slug) return false;
    if (!this.pinWeek(tok || null)) history.replaceState(null, '', '#epoch-' + slug);
    return true;
  },
  tour() {
    return [
      { sel: '#ep-plate', t: 'This market\'s plate', d: 'Every groove is one real week of this market. The lit one is the week you pinned. Point at any groove to read it, click to pin it.', pad: -30 },
      { sel: '#ep-side', t: 'Pick a side', d: 'DECAY is paid when the daily 3× ends under the endpoint 3×, which happens when the week chops. TREND is paid when it runs. Your side lights its half of the plate.' },
      { sel: '#ep-lev', t: 'Pick a leverage', d: 'A new market opens at 2×, 3× or 5×. The plate, the curve and the record redraw at the leverage you pick.' },
      { sel: '#ep-gauge', t: 'Only matched money plays', d: `The smaller side sets the size of the contest. Everything past the M line can be claimed back from ${T.day(LOAD_T0)} 00:00 UTC.` },
      { sel: '#ep-prio', t: 'Priority fills first', d: `When your side is the crowded one, priority deposits from wallets with ${F.int(hold())} $DECAY registered fill the first 30% of its matched size.` },
      { sel: '#ep-rail', t: 'This week\'s stamps', d: 'One stamp lands at 00:00 UTC each day and has until 02:00 to arrive.' },
      { sel: '#ep-curve', t: 'SAT-500', d: 'The gap at the last stamp sets the split. Every dot is a real week of this market.' },
      { sel: '#ep-hist', t: 'Every week', d: 'All eight 00:00 UTC prices of every week, the gap and the split. Point at a row to find it on the plate.' },
    ];
  }
};
})();
