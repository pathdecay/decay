/* decay — the connected account's reads for the wallet screens.
   Balances and allowances, the $DECAY slot, DecayLens.userView for each epoch and side, bonds this account
   posted for single-run markets, and verified oracle indexes. Reads only; every transaction goes through Wallet.
   The account reads go to Elysium as one Multicall3 batch (Adapter.batch). Until the first read lands the screens
   say they are reading; a failed read keeps the last values and says so. */
'use strict';
const Me = {
  account: null, chain: null, ready: false, failed: false, readAt: 0, decayLinked: null,
  usdc: 0n, decay: 0n, slot: 0n, unlock: 0, allow: { usdc: 0n, decay: 0n },
  views: new Map(), bonds: new Map(), posted: new Map(), indexes: new Map(), tokens: { usdc: null, decay: null },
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
    Object.assign(this, { account: null, chain: null, ready: false, failed: false, readAt: 0, decayLinked: null,
      usdc: 0n, decay: 0n, slot: 0n, unlock: 0, allow: { usdc: 0n, decay: 0n } });
    this.views = new Map(); this.bonds = new Map(); this.posted = new Map();
  },
  async read() {
    const account = Wallet.account, provider = Wallet.provider;
    if (!account || !Adapter.deployed()) { this.clear(); this.account = account; this.ready = Boolean(account); return; }
    const vault = Adapter.vault(), lens = Adapter.lens(), now = Date.now();
    const chainRead = Promise.resolve(provider?.request({ method: 'eth_chainId' })).then(v => Number(BigInt(v))).catch(() => null);
    const items = DATA.epochs.items || [], single = (DATA.epochs.markets || []).filter(row => !row.permanent);
    // token addresses from the last read or the board; checked against the vault in the same batch
    const guess = { usdc: this.tokens.usdc || DATA.epochs.params?.usdc || null,
      decay: this.tokens.decay || DATA.epochs.params?.decayToken || null };
    const plan = (reads, at) => (key, to, name, args = [], count = 1) => { at[key] = reads.length; reads.push({ to, name, args, count }); };
    const tokenReads = (add, usdc, decay) => {
      if (usdc) { add('usdcBal', usdc, 'balanceOf', [account]); add('usdcAllow', usdc, 'allowance', [account, vault]); }
      if (decay && decay !== ZERO_ADDRESS) { add('decayBal', decay, 'balanceOf', [account]); add('decayAllow', decay, 'allowance', [account, vault]); }
    };
    const reads = [], at = {}, add = plan(reads, at);
    add('usdc', vault, 'usdc'); add('decay', vault, 'decayToken');
    add('slot', vault, 'slotLocked', [account]); add('unlock', vault, 'slotUnlockTime', [account]);
    tokenReads(add, guess.usdc, guess.decay);
    for (const ep of items) for (const side of [0, 1]) add('view:' + ep.epochId + ':' + side, lens, 'userView', [ep.epochId, account, side], 9);
    for (const row of single) {
      add('market:' + row.marketId, vault, 'markets', [row.marketId], 4);
      for (const ep of items.filter(e => e.marketId === row.marketId)) add('epoch:' + ep.epochId, vault, 'epochs', [ep.epochId], 13);
    }
    const words = await Adapter.batch(reads);
    const take = (list, index, key) => { const x = list[index[key]]; if (!x) throw new Error('Elysium read failed.'); return x; };
    const get = key => take(words, at, key);
    const usdc = decodeAddress(get('usdc')[0]), decay = decodeAddress(get('decay')[0]), decayLinked = decay !== ZERO_ADDRESS;
    let tokenWords = words, tokenAt = at;
    if (usdc !== guess.usdc || (decayLinked && decay !== guess.decay)) {
      // the guessed token addresses were missing or stale: read the balances again at the vault's own
      const again = [], index = {};
      tokenReads(plan(again, index), usdc, decay);
      tokenWords = await Adapter.batch(again); tokenAt = index;
    }
    const token = key => take(tokenWords, tokenAt, key)[0];
    const [usdcBal, usdcAllow] = [token('usdcBal'), token('usdcAllow')];
    const [decayBal, decayAllow] = decayLinked ? [token('decayBal'), token('decayAllow')] : [0n, 0n];
    // Lens userView for every epoch and side; keep the ones this account deposited into
    const views = new Map();
    for (const ep of items) for (const side of [0, 1]) {
      const p = Adapter.positionFrom(get('view:' + ep.epochId + ':' + side));
      if (p.pri + p.reg > 0n) views.set(ep.epochId + ':' + side, p);
    }
    // single-run bonds this account posted (Market.opener): held until the run ends, then claimable
    const bonds = new Map(), posted = new Map();
    for (const row of single) {
      if (decodeAddress(get('market:' + row.marketId)[3]) !== account) continue;
      for (const ep of items.filter(e => e.marketId === row.marketId)) {
        const state = get('epoch:' + ep.epochId), amount = Wallet.bondFrom(ep, state, now);
        if (amount > 0n) bonds.set(ep.epochId, amount);
        if (state[11] > 0n && !state[12]) posted.set(ep.epochId, { amount: state[11], ready: amount > 0n });
      }
    }
    const chain = await chainRead;
    if (Wallet.account !== account) return;
    this.tokens = { usdc, decay: decayLinked ? decay : null };
    Object.assign(this, { account, chain, ready: true, failed: false, readAt: Date.now(), decayLinked, usdc: usdcBal, decay: decayBal,
      slot: get('slot')[0], unlock: Number(get('unlock')[0]) * 1000, allow: { usdc: usdcAllow, decay: decayAllow }, views, bonds, posted });
  },
  refresh() {
    if (this.busy) { this.again = true; return this.busy; }
    const account = Wallet.account;
    // a failed read keeps the last values; the screens show that the newest read failed
    this.busy = this.read().catch(() => { if (Wallet.account === account) this.failed = true; }).finally(() => {
      this.busy = null;
      const said = JSON.stringify([this.account, this.chain, this.ready, this.failed, this.decayLinked, this.usdc, this.decay, this.slot, this.unlock, this.allow,
        [...this.views], [...this.bonds], [...this.posted]], (_, v) => typeof v === 'bigint' ? String(v) : v);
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
