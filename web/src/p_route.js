/* Route (home): one story on one pinned stage.
   Plate (same start, same finish, different payout) → Proof (two real weeks through their seven midnights)
   → Stamp (how each midnight is written) → Archive and Rule (104 weeks, one rule) → Take part (users and holders act). */
PAGES.route = {
  title: 'Same start. Same finish. Different payout.',
  mount(root) {
    const S = new Specimens(), all = S.K.map(k => k.route);
    let xmin = 1, xmax = 1, ymin = -0.06, ymax = 0.06;
    for (const r of all) for (const p of r.pts) { xmin = Math.min(xmin, p.x); xmax = Math.max(xmax, p.x); ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y); }
    const span = Math.max(1 - xmin, xmax - 1) + 0.02, xr = [1 - span, 1 + span], yr = [Math.min(ymin - 0.01, -0.07), Math.max(ymax + 0.01, 0.07)];

    root.innerHTML = `
    <section class="stage" id="stage">
      <div class="pin" id="pin">
        <div class="plate hero-plate" id="hero-plate"></div>
        <div class="hero-copy" id="hero-copy">
          <div class="label hero-eye">Elysium · weekly 3× route contracts</div>
          <h1 class="hero-h engr">Same start. Same finish.<br><span class="grad">Different payout.</span></h1>
          <p class="hero-p">Two weeks can end at the same price and still pay opposite sides. Back <b class="decay">DECAY</b> if you think the week will chop, <b class="trend">TREND</b> if it will run. Fully funded, settled every ${Adapter.value(() => T.day(LOAD_T0))} on Elysium, priced from Hyperliquid's own oracle.</p>
        </div>
        <div class="hero-legend mono" id="hero-legend">One groove per real week<br>${S.K.length} weeks · ${S.rows.length} markets · 00:00 UTC stamps</div>
        <div class="hero-hint mono" id="hero-hint">scroll · the two lit weeks ended near the same price</div>
        <div class="hero-cta" id="hero-cta">
          <div class="splitbtn"><a class="sd" href="#epochs" data-side="decay">Back DECAY</a><div class="sm"><b>${Adapter.value(() => T.wk(LOAD_T0) + ' loading')}</b><span id="load-left">closes in --:--:--</span></div><a class="st" href="#epochs" data-side="trend">Back TREND</a></div>
        </div>
        <div class="ar-head" id="ar-head"><div class="label"></div><h2 class="engr"></h2><p></p></div>
        <div class="keys" id="keys" aria-label="Scenes">${TL.keys.map((k, i) => `<button data-i="${i}">${k[0]}</button>`).join('')}</div>
        <div class="sc sc-pf" id="sc-pf"><div class="proof" id="proof"></div></div>
        <div class="sc sc-sp" id="sc-sp"><div class="stamppath" id="stamppath"></div></div>
        <div class="sc sc-end" id="sc-end"></div>
      </div>
    </section>`;

    const section = $('#stage'), pin = $('#pin'), heroHost = $('#hero-plate'), copy = $('#hero-copy'), narrow = innerWidth < 700;
    this.off = [];

    /* ---- the plate: the hook at the start, the backdrop for taking part at the end ---- */
    const plate = new Plate(heroHost, { xr, yr, hoverable: true, ghostAlpha: 0.8, padR: 132, crosshair: true, reveal: true, revealMs: 1500 });
    // each market's newest point this week (the path's tip): the same single point as before S1
    const liveTip = m => { const lp = livePath(m); return lp && lp.pts.length > 1 ? lp.tip : null; };
    const lives = MARKETS.map(liveTip).filter(Boolean);
    plate.setRoutes(all); plate.lives = lives;
    const L = tagLayer(heroHost);
    const tA = new Tag(L, '', { tone: 'cool', dx: 34, dy: -64, tilt: 1.5 }), tB = new Tag(L, '', { tone: 'heat', dx: 34, dy: 64, tilt: -2 });
    const tP = new Tag(L, '', { dx: -250, dy: -86, tilt: 1.5 }), tH = new Tag(L, '', { dx: 26, dy: -70 }), tM = new Tag(L, '', { dx: 30, dy: -80, tilt: -1 });
    tH.hide(true); tM.hide(true); if (narrow) tP.hide(true);
    if (narrow) [tA, tB, tH, tM].forEach(t => t.node.classList.add('cmp'));
    const tone = (t, r) => { t.node.className = 'tag tone-' + (r.w.run.D > 0 ? 'heat' : 'cool') + (narrow || heroHost.getBoundingClientRect().height < 760 ? ' cmp' : ''); };
    let mode = 'hook', endM = MK.BTC, endSide = null;
    const setPad = () => {
      if (!copy.isConnected) return; const H = heroHost.getBoundingClientRect();
      // a short stage keeps the tags compact and leaves the pin tag out, so nothing reaches the copy or the CTA
      const short = narrow || H.height < 760; [tA, tB, tH, tM].forEach(t => t.node.classList.toggle('cmp', short)); if (mode === 'hook') tP.hide(short);
      let bottom;
      // the axis caption sits under the x labels, clear of the CTA
      if (mode === 'hook') { const r = copy.getBoundingClientRect(), c = $('#hero-cta .splitbtn').getBoundingClientRect(); plate.o.padT = Math.round(r.bottom - H.top + 30); plate.o.padB = Math.round(($('#hero-cta').offsetHeight || 60) + 84); plate.o.xlab = true; bottom = Math.round(H.bottom - c.top + 10); }
      // the end layer may still be sliding in: measure the band where it comes to rest; the strip covers the x labels
      else { const end = $('#sc-end'), tf = getComputedStyle(end).transform, dy = tf && tf !== 'none' ? new DOMMatrixReadOnly(tf).m42 : 0, b = next.band(pin), mid = $('#sc-end .mid'), low = H.height - (b.y + b.h - dy) + (mid ? mid.offsetHeight : 40);
        plate.o.padT = Math.round(b.y - dy + 8); plate.o.padB = Math.round(low + 16); plate.o.xlab = false; bottom = Math.round(low + 10); }
      const ins = [plate.o.padT - 18, narrow ? 8 : 150, bottom, 8]; [tA, tB, tP, tH, tM].forEach(t => t.o.inset = ins);
    };
    const weekStart = Adapter.currentWeek(MARKETS[0]).t0;
    tP.set(`<div class="t-code">${T.wk(weekStart)} · pinned at ${T.dShort(weekStart)} 00:00 UTC</div><div class="t-big">${S.rows.length} markets on the pin</div><div class="t-sub">next stamp S${T.nextK()} in <span id="pin-cd">${T.hms(T.toNextStamp())}</span></div>`);
    plate.on('hover', r => { if (!r || r === plate.focus || r === plate.focus2) { tH.hide(true); return; } tH.set(weekTag(r)); tone(tH, r); tH.hide(false); });
    plate.extra.push((g, p) => {
      const av = p.trace(p.focus).concat(p.trace(p.focus2)); av.push([p.X(1), p.Y(0)]);
      // tags keep off the two capped-zone labels
      for (const b of p.capBoxes || []) for (let f = 0; f <= 1; f += 0.125) av.push([b.x + b.w * f, b.y], [b.x + b.w * f, b.y + b.h]);
      // and off the x-axis numbers and caption under the field
      if (p.o.xlab !== false) { const y0 = p.Y(p.o.yr[0]); for (let x = p.X(p.o.xr[0]); x <= p.X(p.o.xr[1]); x += 14) av.push([x, y0 + 26], [x, y0 + 44]); }
      const end = r => r.pts[r.pts.length - 1];
      if (p.focus) { tA.hide(false); const a = p.anchor(end(p.focus)); tA.place(a.x, a.y, av); } else tA.hide(true);
      if (p.focus2) { tB.hide(false); const a = p.anchor(end(p.focus2)); tB.place(a.x, a.y, av); } else tB.hide(true);
      if (mode === 'hook' && !tP.node.hidden) tP.place(p.X(1), p.Y(0) - 28, av);
      // this week's tag hangs off the bar: the bar, the pin and the live point stay in view
      if (mode === 'end') { tM.hide(!p.live); if (p.live) { const a = p.anchor(p.live.tip || p.live), bar = av.slice(); for (let x = p.X(p.o.xr[0]); x <= p.X(p.o.xr[1]); x += 12) bar.push([x, p.Y(0)]); tM.place(a.x, a.y, bar); } }
      if (p.hover && !tH.node.hidden) { const b = p.anchor(end(p.hover)); tH.place(b.x, b.y, av); }
    });

    /* ---- scenes ---- */
    let pi = 0, userPaired = false, acc = 0;
    const proof = new Proof($('#proof'), S, { pair: i => { userPaired = true; setPair(i); } });
    const path = new StampPath($('#stamppath'), S, {});
    const next = new NextWeek($('#sc-end'), S, {
      market: m => { endM = m; if (mode === 'end') endState(); },
      side: s => { endSide = s; if (mode === 'end') endState(); },
    });
    const stage = new Stage({ S, section, pin, plate, proof, path, next,
      dom: { copy, legend: $('#hero-legend'), hint: $('#hero-hint'), cta: $('#hero-cta'), head: $('#ar-head'), keys: $('#keys'), pf: $('#sc-pf'), sp: $('#sc-sp'), end: $('#sc-end') },
      onModeCb: m => { mode = m; if (m === 'hook') hookState(); else endState(); setPad(); } });
    this.off.push(() => stage.destroy(), () => proof.destroy(), () => path.destroy(), () => next.destroy()); pin._arc = stage;
    $$('#keys button').forEach(b => b.onclick = () => stage.go(TL.keys[+b.dataset.i][1]));
    plate.on('resize', setPad); setPad();

    function hookState() {
      const pr = S.pairs[pi]; plate.setRoutes(all); plate.o.ghostAlpha = 0.8; plate.live = null; plate.lives = lives;
      plate.focus2 = pr.decay.route; plate.setFocus(pr.trend.route); tA.set(weekTag(pr.trend.route)); tone(tA, pr.trend.route); tB.set(weekTag(pr.decay.route)); tone(tB, pr.decay.route);
      tP.hide(narrow || heroHost.getBoundingClientRect().height < 760); tM.hide(true);
    }
    // the end: this week on the plate; the chosen side shows the proof week that paid it
    function endState() {
      const pr = S.pairs[pi]; plate.o.ghostAlpha = 0.3; plate.focus2 = null; tP.hide(true);
      const ex = endSide === 'trend' ? pr.trend : endSide === 'decay' ? pr.decay : null;
      plate.focus = ex ? ex.route : null; plate.rv0 = plate.t; if (ex) { tA.set(weekTag(ex.route)); tone(tA, ex.route); }
      // the tag reads the same week S0 its point is drawn from
      const m = endM, wk = Adapter.currentWeek(m), lp = livePath(m), run = lp && lp.pts.length > 1 ? lp.run : null; plate.live = run ? lp : null;
      tM.set(`<div class="t-code">${m.label} · ${T.wk(wk.t0)} · S0 ${F.px(wk.S0)}</div><div class="t-big">${run ? F.pct(run.move) : '—'} since S0</div><div class="t-sub">${Adapter.liveSplit(Adapter.running(m))}</div>`); tM.node.className = 'tag tone-ink' + (narrow || heroHost.getBoundingClientRect().height < 760 ? ' cmp' : '');
    }
    function setPair(i) {
      proof.setPair(i); pi = proof.pi; const pr = S.pairs[pi];
      path.show(pr.trend.m);
      if (mode === 'hook') hookState(); else endState();
    }
    setPair(0);
    this.off.push(Adapter.on(() => {
      lives.splice(0, lives.length, ...MARKETS.map(liveTip).filter(Boolean));
      if (path.m) path.show(path.m, false);
      if (mode === 'end') { const rv0 = plate.rv0; endState(); plate.rv0 = rv0; }
    }));
    // until someone touches the pairs, the plate shows the next proof pair every five seconds while it is the hook
    this.off.push(Ticker.add(dt => { if (userPaired || RM || document.hidden || stage.p > 0.03) { acc = 0; return; } acc += dt; if (acc >= 5000) { acc = 0; setPair(pi + 1); } }));
    this.off.push(Ticker.add(() => { const s = T.hms(LOAD_T0 - T.now()), a = $('#load-left'), c = $('#pin-cd'); if (a) a.textContent = 'closes in ' + s; if (c) c.textContent = T.hms(T.toNextStamp()); }));
    $$('#hero-cta a').forEach(a => a.addEventListener('click', () => { try { sessionStorage.setItem('decay.side', a.dataset.side); } catch (e) {} }));
  },
  unmount() { (this.off || []).forEach(f => f()); this.off = []; },
  tour() {
    return [
      { sel: '#hero-plate', t: 'The test plate', d: 'Every groove is one real week of one market, pinned at the same 00:00 UTC start. The straight bar is 3× counted from the endpoints only. Below it pays DECAY, above it pays TREND.' },
      { sel: '#hero-cta', t: 'Pick a side', d: 'Back DECAY if you think a week will chop, TREND if it will run.' },
      { sel: '#keys', t: 'One story', d: 'Two real weeks with the same finish, the seven midnights between their pins, how each stamp is written, every week on one rule, and where you take part. Scroll, or jump with these keys.' },
    ];
  }
};
