/* decay — the connected account's reads for the wallet screens.
   Balances and allowances, the $DECAY slot, DecayLens.userView for each epoch and side, bonds this account
   posted for single-run markets, and verified oracle indexes. Reads only; every transaction goes through Wallet. */
'use strict';
const Me = {
  account: null, chain: null, ready: false, decayLinked: null,
  usdc: 0n, decay: 0n, slot: 0n, unlock: 0, allow: { usdc: 0n, decay: 0n },
  views: new Map(), bonds: new Map(), indexes: new Map(),
  busy: null, again: false, said: '',
  pos(epochId, side) { return this.views.get(epochId + ':' + side) || null; },
  bond(epochId) { return this.bonds.get(epochId) || 0n; },
  verified(index) {
    if (!Adapter.deployed() || !Number.isInteger(index)) return false;
    if (!this.indexes.has(index)) { this.indexes.set(index, null); this.check(index); }
    return this.indexes.get(index);
  },
  async check(index) {
    try { this.indexes.set(index, Boolean((await Adapter.call(Adapter.vault(), 'verifiedIndex', [index]))[0])); }
    catch (_) { this.indexes.delete(index); return; }
    this.emit();
  },
  emit() { const event = new Event('decay:wallet'); event.fromMe = true; document.dispatchEvent(event); },
  clear() {
    Object.assign(this, { account: null, chain: null, ready: false, decayLinked: null,
      usdc: 0n, decay: 0n, slot: 0n, unlock: 0, allow: { usdc: 0n, decay: 0n } });
    this.views = new Map(); this.bonds = new Map();
  },
  async read() {
    const account = Wallet.account, provider = Wallet.provider;
    if (!account || !Adapter.deployed()) { this.clear(); this.account = account; this.ready = Boolean(account); return; }
    const vault = Adapter.vault(), call = (to, name, args, n) => Adapter.call(to, name, args, n);
    const [chain, [usdcWord], [decayWord], [slot], [unlock]] = await Promise.all([
      Promise.resolve(provider?.request({ method: 'eth_chainId' })).then(v => Number(BigInt(v))).catch(() => null),
      call(vault, 'usdc'), call(vault, 'decayToken'), call(vault, 'slotLocked', [account]), call(vault, 'slotUnlockTime', [account]),
    ]);
    const usdc = decodeAddress(usdcWord), decay = decodeAddress(decayWord);
    const decayLinked = decay !== ZERO_ADDRESS;
    const [[usdcBal], [decayBal], [usdcAllow], [decayAllow]] = await Promise.all([
      call(usdc, 'balanceOf', [account]), decayLinked ? call(decay, 'balanceOf', [account]) : [0n],
      call(usdc, 'allowance', [account, vault]), decayLinked ? call(decay, 'allowance', [account, vault]) : [0n],
    ]);
    // Lens userView for every epoch and side; keep the ones this account deposited into
    const items = DATA.epochs.items || [], views = new Map();
    const jobs = items.flatMap(ep => [0, 1].map(side => [ep, side]));
    for (let i = 0; i < jobs.length; i += 6) {
      await Promise.all(jobs.slice(i, i + 6).map(async ([ep, side]) => {
        const p = await Adapter.position(ep.epochId, account, side);
        if (p.pri + p.reg > 0n) views.set(ep.epochId + ':' + side, p);
      }));
    }
    // single-run bonds this account posted (Market.opener) that can come back now
    const bonds = new Map(), now = Date.now();
    for (const row of DATA.epochs.markets || []) {
      if (row.permanent) continue;
      const opener = decodeAddress((await call(vault, 'markets', [row.marketId], 4))[3]);
      if (opener !== account) continue;
      for (const ep of items.filter(e => e.marketId === row.marketId)) {
        const amount = await Wallet.bondAvailable(ep, row, now);
        if (amount > 0n) bonds.set(ep.epochId, amount);
      }
    }
    if (Wallet.account !== account) return;
    Object.assign(this, { account, chain, ready: true, decayLinked, usdc: usdcBal, decay: decayBal, slot, unlock: Number(unlock) * 1000,
      allow: { usdc: usdcAllow, decay: decayAllow }, views, bonds });
  },
  refresh() {
    if (this.busy) { this.again = true; return this.busy; }
    this.busy = this.read().catch(() => {}).finally(() => {
      this.busy = null;
      const said = JSON.stringify([this.account, this.chain, this.ready, this.decayLinked, this.usdc, this.decay, this.slot, this.unlock, this.allow,
        [...this.views], [...this.bonds]], (_, v) => typeof v === 'bigint' ? String(v) : v);
      if (said !== this.said) { this.said = said; this.emit(); }
      if (this.again) { this.again = false; this.refresh(); }
    });
    return this.busy;
  },
};
document.addEventListener('decay:wallet', event => {
  if (event.fromMe) return;
  if (Wallet.account !== Me.account) { Me.clear(); Me.indexes = new Map(); }
  Me.refresh();
});
Adapter.on(() => { if (Wallet.account) Me.refresh(); });
