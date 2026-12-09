'use strict';

const inputRaw = (value, decimals) => {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!match || (match[2] || '').length > decimals) throw new Error('Enter a valid amount.');
  const raw = BigInt(match[1]) * 10n ** BigInt(decimals) + BigInt((match[2] || '').padEnd(decimals, '0'));
  if (!raw || raw >= 1n << 256n) throw new Error('Enter a valid amount.');
  return raw;
};
const walletError = error => {
  if (Number(error?.code) === 4001) return 'Wallet request rejected.';
  if (/revert|execution failed/i.test(error?.message || '')) return 'Transaction reverted.';
  return typeof error?.message === 'string'
    ? error.message.replace(/https?:\/\/\S+/g, '').slice(0, 120) : 'Wallet request failed.';
};

const Wallet = {
  providers: new Map(),
  provider: null,
  account: null,
  menu: null,
  pending: false,
  state: '',
  context: null,
  announce(event) {
    const { info, provider } = event.detail || {};
    if (!provider || typeof provider.request !== 'function' || typeof info?.uuid !== 'string'
        || typeof info.name !== 'string' || this.providers.has(info.uuid)) return;
    this.providers.set(info.uuid, { info: { name: info.name.slice(0, 48), icon: info.icon }, provider });
    this.drawProviders();
  },
  short() { return this.account ? this.account.slice(0, 6) + '…' + this.account.slice(-4) : 'Connect'; },
  changed() {
    document.querySelectorAll('#btn-connect, [data-connect]').forEach(node => { node.textContent = this.short(); });
    document.dispatchEvent(new Event('decay:wallet'));
  },
  async network(provider = this.provider) {
    const expected = BigInt(ELYSIUM.chainId);
    if (BigInt(await provider.request({ method: 'eth_chainId' })) === expected) return;
    const params = [{ chainId: ELYSIUM.chainId }];
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params });
    } catch (error) {
      if (Number(error?.code) !== 4902) throw error;
      await provider.request({ method: 'wallet_addEthereumChain', params: [ELYSIUM] });
      if (BigInt(await provider.request({ method: 'eth_chainId' })) !== expected)
        await provider.request({ method: 'wallet_switchEthereumChain', params });
    }
    if (BigInt(await provider.request({ method: 'eth_chainId' })) !== expected)
      throw new Error('Switch your wallet to Elysium.');
  },
  async connect(provider) {
    const [account] = await provider.request({ method: 'eth_requestAccounts' });
    const owner = addressOf(account);
    await this.network(provider);
    this.provider = provider;
    this.account = owner;
    provider.on?.('accountsChanged', accounts => {
      if (this.provider !== provider) return;
      this.account = accounts.length ? addressOf(accounts[0]) : null;
      this.changed();
    });
    provider.on?.('chainChanged', () => { if (this.provider === provider) this.changed(); });
    this.changed();
  },
  panel(title) {
    this.menu?.close();
    const modal = el('div', 'modal');
    const card = el('div', 'modal-card', `<div class="modal-h"><b>${title}</b><button class="x" aria-label="Close">×</button></div>
      <p class="muted">Chain 99901 · gas in HYPE</p><div class="wallets"></div><p class="fine" role="status"></p>`);
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', title);
    card.style.maxHeight = 'calc(100vh - 32px)';
    card.style.overflowY = 'auto';
    modal.append(card);
    document.body.append(modal);
    const close = () => {
      modal.remove();
      document.removeEventListener('keydown', escape);
      if (this.menu?.modal === modal) this.menu = null;
    };
    const escape = event => { if (event.key === 'Escape') close(); };
    $('.x', card).onclick = close;
    modal.onclick = event => { if (event.target === modal) close(); };
    document.addEventListener('keydown', escape);
    const menu = { modal, card, list: $('.wallets', card), status: $('[role="status"]', card), close };
    this.menu = menu;
    return menu;
  },
  open(after) {
    if (this.account && after) {
      after?.();
      return;
    }
    const menu = this.panel('Connect to Elysium');
    menu.status.before(el('p', 'fine', 'decay never holds your keys. Deposits go to the DecayVault contract on Elysium.'));
    menu.connect = async entry => {
      menu.status.textContent = 'Waiting for wallet…';
      for (const button of menu.list.querySelectorAll('button')) button.disabled = true;
      try {
        await this.connect(entry.provider);
        menu.close();
        after?.();
      } catch (error) {
        menu.status.textContent = walletError(error);
        for (const button of menu.list.querySelectorAll('button')) button.disabled = false;
      }
    };
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    this.drawProviders();
  },
  drawProviders() {
    const menu = this.menu;
    if (!menu?.connect) return;
    const entries = Array.from(this.providers.values());
    if (!entries.length && window.ethereum?.request)
      entries.push({ info: { name: 'Browser wallet' }, provider: window.ethereum });
    const buttons = entries.map(entry => {
      const button = el('button', 'wallet');
      const name = el('span');
      name.textContent = entry.info.name;
      const icon = entry.info.icon;
      if (typeof icon === 'string' && /^data:image\/(png|jpeg|webp|svg\+xml);/i.test(icon)) {
        const image = el('img');
        image.src = icon;
        image.alt = '';
        image.width = image.height = 18;
        image.style.verticalAlign = 'middle';
        image.style.marginRight = '8px';
        name.prepend(image);
      }
      button.append(name, el('span', '', '→'));
      button.onclick = () => menu.connect(entry);
      return button;
    });
    if (!buttons.length) buttons.push(el('p', 'fine', 'Install an Elysium-compatible browser wallet to connect.'));
    menu.list.replaceChildren(...buttons);
  },
  status(text, node) {
    this.state = text;
    if (node?.isConnected) node.textContent = text;
  },
  async run(action, node) {
    if (!this.account) { this.open(() => this.changed()); return false; }
    if (this.pending) { this.status('Another transaction is in progress.', node); return false; }
    this.pending = true;
    const provider = this.provider, account = this.account;
    const check = () => {
      if (this.account !== account || this.provider !== provider) throw new Error('Wallet account changed.');
    };
    try {
      if (!Adapter.deployed()) throw new Error('Contracts are not deployed.');
      await this.network(provider);
      check();
      const head = await Adapter.head(), vault = Adapter.vault();
      await action({ account, vault, head, send: async (target, method, args) => {
        check();
        await this.network(provider);
        check();
        const [tip, gas] = await Promise.all([Adapter.head(), Adapter.rpc('eth_gasPrice')]);
        const price = BigInt(gas) > tip.baseFee ? BigInt(gas) : tip.baseFee;
        const tx = { from: account, to: addressOf(target), data: calldata(method, ...args), value: '0x0',
          maxFeePerGas: hexQuantity((price * 6n + 4n) / 5n), maxPriorityFeePerGas: '0x0' };
        this.status('Confirm in wallet…', node);
        check();
        const hash = await provider.request({ method: 'eth_sendTransaction', params: [tx] });
        if (typeof hash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error('Invalid transaction receipt.');
        this.status('Transaction pending…', node);
        await this.receipt(hash);
      } });
      this.status('Transaction included.', node);
      // the transaction is on chain; a failed page read afterwards must not report it as failed
      await Adapter.refresh().catch(() => {});
      return true;
    } catch (error) {
      this.status(walletError(error), node);
      return false;
    } finally {
      this.pending = false;
    }
  },
  async receipt(hash) {
    for (let attempt = 0; attempt < 120; attempt++) {
      // a rate-limited or timed-out read says nothing about the transaction: keep waiting for its receipt
      const receipt = await Adapter.rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
      if (receipt) {
        if (BigInt(receipt.status) !== 1n) throw new Error('Transaction reverted.');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error('Transaction still pending.');
  },
  async allowance(ctx, token, amount) {
    const [balance] = await Adapter.call(token, 'balanceOf', [ctx.account]);
    if (balance < amount) throw new Error('Insufficient token balance.');
    const [allowed] = await Adapter.call(token, 'allowance', [ctx.account, ctx.vault]);
    if (allowed < amount) await ctx.send(token, 'approve', [ctx.vault, amount]);
  },
  async token(ctx, kind) {
    const token = decodeAddress((await Adapter.call(ctx.vault, kind))[0]);
    if (kind === 'decayToken' && token === ZERO_ADDRESS) throw new Error(TOKEN_WAIT);
    return token;
  },
  async epoch(ctx, id) { return Adapter.viewEpoch(Number(id), ctx.head.tag); },
  deposit(epochId, side, input, priority, node) {
    return this.run(async ctx => {
      if (!epochId || ![0, 1].includes(side)) throw new Error('Pick an open epoch and a side.');
      const amount = inputRaw(input, 6);
      const ep = await this.epoch(ctx, epochId);
      this.checkLoading(ep, ctx.head.time);
      const [min] = await Adapter.call(ctx.vault, 'minDeposit');
      if (amount < min) throw new Error('Minimum deposit is 1 USDC.');
      if (priority) await this.checkThreshold(ctx);
      await this.allowance(ctx, await this.token(ctx, 'usdc'), amount);
      this.checkLoading(await Adapter.viewEpoch(epochId), (await Adapter.head()).time);
      await ctx.send(ctx.vault, 'deposit', [epochId, side, amount, Number(priority)]);
    }, node);
  },
  createMarket(index, leverage, permanent, node) {
    return this.run(async ctx => {
      if (!Number.isInteger(index) || ![2, 3, 5].includes(leverage)) throw new Error('Pick a market and leverage.');
      const token = await this.token(ctx, 'decayToken');
      const [verified] = await Adapter.call(ctx.vault, 'verifiedIndex', [index]);
      if (!verified) throw new Error('Oracle index is not verified.');
      const [bond] = await Adapter.call(ctx.vault, 'marketBond');
      await this.allowance(ctx, token, bond);
      await ctx.send(ctx.vault, 'createMarket', [index, leverage, Number(permanent)]);
    }, node);
  },
  async checkThreshold(ctx) {
    await this.token(ctx, 'decayToken');
    const [[slot], [min]] = await Promise.all([
      Adapter.call(ctx.vault, 'slotLocked', [ctx.account]), Adapter.call(ctx.vault, 'slotThreshold'),
    ]);
    if (slot < min) throw new Error('Register the required DECAY first.');
  },
  checkLoading(epoch, now) {
    if (epoch.phase !== 'LOADING' || now >= epoch.t0) throw new Error('Deposits are closed.');
  },
  async bondAvailable(ep, market, now) {
    if (!market || market.permanent) return 0n;
    return this.bondFrom(ep, await Adapter.call(Adapter.vault(), 'epochs', [ep.epochId], 13), now);
  },
  // DecayVault.epochs(): word 11 is the bond, word 12 whether it was taken back; it comes back once the run has ended
  bondFrom(ep, state, now) {
    const ended = ep.phase === 'SETTLED' || ep.phase === 'VOIDED' || (now >= ep.t0 && BigInt(ep.matched) === 0n);
    return ended && !state[12] ? state[11] : 0n;
  },
  async epochAction(action, id, side, node) {
    return this.run(async ctx => {
      const epoch = await this.epoch(ctx, id);
      const market = DATA.epochs.markets.find(m => m.marketId === epoch.marketId);
      if (action === 'upgradeToPriority') {
        this.checkLoading(epoch, ctx.head.time);
        await this.checkThreshold(ctx);
      } else if (action === 'settle') {
        if (epoch.phase !== 'RUNNING' || !BigInt(epoch.matched) || !epoch.stamps.every(Boolean))
          throw new Error('Eight stamps and matched deposits are required.');
      } else if (action === 'voidEpoch') {
        const step = epoch.stamps.findIndex((stamp, i) => !stamp && ctx.head.time > epoch.t0 + i * DAY + 7200000);
        if (!epoch.nextVoidAt || ctx.head.time < epoch.nextVoidAt || step < 0
            || !['RUNNING', 'UNMATCHED'].includes(epoch.phase)) throw new Error('This epoch cannot be voided yet.');
        await ctx.send(ctx.vault, action, [id, step]);
        return;
      } else if (action === 'claimBond') {
        if (!await this.bondAvailable(epoch, market, ctx.head.time)) throw new Error('There is no bond to claim.');
      } else {
        const quote = await Adapter.position(id, ctx.account, side, ctx.head.tag);
        if ((epoch.phase === 'VOIDED' && action === 'claimExcess') || !(quote[action] > 0n))
          throw new Error('There is nothing to claim.');
      }
      await ctx.send(ctx.vault, action, ['upgradeToPriority','claimExcess','claimPayout','claimRefund'].includes(action) ? [id, side] : [id]);
    }, node);
  },
  slotAction(action, value, node) {
    return this.run(async ctx => {
      const amount = inputRaw(value, 18);
      if (action === 'registerSlot') {
        await this.allowance(ctx, await this.token(ctx, 'decayToken'), amount);
      } else {
        const [[locked], [unlock]] = await Promise.all([
          Adapter.call(ctx.vault, 'slotLocked', [ctx.account]), Adapter.call(ctx.vault, 'slotUnlockTime', [ctx.account]),
        ]);
        if (ctx.head.time < Number(unlock) * 1000) throw new Error('This slot is still locked.');
        if (amount > locked) throw new Error('Amount exceeds your registered balance.');
      }
      await ctx.send(ctx.vault, action, [amount]);
    }, node);
  },
  openNext(id, node) {
    return this.run(async ctx => {
      const market = await Adapter.call(ctx.vault, 'markets', [id], 4);
      if (!market[2]) throw new Error('Choose a permanent market.');
      const [t0] = await Adapter.call(ctx.vault, 'nextT0', [Math.floor(ctx.head.time / 1000)]);
      const [existing] = await Adapter.call(ctx.vault, 'epochOf', [id, t0]);
      if (existing) throw new Error('The next epoch is already open.');
      await ctx.send(ctx.vault, 'openNextEpoch', [id]);
    }, node);
  },
};
window.addEventListener('eip6963:announceProvider', event => Wallet.announce(event));
