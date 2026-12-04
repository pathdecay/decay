'use strict';

// Solidity function selectors. Arguments are static ABI words.
const ABI = Object.freeze({
  epochView: '0xa082c10a', // epochView(uint256)
  userView: '0x4d1cb847', // userView(uint256,address,uint8)
  vault: '0xfbfa77cf', // vault()
  markets: '0xb1283e77', // markets(uint256)
  epochs: '0xc6b61e4c', // epochs(uint256)
  marketCount: '0xec979082', // marketCount()
  epochCount: '0x829965cc', // epochCount()
  latestEpoch: '0x2040828d', // latestEpoch(uint256)
  epochOf: '0xdf9173d3', // epochOf(uint256,uint256)
  nextT0: '0xf16c7a92', // nextT0(uint256)
  dailyPx: '0xf74c21e2', // dailyPx(uint32,uint256)
  verifiedIndex: '0x44a2455d', // verifiedIndex(uint32)
  decayToken: '0xaa134f3c', // decayToken()
  usdc: '0x3e413bee', // usdc()
  slotThreshold: '0x7cb00fe8', // slotThreshold()
  marketBond: '0xf0e3da4c', // marketBond()
  epochOffset: '0xf866dd82', // epochOffset()
  houseAddress: '0xd7cee31e', // houseAddress()
  slotLocked: '0x2a32b1fc', // slotLocked(address)
  slotUnlockTime: '0xc0f0f9e2', // slotUnlockTime(address)
  balanceOf: '0x70a08231', // balanceOf(address)
  allowance: '0xdd62ed3e', // allowance(address,address)
  minDeposit: '0xe1e158a5', // MIN_DEPOSIT()
  approve: '0x095ea7b3', // approve(address,uint256)
  deposit: '0xa5ec22b8', // deposit(uint256,uint8,uint256,bool)
  registerSlot: '0x4579da8f', // registerSlot(uint256)
  unlockSlot: '0x6a9787bc', // unlockSlot(uint256)
  upgradeToPriority: '0x52f25ecb', // upgradeToPriority(uint256,uint8)
  claimExcess: '0x61972900', // claimExcess(uint256,uint8)
  claimPayout: '0x92dec200', // claimPayout(uint256,uint8)
  claimRefund: '0xdec31b48', // claimRefund(uint256,uint8)
  claimBond: '0x1c08c08e', // claimBond(uint256)
  createMarket: '0x6307aaf2', // createMarket(uint32,uint8,bool)
  openNextEpoch: '0xba68497a', // openNextEpoch(uint256)
  settle: '0x8df82800', // settle(uint256)
  voidEpoch: '0x7be656d9', // voidEpoch(uint256,uint8)
});

const ELYSIUM = Object.freeze({
  chainId: '0x1863d',
  chainName: 'Elysium',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: ['https://rpc.elysium.kinetiq.xyz'],
  blockExplorerUrls: ['https://elysium.kinetiq.xyz/explorer'],
});
const READ_RPC = new Set(['eth_call', 'eth_getBlockByNumber', 'eth_gasPrice', 'eth_getTransactionReceipt']);
const PHASES = ['LOADING', 'RUNNING', 'SETTLED', 'VOIDED', 'UNMATCHED'];
const ZERO_ADDRESS = '0x' + '0'.repeat(40);
const TOKEN_WAIT = 'Waiting for $DECAY to be linked.';
const addressOf = value => {
  if (typeof value !== 'string' || !/^0x[\da-f]{40}$/i.test(value)) throw new Error('Invalid address.');
  return value.toLowerCase();
};
const hexQuantity = value => '0x' + BigInt(value).toString(16);
const decodeAddress = value => addressOf('0x' + value.toString(16).padStart(40, '0'));
const calldata = (name, ...args) => ABI[name] + args.map(value => {
  const b = BigInt(value);
  if (b < 0n || b >= 1n << 256n) throw new Error('Invalid amount.');
  return b.toString(16).padStart(64, '0');
}).join('');
const abiWords = (data, count) => {
  if (typeof data !== 'string' || !new RegExp('^0x[0-9a-f]{' + count * 64 + '}$', 'i').test(data))
    throw new Error('Unreadable contract response.');
  return Array.from({ length: count }, (_, i) => BigInt('0x' + data.slice(2 + 64 * i, 66 + 64 * i)));
};
const asUnits = (value, decimals) => Number(value) / 10 ** decimals;

const Adapter = {
  listeners: new Set(),
  local: new Map(),
  meta: new Map(),
  daily: new Map(),
  sources: { snapshot: null, elysium: null, oracle: null },
  inFlight: null,
  sequence: 0,
  mounted: null,
  deployed() { return Boolean(DATA.epochs?.deployed && DATA.epochs.contracts); },
  vault() { return this.deployed() ? addressOf(DATA.epochs.contracts.vault) : null; },
  lens() { return this.deployed() ? addressOf(DATA.epochs.contracts.lens) : null; },
  tokenWaiting() { return this.deployed() && DATA.epochs.params?.decayToken === ZERO_ADDRESS; },
  policy(name) { return DATA.epochs?.params?.[name] ?? SITE_CONFIG.policy[name]; },
  tokenParam(name) { return asUnits(this.policy(name), 18); },
  name(index) {
    const found = Object.entries(DATA.chain.oracle_0807).find(([, v]) => v.idx === index)?.[0] || this.meta.get(index)?.name;
    return found && /^[A-Za-z0-9@._:/-]+$/.test(found) ? found : 'Index ' + index;
  },
  index(m) { return m.idx0807 ?? DATA.epochs?.markets?.find(row => row.name === m.name)?.index; },
  market(m, lev = 3) {
    return DATA.epochs?.markets?.find(row => row.index === this.index(m) && row.leverage === lev && row.permanent)
      || DATA.epochs?.markets?.find(row => row.index === this.index(m) && row.leverage === lev);
  },
  items(m, lev = 3) {
    const ids = new Set(DATA.epochs?.markets?.filter(row => row.index === this.index(m) && row.leverage === lev)
      .map(row => row.marketId) || []);
    return (DATA.epochs?.items || []).filter(ep => ids.has(ep.marketId));
  },
  loading(m, lev = 3) {
    const rows = this.items(m, lev).filter(ep => ep.phase === 'LOADING' && ep.t0 > Date.now());
    return rows.sort((a, b) => a.t0 - b.t0 || a.epochId - b.epochId)[0];
  },
  running(m, lev = 3) {
    const now = Date.now();
    return this.items(m, lev).filter(ep => ep.t0 <= now && now < ep.t0 + 7 * DAY)
      .sort((a, b) => b.t0 - a.t0 || a.epochId - b.epochId)[0];
  },
  displayEpoch(m, lev = 3) {
    return this.running(m, lev) || this.items(m, lev).filter(ep => ep.t0 <= Date.now())
      .sort((a,b) => b.t0 - a.t0 || a.epochId - b.epochId)[0];
  },
  weekStart(now) {
    const week = 7 * DAY, offset = this.policy('epochOffset') * 1000;
    return Math.floor((now - offset) / week) * week + offset;
  },
  nextT0(now = Date.now()) {
    const next = this.weekStart(now) + 7 * DAY;
    return next - now < 3600000 ? next + 7 * DAY : next;
  },
  epochTimes(now = Date.now()) {
    const candidates = FLAGSHIP.map(name => MK[name]).filter(Boolean);
    const run = candidates.map(m => this.running(m)).find(Boolean);
    const load = candidates.map(m => this.loading(m)).filter(Boolean).sort((a, b) => a.t0 - b.t0)[0];
    return [run?.t0 ?? this.weekStart(now), load?.t0 ?? this.nextT0(now)];
  },
  pool(epoch) {
    const vD = asUnits(epoch?.vDecay ?? '0', 6), vT = asUnits(epoch?.vTrend ?? '0', 6);
    return { vD, vT, seeded: Boolean(epoch?.houseSeeded), split: vD + vT ? vD / (vD + vT) : 0.5 };
  },
  phase(ep, fallback = 'No epoch yet') { return ep ? ep.phase.toLowerCase() : fallback; },
  stamp(m, ep, k) {
    if (!ep?.stamps[k]) return null;
    return this.stampPrice(m, ep.stamps[k]);
  },
  stampPrice(m, value) {
    const decimals = this.meta.get(this.index(m))?.szDecimals;
    if (decimals !== undefined) return asUnits(value, 6 - decimals);
    const raw = DATA.chain.oracle_0807[m.name]?.raw;
    if (raw && m.cur.now > 0) {
      const div = Math.round(Math.log10(Number(BigInt(raw)) / m.cur.now));
      if (Number.isFinite(div)) return asUnits(value, div);
    }
    return null;
  },
  dailyPrice(m, time) {
    const index = this.index(m), day = Math.floor(time / DAY);
    const observed = this.daily.get(index + ':' + day);
    if (observed !== undefined) return observed ? this.stampPrice(m, observed) : null;
    const stamp = DATA.epochs?.items?.find(ep => ep.day0 <= day && day <= ep.day0 + 7
      && DATA.epochs.markets.find(row => row.marketId === ep.marketId)?.index === index
      && ep.stamps[day - ep.day0]);
    return stamp ? this.stamp(m, stamp, day - stamp.day0) : null;
  },
  currentWeek(m, t0 = this.weekStart(m.cur.t0)) {
    const price = this.dailyPrice(m, t0);
    if (price !== null) return {t0, S0:price, source:'dailyPx'};
    const snapshot = DATA.markets[m.name]?.currentWeek;
    if (snapshot?.t0 === t0) return snapshot;
    return {t0, S0:m.cur.t0 === t0 ? m.cur.S0 : null};
  },
  async readDaily(block) {
    if (!this.deployed()) return;
    const wanted = new Map();
    for (const [name, data] of Object.entries(DATA.markets)) {
      const index = DATA.chain.oracle_0807[name]?.idx;
      if (index === undefined) continue;
      for (const time of [data.cur.t0, this.weekStart(data.cur.t0)]) {
        const day = Math.floor(time / DAY);
        wanted.set(index + ':' + day, [index, day]);
      }
    }
    const prices = await Promise.allSettled([...wanted].map(async ([key,args]) =>
      [key, (await this.call(this.vault(), 'dailyPx', args, 1, block))[0]]));
    const previous = this.daily;
    this.daily = new Map([...wanted].filter(([key]) => previous.has(key)).map(([key]) => [key, previous.get(key)]));
    for (const price of prices) if (price.status === 'fulfilled') this.daily.set(...price.value);
  },
  liveSplit(ep) {
    if (!ep) return 'No live epoch.';
    if (ep.phase === 'UNMATCHED') return 'No matched deposits.';
    if (ep.phase === 'VOIDED') return 'Voided · deposits refundable.';
    if (ep.phase === 'SETTLED') return 'Settled · DECAY weight ' + (asUnits(ep.wDecay, 18) * 100).toFixed(2) + '%';
    return ep.stamps.filter(Boolean).length <= 2 ? 'D 0 until S2 · split 100 : 100 now'
      : ep.stamps.filter(Boolean).length + '/8 stamps · running';
  },
  stageWeek(count) {
    const live = FLAGSHIP.map(name => this.running(MK[name])).filter(Boolean);
    if (!live.length) return 'No live epoch.';
    if (live.every(ep => ep.phase === 'RUNNING' && ep.stamps.filter(Boolean).length <= 2))
      return T.wk(RUN_T0) + ' · flagships at 100 : 100 until S2';
    return T.wk(RUN_T0) + ' · ' + live.filter(ep => ep.phase === 'RUNNING').length + ' flagships running';
  },
  on(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  },
  value(callback) {
    const key = String(++this.sequence);
    this.local.set(key, callback);
    const text = String(callback()).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return '<!--read:' + key + '-->' + text + '<!--/read-->';
  },
  notify() {
    this.times();
    const seen = new Set();
    const markers = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_COMMENT);
    for (let node = markers.nextNode(); node; node = markers.nextNode()) {
      if (!node.data.startsWith('read:')) continue;
      const key = node.data.slice(5), fn = this.local.get(key);
      if (!fn) continue;
      seen.add(key);
      const next = String(fn());
      const text = node.nextSibling;
      if (text.nodeType === Node.TEXT_NODE) {
        if (text.data !== next) text.data = next;
      } else if (next) node.after(document.createTextNode(next));
    }
    for (const key of this.local.keys()) if (!seen.has(key)) this.local.delete(key);
    for (const fn of this.listeners) fn();
  },
  times() {
    [RUN_T0, LOAD_T0] = this.epochTimes();
  },
  clearView() { this.local.clear(); },
  async rpc(method, params = []) {
    if (!READ_RPC.has(method)) throw new Error('Read method unavailable.');
    const reply = await this.request(SITE_CONFIG.elysium || ELYSIUM.rpcUrls[0], { jsonrpc: '2.0', id: 1, method, params });
    if ('error' in reply) throw new Error('Elysium read failed.');
    return reply.result;
  },
  async request(url, body) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(16000) });
    if (!response.ok) throw new Error('Data read failed.');
    return response.json();
  },
  info(dex) {
    return this.request(SITE_CONFIG.info || 'https://api.hyperliquid.xyz/info',
      dex ? { type: 'metaAndAssetCtxs', dex } : { type: 'metaAndAssetCtxs' });
  },
  async call(to, name, args = [], count = 1, block = 'latest') {
    return abiWords(await this.rpc('eth_call', [{ to: addressOf(to), data: calldata(name, ...args) }, block]), count);
  },
  async head() {
    const block = await this.rpc('eth_getBlockByNumber', ['latest', false]);
    if (!block) throw new Error('Elysium block unavailable.');
    return { tag: block.number, number: Number(BigInt(block.number)), time: Number(BigInt(block.timestamp)) * 1000,
      baseFee: BigInt(block.baseFeePerGas) };
  },
  async viewEpoch(id, block = 'latest') {
    const x = await this.call(this.lens(), 'epochView', [id], 22, block);
    return { epochId: Number(id), marketId: Number(x[0]), t0: Number(x[1]) * 1000, day0: Number(x[2]),
      phase: PHASES[Number(x[5])], stamps: x.slice(6, 14).map(v => v ? String(v) : null),
      vDecay: String(x[14]), vTrend: String(x[15]), hDecay: String(x[16]), hTrend: String(x[17]),
      matched: String(x[18]), wDecay: String(x[19]), houseSeeded: Boolean(x[20]),
      nextVoidAt: x[21] ? Number(x[21]) * 1000 : null };
  },
  async position(id, account, side, block = 'latest') {
    const x = await this.call(this.lens(), 'userView', [id, addressOf(account), side], 9, block);
    return { pri: x[0], reg: x[1], matched: x[2], excess: x[3], claimExcess: x[4], claimPayout: x[5],
      claimRefund: x[6], slot: x[7], unlock: Number(x[8]) * 1000 };
  },
  async marketAt(id, block) {
    const [x, latest] = await Promise.all([
      this.call(this.vault(), 'markets', [id], 4, block),
      this.call(this.lens(), 'latestEpoch', [id], 1, block),
    ]);
    const index = Number(x[0]);
    const old = DATA.epochs.markets.find(m => m.index === index);
    const name = old?.name ?? (this.name(index).startsWith('Index ') ? null : this.name(index));
    return { marketId: id, index, name, leverage: Number(x[1]), permanent: Boolean(x[2]), latestEpoch: Number(latest[0]) };
  },
  async epochsAt(head) {
    if (!this.deployed()) return null;
    const block = head.tag;
    const [[lensVault], [marketCount], [epochCount], [threshold], [bond], [offset], [house], [decay]] = await Promise.all([
      this.call(this.lens(), 'vault', [], 1, block),
      this.call(this.lens(), 'marketCount', [], 1, block),
      this.call(this.lens(), 'epochCount', [], 1, block),
      this.call(this.vault(), 'slotThreshold', [], 1, block),
      this.call(this.vault(), 'marketBond', [], 1, block),
      this.call(this.vault(), 'epochOffset', [], 1, block),
      this.call(this.vault(), 'houseAddress', [], 1, block),
      this.call(this.vault(), 'decayToken', [], 1, block),
    ]);
    if (decodeAddress(lensVault) !== this.vault()) throw new Error('Contract binding mismatch.');
    const sequence = async (count, read) => {
      const out = [];
      for (let id = 1; id <= Number(count); id += 6)
        out.push(...await Promise.all(Array.from({ length: Math.min(6, Number(count) - id + 1) }, (_, k) => read(id + k))));
      return out;
    };
    const [markets, items] = await Promise.all([
      sequence(marketCount, id => this.marketAt(id, block)),
      sequence(epochCount, id => this.viewEpoch(id, block)),
    ]);
    return { ...DATA.epochs, markets, items, params: { slotThreshold: String(threshold), marketBond: String(bond),
      epochOffset: Number(offset), house: decodeAddress(house), decayToken: decodeAddress(decay) } };
  },
  acceptSnapshot(value) {
    if (!value?.markets || !value.chain?.oracle_0807 || !value.epochs
        || !Number.isFinite(Date.parse(value.fetched)) || Date.parse(value.fetched) < Date.parse(DATA.fetched)) return false;
    if (Object.keys(value.markets).some(name => !/^[\w@.:/-]+$/.test(name))) return false;
    if (this.deployed() && !value.epochs.deployed) return false;
    const priorEpochs = DATA.epochs, priorElysium = DATA.chain.elysium_block;
    const snapshotElysium = value.chain.elysium_block;
    Object.assign(DATA, value);
    if (this.sources.elysium?.number > snapshotElysium) {
      DATA.epochs = priorEpochs;
      DATA.chain.elysium_block = priorElysium;
    }
    this.sources.snapshot = value.fetched;
    return true;
  },
  applyInfo(groups) {
    for (const [result, offset] of groups) {
      if (result.status !== 'fulfilled') continue;
      const [meta, ctx] = result.value || [];
      if (!Array.isArray(meta?.universe) || !Array.isArray(ctx)) continue;
      meta.universe.forEach((asset, i) => {
        if (typeof asset.name !== 'string' || !/^[\w@.:/-]+$/.test(asset.name)) return;
        const now = Number(ctx[i]?.oraclePx), szDecimals = Number(asset.szDecimals);
        if (!Number.isInteger(szDecimals) || szDecimals < 0 || szDecimals > 20) return;
        this.meta.set(offset + i, { name: asset.name, szDecimals, now: now > 0 && Number.isFinite(now) ? now : null });
      });
      this.sources.oracle = new Date().toISOString();
    }
  },
  addMarket(row) {
    const known = MARKETS.find(m => this.index(m) === row.index);
    const name = this.name(row.index);
    if (known) {
      if (known.slug.startsWith('index-') && !name.startsWith('Index ') && known.name !== name) {
        delete MK[known.name];
        known.name = known.label = name;
        MK[name] = known;
      }
      return;
    }
    const meta = this.meta.get(row.index), latest = DATA.epochs.items.find(ep => ep.epochId === row.latestEpoch);
    const raw = latest?.stamps[0], stamp = raw && meta ? asUnits(raw, 6 - meta.szDecimals) : null;
    const now = meta?.now ?? stamp;
    const m = { name, label: name, slug: 'index-' + row.index, kind: '', idx0807: row.index,
      weeks: [], flagship: false, cur: { t0: latest?.t0 ?? T.day0, S0: stamp, now, hourly: [] } };
    MK[name] = m;
    MARKETS.push(m);
  },
  syncMarkets() {
    for (const [name, data] of Object.entries(DATA.markets)) {
      const m = MK[name];
      if (!m) continue;
      Object.assign(m.cur, data.cur);
      const candidate = this.meta.get(this.index(m))?.now;
      if (candidate) m.cur.now = candidate;
      if (m.history !== data.weeks) {
        const recent = recentWeeks(data.weeks);
        const same = recent.length === m.weeks.length && recent.every((week, i) => {
          const prior = m.weeks[i];
          return week.t0 === prior.t0 && week.S.every((p, k) => prior.S[k] === p);
        });
        if (!same) m.weeks.splice(0, m.weeks.length, ...recent.map(w => ({ ...w, run: DC.run(w.S) })));
        m.history = data.weeks;
      }
    }
    for (const row of DATA.epochs?.markets || []) this.addMarket(row);
    for (const m of MARKETS) {
      const now = this.meta.get(this.index(m))?.now;
      if (now) m.cur.now = now;
    }
  },
  refresh() {
    // a read already running may have started before the caller's change; queue one read after it
    if (this.inFlight) return this.queued ||= this.inFlight.catch(() => {}).then(() => { this.queued = null; return this.refresh(); });
    this.inFlight = this.read().finally(() => { this.inFlight = null; });
    return this.inFlight;
  },
  async read() {
    const [snapshot, head, normal, xyz] = await Promise.allSettled([
      fetch('snapshot.json', { cache: 'no-store', signal: AbortSignal.timeout(12000) }).then(r => {
        if (!r.ok) throw new Error('Snapshot unavailable.');
        return r.json();
      }),
      this.head(), this.info(), this.info('xyz'),
    ]);
    if (snapshot.status === 'fulfilled') this.acceptSnapshot(snapshot.value);
    this.applyInfo([[normal, 0], [xyz, 10000]]);
    if (head.status === 'fulfilled' && head.value.number >= DATA.chain.elysium_block) {
      this.sources.elysium = head.value;
      DATA.chain.elysium_block = head.value.number;
      try {
        const epochs = await this.epochsAt(head.value);
        if (epochs) DATA.epochs = epochs;
        await this.readDaily(head.value.tag);
      } catch (_) {
        // Keep the most recent complete set of contract reads.
      }
    }
    this.syncMarkets();
    this.notify();
  },
  start() {
    this.syncMarkets();
    this.times();
    const refresh = () => this.refresh().catch(() => {});
    const repeat = () => { refresh().finally(() => setTimeout(repeat, 30000)); };
    // Initial painting uses the inlined snapshot.
    setTimeout(repeat, 800);
  },
};
