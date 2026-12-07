/* Docs: the decay rule book, set as an engineering specification (DCY-1) */
/* Annex A: copied line for line from the contract source; file and lines are kept beside each excerpt */
const DX_SOL = {
  relay: `    function stamp(uint32 index, RetryParams calldata rt) external payable returns (uint256 msgNum) {
        uint256 day = _stampDay();
        (uint64 px, bool newlyRecorded) = _record(index, day);
        msgNum = _send(rt, abi.encodeCall(IDecayVault.recordStep, (index, day, px)));
        emit Stamped(msgNum, index, day, px, newlyRecorded);
    }

    function stampBatch(uint32[] calldata indices, RetryParams calldata rt) external payable returns (uint256 msgNum) {
        uint256 length = indices.length;
        if (length == 0) revert EmptyBatch();
        uint256 day = _stampDay();
        uint64[] memory prices = new uint64[](length);
        bool[] memory newlyRecorded = new bool[](length);
        for (uint256 i; i < length; ++i) {
            uint32 index = indices[i];
            for (uint256 j; j < i; ++j) {
                if (indices[j] == index) revert DuplicateIndex(index);
            }
            (prices[i], newlyRecorded[i]) = _record(index, day);
        }
        msgNum = _send(rt, abi.encodeCall(IDecayVault.recordStepBatch, (indices, day, prices)));
        emit BatchStamped(msgNum, day, indices, prices, newlyRecorded);
    }

    function verifyIndex(uint32 index, RetryParams calldata rt) external payable returns (uint256 msgNum) {
        _price(index);
        msgNum = _send(rt, abi.encodeCall(IDecayVault.markIndexVerified, (index)));
        emit IndexVerified(msgNum, index);
    }

    function _stampDay() private view returns (uint256 day) {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp % 1 days >= ABORT) revert StampDeadlinePassed();
        return block.timestamp / 1 days;
    }

    function _record(uint32 index, uint256 day) private returns (uint64 px, bool initialized) {
        px = recordedPx[index][day];
        if (px != 0) return (px, false);
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp % 1 days >= WINDOW) revert StampWindowClosed();
        px = _price(index);
        recordedPx[index][day] = px;
        return (px, true);
    }`,
  record: `    function recordStep(uint32 index, uint256 day, uint64 px) external onlyRelayAlias {
        _record(index, day, px);
    }

    function recordStepBatch(uint32[] calldata indices, uint256 day, uint64[] calldata prices) external onlyRelayAlias {
        if (indices.length == 0 || indices.length != prices.length) revert InvalidBatch();
        for (uint256 i; i < indices.length; ++i) {
            _record(indices[i], day, prices[i]);
        }
    }

    function markIndexVerified(uint32 index) external onlyRelayAlias {
        _verify(index);
    }

    function _record(uint32 index, uint256 day, uint64 px) private {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > day * 1 days + ABORT) revert StampDeadlinePassed();
        if (px == 0 || dailyPx[index][day] != 0) revert InvalidStamp();
        dailyPx[index][day] = px;
        _verify(index);
        emit StepReceived(index, day, px, msg.sender);
    }`,
  settle: `    function settle(uint256 epochId) external {
        Epoch storage e = _epoch(epochId);
        if (e.state != State.ACTIVE || _matchedPool(e) == 0) revert CannotSettle();
        Market storage m = _markets[e.marketId];
        uint64[8] memory prices;
        for (uint256 k; k < prices.length; ++k) {
            uint64 px = dailyPx[m.index][e.day0 + k];
            if (px == 0) revert CannotSettle();
            prices[k] = px;
        }
        e.wDecay = DecayMath.weight(prices, m.leverage);
        e.state = State.SETTLED;
        emit EpochSettled(epochId, e.wDecay);
    }

    function voidEpoch(uint256 epochId, uint8 k) external {
        Epoch storage e = _epoch(epochId);
        if (
            // forge-lint: disable-next-line(block-timestamp)
            e.state != State.ACTIVE || k > 7 || block.timestamp <= e.t0 + uint256(k) * 1 days + ABORT
                || dailyPx[_markets[e.marketId].index][e.day0 + k] != 0
        ) revert CannotVoid();
        e.state = State.VOIDED;
        emit EpochVoided(epochId, k);
    }

    function claimPayout(uint256 epochId, Side side) external nonReentrant returns (uint256 amount) {
        Epoch storage e = _epoch(epochId);
        Position storage p = _positions[epochId][msg.sender][side];
        if (e.state != State.SETTLED || p.payoutClaimed) revert CannotClaim();
        (uint256 matched,) = _allocation(e, p, side);
        amount = DecayMath.payout(matched, side == Side.DECAY ? e.wDecay : 1e18 - e.wDecay);
        p.payoutClaimed = true;
        _send(usdc, msg.sender, amount);
        emit PayoutClaimed(epochId, msg.sender, side, amount);
    }

    function claimRefund(uint256 epochId, Side side) external nonReentrant returns (uint256 amount) {
        Epoch storage e = _epoch(epochId);
        Position storage p = _positions[epochId][msg.sender][side];
        if (e.state != State.VOIDED || p.refunded) revert CannotClaim();
        amount = uint256(p.pri) + p.reg - p.claimedExcess;
        p.refunded = true;
        _send(usdc, msg.sender, amount);
        emit Refunded(epochId, msg.sender, side, amount);
    }`
};
const DX_SRC = [['RelayOracle.sol', 43, 87, 'relay', 'stamp · stampBatch · verifyIndex · _stampDay · _record'], ['DecayVault.sol', 188, 210, 'vault', 'recordStep · recordStepBatch · markIndexVerified · _record'], ['DecayVault.sol', 356, 401, 'vault', 'settle · voidEpoch · claimPayout · claimRefund']];

/* Annex C and D: every external function and custom error in contracts/src, with its lines */
const DX_FN = [
  ['RelayOracle.sol', 'stamp(index, rt)', 43, 48, 'Any account with no code, sending for itself, until 02:00 UTC. Keeps the first 0x0807 read of the day between 00:00 and 00:10, or reuses it, and sends it to the vault in a retryable ticket paid from msg.value.', 'StampDeadlinePassed · StampWindowClosed · InvalidPrice · InvalidRefundAddress · InsufficientFee'],
  ['RelayOracle.sol', 'stampBatch(indices, rt)', 50, 65, 'The same for several indexes in one ticket.', 'EmptyBatch · DuplicateIndex · StampDeadlinePassed · StampWindowClosed · InvalidPrice · InvalidRefundAddress · InsufficientFee'],
  ['RelayOracle.sol', 'verifyIndex(index, rt)', 67, 71, 'Any account with no code, at any time. Checks that the index returns a price and tells the vault it can be opened.', 'InvalidPrice · InvalidRefundAddress · InsufficientFee'],
  ['DecayVault.sol', 'recordStep(index, day, px)', 188, 190, 'RelayOracle\'s L1 alias only. Stores dailyPx[index][day] if it arrives by 02:00 and the key is empty.', 'UnauthorizedRelay · StampDeadlinePassed · InvalidStamp'],
  ['DecayVault.sol', 'recordStepBatch(indices, day, prices)', 192, 197, 'RelayOracle\'s L1 alias only. Stores every price of a batch, or none.', 'UnauthorizedRelay · InvalidBatch · StampDeadlinePassed · InvalidStamp'],
  ['DecayVault.sol', 'markIndexVerified(index)', 199, 201, 'RelayOracle\'s L1 alias only. Lets markets open on the index.', 'UnauthorizedRelay'],
  ['DecayVault.sol', 'nextT0(timestamp)', 218, 222, 'View. The next epochOffset boundary at least an hour after the timestamp.', ''],
  ['DecayVault.sol', 'setDecayToken(token)', 224, 232, 'Only tokenSetter, once. Links $DECAY permanently.', 'UnauthorizedSetter · TokenAlreadySet · InvalidConfiguration'],
  ['DecayVault.sol', 'createMarket(index, leverage, permanent)', 234, 244, 'Anyone, on a verified index at 2, 3 or 5×. Takes marketBond $DECAY and opens the first epoch at nextT0. A permanent listing sends the bond to 0x…dEaD.', 'TokenNotSet · UnverifiedIndex · InvalidLeverage · TokenTransfer'],
  ['DecayVault.sol', 'openNextEpoch(marketId)', 246, 249, 'Anyone, on a permanent market. Opens the epoch at nextT0.', 'UnknownMarket · MarketNotPermanent · EpochAlreadyOpened'],
  ['DecayVault.sol', 'registerSlot(amount)', 273, 278, 'Anyone. Locks $DECAY in the vault for SLOT-30.', 'TokenNotSet · TokenTransfer'],
  ['DecayVault.sol', 'unlockSlot(amount)', 280, 287, 'The slot\'s own wallet, after its unlock time. Returns the $DECAY.', 'SlotStillLocked · InsufficientSlot · TokenTransfer'],
  ['DecayVault.sol', 'deposit(epochId, side, amount, priority)', 294, 320, 'Anyone, on its own position, before t0, at least 1 USDC. A priority deposit needs slotThreshold $DECAY registered and locks the slot until t0.', 'UnknownEpoch · DepositClosed · BelowMinimum · VolumeOverflow · SlotThreshold · TokenTransfer'],
  ['DecayVault.sol', 'upgradeToPriority(epochId, side)', 322, 332, 'The position\'s own wallet, before t0. Moves its regular deposit to priority.', 'UnknownEpoch · DepositClosed · SlotThreshold'],
  ['DecayVault.sol', 'claimExcess(epochId, side)', 344, 354, 'The position\'s own wallet, from t0. Pays the part that did not match.', 'UnknownEpoch · CannotClaim · TokenTransfer'],
  ['DecayVault.sol', 'settle(epochId)', 356, 369, 'Anyone, once all eight stamps are stored and M is above zero. Fixes w and marks the epoch SETTLED.', 'UnknownEpoch · CannotSettle'],
  ['DecayVault.sol', 'voidEpoch(epochId, k)', 371, 380, 'Anyone, while stamp k is still missing two hours after its midnight. Marks the epoch VOIDED.', 'UnknownEpoch · CannotVoid'],
  ['DecayVault.sol', 'claimPayout(epochId, side)', 382, 391, 'The position\'s own wallet, once settled. Pays 2 · matched · the side\'s weight.', 'UnknownEpoch · CannotClaim · TokenTransfer'],
  ['DecayVault.sol', 'claimRefund(epochId, side)', 393, 401, 'The position\'s own wallet, once voided. Pays its deposits less any excess already claimed.', 'UnknownEpoch · CannotClaim · TokenTransfer'],
  ['DecayVault.sol', 'claimBond(epochId)', 403, 413, 'Anyone, on a one-run market. Pays the bond to the market\'s opener once the epoch is settled, voided, or unmatched after t0.', 'UnknownEpoch · CannotClaim · TokenTransfer'],
  ['DecayLens.sol', 'epochView(epochId)', 56, 81, 'View. Phase, the eight stamps, side and priority totals, M, w, the house label and the next void time.', 'UnknownEpoch'],
  ['DecayLens.sol', 'userView(epochId, user, side)', 83, 107, 'View. Deposits, matched and excess amounts, what can be claimed now, and the slot.', 'UnknownEpoch'],
];
const DX_ERR = [
  ['ZeroAddress()', 'RelayOracle.sol', 22, 'constructor', 'the inbox or the vault is the zero address'],
  ['StampWindowClosed()', 'RelayOracle.sol', 23, '_record', 'a first read of the day after 00:10 UTC'],
  ['StampDeadlinePassed()', 'RelayOracle.sol', 24, '_stampDay', 'a send at or after 02:00 UTC'],
  ['InvalidPrice(uint32)', 'RelayOracle.sol', 25, '_price', '0x0807 failed, returned zero, or more than 64 bits'],
  ['EmptyBatch()', 'RelayOracle.sol', 26, 'stampBatch', 'no indexes'],
  ['DuplicateIndex(uint32)', 'RelayOracle.sol', 27, 'stampBatch', 'the same index twice in a batch'],
  ['InsufficientFee()', 'RelayOracle.sol', 28, '_send', 'msg.value below gas limit · fee plus the submission fee'],
  ['InvalidRefundAddress()', 'RelayOracle.sol', 29, '_send', 'the sender has code, is not the origin, or is not refundTo'],
  ['InvalidConfiguration()', 'DecayVault.sol', 86, 'constructor · setDecayToken', 'an invalid address, a zero threshold or bond, or a bad offset. The linked token also needs code.'],
  ['UnauthorizedRelay()', 'DecayVault.sol', 90, 'onlyRelayAlias', 'the caller is not RelayOracle\'s L1 alias'],
  ['UnauthorizedSetter()', 'DecayVault.sol', 87, 'setDecayToken', 'the caller did not deploy the vault'],
  ['TokenAlreadySet()', 'DecayVault.sol', 88, 'setDecayToken', 'the token address is already fixed'],
  ['TokenNotSet()', 'DecayVault.sol', 89, 'registerSlot · createMarket', 'the vault has not linked $DECAY'],
  ['InvalidBatch()', 'DecayVault.sol', 91, 'recordStepBatch', 'empty, or indexes and prices differ in length'],
  ['InvalidStamp()', 'DecayVault.sol', 92, '_record', 'a zero price, or the key is already stored'],
  ['StampDeadlinePassed()', 'DecayVault.sol', 93, '_record', 'arrival more than 2 hours after the day\'s 00:00'],
  ['UnknownMarket()', 'DecayVault.sol', 94, '_market', 'no such market'],
  ['UnknownEpoch()', 'DecayVault.sol', 95, '_epoch', 'no such epoch'],
  ['UnverifiedIndex()', 'DecayVault.sol', 96, 'createMarket', 'the index has not been verified'],
  ['InvalidLeverage()', 'DecayVault.sol', 97, 'createMarket', 'leverage other than 2, 3 or 5'],
  ['EpochAlreadyOpened()', 'DecayVault.sol', 98, '_open', 'that week is already open'],
  ['MarketNotPermanent()', 'DecayVault.sol', 99, 'openNextEpoch', 'a one-run market'],
  ['DepositClosed()', 'DecayVault.sol', 100, '_checkLoading', 'the epoch has started or ended'],
  ['BelowMinimum()', 'DecayVault.sol', 101, 'deposit', 'under 1 USDC'],
  ['VolumeOverflow()', 'DecayVault.sol', 102, 'deposit', 'an amount over 128 bits'],
  ['SlotThreshold()', 'DecayVault.sol', 103, '_lockFor', 'a priority deposit with too little $DECAY registered'],
  ['SlotStillLocked()', 'DecayVault.sol', 104, 'unlockSlot', 'before the slot\'s unlock time'],
  ['InsufficientSlot()', 'DecayVault.sol', 105, 'unlockSlot', 'more than the slot holds'],
  ['CannotSettle()', 'DecayVault.sol', 106, 'settle', 'already settled or voided, M is zero, or a stamp is missing'],
  ['CannotVoid()', 'DecayVault.sol', 107, 'voidEpoch', 'already settled or voided, k over 7, too early, or the stamp is there'],
  ['CannotClaim()', 'DecayVault.sol', 108, 'claim*', 'too early, the wrong phase, or already paid'],
  ['TokenTransfer()', 'DecayVault.sol', 109, '_receive · _send', 'a transfer returned false or the balances moved by another amount'],
  ['ReentrantCall()', 'DecayVault.sol', 110, 'nonReentrant', 'a call back into the vault during a transfer'],
  ['ZeroVault()', 'DecayLens.sol', 49, 'constructor', 'the vault is the zero address'],
  ['InvalidLeverage()', 'DecayMath.sol', 10, 'weight', 'leverage other than 2, 3 or 5'],
  ['MissingPrice()', 'DecayMath.sol', 11, 'weight', 'a zero stamp'],
];
/* Clause 12: measured on copies of HyperEVM 52,698,222 and Elysium 14,166,509 (receipt gasUsed, each call its own transaction) */
const DX_GAS = [['deposit', '77,755 – 158,982'], ['upgradeToPriority', '46,232 – 66,290'], ['registerSlot', '50,646 – 84,846'], ['unlockSlot', '45,924 – 50,724'], ['createMarket', '204,916 – 221,964'], ['openNextEpoch', '129,818 – 164,018'],
  ['settle', '89,534 – 89,560'], ['voidEpoch', '41,821'], ['claimExcess', '41,720 – 97,628'], ['claimPayout', '93,361 – 96,145'], ['claimRefund', '90,715 – 90,727'], ['claimBond', '76,666 – 81,147']];
const DX_BATCH = ['50,036', '77,610', '105,184', '132,758', '160,356', '187,942', '215,528', '243,114', '270,700', '298,286'];

function dxAt(kind) {
  const c = Adapter.deployed() ? DATA.epochs.contracts : null, a = c && c[kind];
  if (!a || !/^0x[0-9a-fA-F]{40}$/.test(a)) return '';
  const base = kind === 'relay' ? 'https://hyperevmscan.io' : ELYSIUM.blockExplorerUrls[0];
  return `<a href="${base}/address/${a}" target="_blank" rel="noopener">${a.slice(0, 6)}…${a.slice(-4)}</a>`;
}
/* a ' · ' list that breaks only between items: each item keeps its own separator, and no item splits */
const dxList = parts => parts.filter(Boolean).map((p, i, all) => `<span class="dx-nw">${p}${i < all.length - 1 ? ' ·' : ''}</span>`).join(' ');

function dxSol(src) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const KW = new Set('function external public pure view returns return require if for memory storage calldata constant mapping emit payable private internal revert modifier'.split(' '));
  const TY = new Set('bool bytes address uint256 uint64 uint32 uint8 uint128 int256 IInbox Epoch Position State Side Market RetryParams IDecayVault DecayMath'.split(' '));
  const re = /(\/\/[^\n]*)|("[^"]*")|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:e\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)(?=\s*\()|([A-Za-z_][A-Za-z0-9_]*)|([\s\S])/g;
  let out = '', m;
  while ((m = re.exec(src))) {
    if (m[1]) out += `<i class="c">${esc(m[1])}</i>`;
    else if (m[2]) out += `<i class="s">${esc(m[2])}</i>`;
    else if (m[3]) out += `<i class="n">${m[3]}</i>`;
    else if (m[4]) out += KW.has(m[4]) ? `<i class="k">${m[4]}</i>` : TY.has(m[4]) ? `<i class="t">${m[4]}</i>` : `<i class="f">${m[4]}</i>`;
    else if (m[5]) out += KW.has(m[5]) ? `<i class="k">${m[5]}</i>` : TY.has(m[5]) ? `<i class="t">${m[5]}</i>` : m[5];
    else out += esc(m[6]);
  }
  return out.split('\n').map(l => `<span class="ln">${l || ' '}</span>`).join('');
}

PAGES.docs = {
  title: 'Docs',
  mount(root) {
    const R = TK_RULES, nv = MK['xyz:NVDA'];
    const wk = nv.weeks.find(w => w.t0 === RUN_T0 - 7 * DAY) || nv.weeks[nv.weeks.length - 1], S = wk.S, run = wk.run, pay = DC.payout(run.D);
    const CL = [['scope', '1', 'Scope'], ['rule', '2', 'The rule'], ['example', '3', 'Worked example'], ['path', '4', 'Stamp path'], ['timing', '5', 'Timing'], ['load', '6', 'Loading and matching'],
      ['priority', '7', 'Priority · SLOT-30'], ['open', '8', 'Opening markets'], ['seed', '9', 'HOUSE-SEEDED'], ['limits', '10', 'Limits'],
      ['access', '11', 'Access and funds'], ['gas', '12', 'Gas and running cost'], ['agents', '13', 'Agent tools'], ['relayer', '14', 'Backup relayer'],
      ['code', 'A', 'Contract excerpts'], ['terms', 'B', 'Glossary'], ['fns', 'C', 'Functions'], ['errs', 'D', 'Errors']];
    const DESC = { scope: 'What a decay week is and who gets paid', rule: 'R<sub>lin</sub>, R<sub>comp</sub>, D and the SAT-500 split', example: `xyz:NVDA ${T.wk(wk.t0)}, day by day`, path: '0x0807 → RelayOracle → inbox → DecayVault', timing: 'Record window, 2-hour arrival, VOIDED', load: 'M = min(V<sub>DECAY</sub>, V<sub>TREND</sub>) and claimExcess',
      priority: 'The first 30% of a crowded side', open: `createMarket and the ${F.int(R.BOND)} $DECAY bond`, seed: 'House deposits and their on-chain label', limits: 'What the method does not cover',
      access: 'No admin, one-time token link, stamp access, where tokens go', gas: 'Measured gas per call, and a week of stamps', agents: 'Eight MCP tools and how to add them', relayer: 'Send the daily stamps yourself',
      code: 'RelayOracle and DecayVault, line for line', terms: 'Every name used on this site', fns: 'Every function, its caller and its errors', errs: 'Every custom error and what raises it' };
    const sub = (n, html) => `<div class="dx-p"><span class="dx-n mono">${n}</span><div>${html}</div></div>`;
    const x = v => `<span class="mono">${v}</span>`;
    // worked example rows, all from the recorded stamps
    const rows = []; let comp = 1;
    for (let k = 0; k < 8; k++) {
      const r = k ? S[k] / S[k - 1] - 1 : 0, f = k ? Math.max(1 + 3 * r, DC.FLOOR) : 1; comp *= f;
      const lin = 1 + 3 * (S[k] / S[0] - 1); rows.push({ k, t: wk.t0 + k * DAY, S: S[k], r, f, comp, lin, gap: lin - comp });
    }
    const f6 = v => v.toFixed(6);
    const routesAll = routesOf(Object.keys(MK));
    const nWeeks = routesAll.length;
    // stamp words read from 0x0807 at one HyperEVM block
    const word = m => { if (!m.cur.now) return null; const o = DATA.chain.oracle_0807[m.name]; if (!o || !o.raw) return null; const v = parseInt(o.raw, 16); const k = Math.round(Math.log10(v / m.cur.now)); const div = Math.pow(10, k); return { raw: o.raw, v, div, px: v / div }; };
    const idxRows = MARKETS.map(m => { const wd = word(m); return `<tr class="${m.flagship ? 'fl' : ''}"><td><b>${m.name}</b></td><td>${m.kind}</td><td class="mono r">${tkIdx(m)}</td><td class="mono">${wd ? wd.raw.replace(/^0x0+/, '0x…') : '·'}</td><td class="mono r">${wd ? (wd.v / wd.div).toLocaleString('en-US', { minimumFractionDigits: Math.max(0, Math.round(Math.log10(wd.div))), maximumFractionDigits: Math.max(0, Math.round(Math.log10(wd.div))) }) : '·'}</td><td class="mono r">${F.px(m.cur.S0)}</td><td>${m.flagship ? '<span class="dx-chip">3× · open</span>' : ''}</td></tr>`; }).join('');
    const ex = tkLoad({ od: 3400, ot: 900, side: 'decay', d: 0, ho: 0 });
    // commands for clauses 11, 13 and 14: the deployed addresses when the snapshot has them
    const esc = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const lines = v => v.split('\n').map(l => `<span class="ln">${esc(l) || ' '}</span>`).join('');
    const C = Adapter.deployed() ? DATA.epochs.contracts : {}, addr = k => (C[k] && /^0x[0-9a-fA-F]{40}$/.test(C[k]) ? C[k] : `<${k}>`);
    const DX_CHECK = ['rpc=https://rpc.elysium.kinetiq.xyz', ...['slotThreshold()(uint256)', 'marketBond()(uint256)', 'epochOffset()(uint256)', 'houseAddress()(address)', 'relayAlias()(address)']
      .map(f => `cast call ${addr('vault')} '${f}' --rpc-url $rpc`)].join('\n');
    const DX_MCP = JSON.stringify({ mcpServers: { decay: { command: 'python3', args: ['-m', 'mcp.server'],
      env: { PYTHONPATH: '<path to the decay repository>', DECAY_VAULT: addr('vault'), DECAY_LENS: addr('lens'), DECAY_RELAY: addr('relay') } } } }, null, 2);
    const DX_RELAY = [`export DECAY_VAULT=${addr('vault')} DECAY_LENS=${addr('lens')} DECAY_RELAY=${addr('relay')}`, 'python3 -m relay.relayer plan --from <your address>',
      'export HYPEREVM_RPC_URL=http://127.0.0.1:<port> ELYSIUM_RPC_URL=http://127.0.0.1:<port>',
      'python3 -m relay.relayer run --from <your address> --keystore <keystore file> --password-file <password file>'].join('\n');
    const SRCS = [DX_SOL.relay, DX_SOL.record, DX_SOL.settle, DX_CHECK, DX_MCP, DX_RELAY];
    const block = (i, title, note) => `<div class="dx-code"><div class="dx-src"><div class="dx-src-h"><b class="mono">${title}</b><span class="mono">${note}</span><button class="dx-copy" data-i="${i}">Copy</button></div><pre class="mono"><code>${lines(SRCS[i])}</code></pre></div></div>`;
    const wbr = v => v.replace(/\(/g, '(<wbr>').replace(/, /g, ', <wbr>');
    const table = (n, head, rows, cap) => `<figure class="dx-fig wide"><div class="dx-tw"><table class="dx-t"><thead><tr>${head.map(h => `<th${h[0] === '>' ? ' class="r"' : ''}>${h.replace(/^>/, '')}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td${c[0] === '>' ? ' class="mono r"' : c[0] === '`' ? ' class="mono"' : ''}>${c.replace(/^[>`]/, '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div><figcaption><b>Table ${n}</b> ${cap}</figcaption></figure>`;

    root.innerHTML = `
    <header class="dx-head wrap" id="dx-title">
      <div class="dx-tb" id="dx-tb"><i class="dx-rv"></i><i class="dx-rv"></i><i class="dx-rv"></i><i class="dx-rv"></i>
        <div class="dx-cell dx-mk">${MARK}<b>decay</b><span class="mono">rule book</span></div>
        <div class="dx-cell dx-ti"><span class="label">Title</span><h1 class="engr">Weekly route contracts</h1><p>How a week is stamped, loaded, matched and split on Elysium, with the contract code that does it.</p></div>
        <div class="dx-cell dx-des"><span class="label">Designation</span><b class="mono">DCY-1</b></div>
        <div class="dx-cell"><span class="label">Chain</span><b class="mono">Elysium 99901</b></div>
        <div class="dx-cell"><span class="label">Datum</span><b class="mono">HyperEVM 0x0807</b></div>
        <div class="dx-cell"><span class="label">Units</span><b class="mono">USDC · %p · UTC</b></div>
        <div class="dx-cell"><span class="label">Revision</span><b class="mono">${Adapter.value(() => `${T.wk(RUN_T0)} · ${T.dShort(RUN_T0)} ${new Date(RUN_T0).getUTCFullYear()}`)}</b></div>
        <div class="dx-strip mono">${Adapter.value(() => `Figures read ${DATA.fetched.replace('T', ' ').replace('Z', ' UTC')} · HyperEVM block ${F.int(DATA.chain.hyperevm_block)} · Elysium block ${F.int(DATA.chain.elysium_block)} · ${MARKETS.length} markets · ${nWeeks} recorded weeks · next stamp in `)}<span id="dx-next2">--:--:--</span></div>
      </div>
      <nav class="dx-toc" id="dx-toc" aria-label="Contents"><div class="label">Contents</div><div class="dx-toc-g">${CL.map(([id, n, t]) => `<button data-go="${id}"><b class="mono">${n}</b><span><em>${t}</em><i>${DESC[id]}</i></span></button>`).join('')}</div></nav>
    </header>
    <div class="dx-run" id="dx-run"><button class="dx-run-a" data-dir="-1" aria-label="Previous clause">‹</button><button class="dx-run-c" id="dx-run-c"><span class="mono">DCY-1</span><b id="dx-run-t"></b></button><button class="dx-run-a" data-dir="1" aria-label="Next clause">›</button></div>

    <article class="dx-doc">
      <section class="dx-cl" id="dx-scope"><div class="dx-h"><span class="dx-hn mono">1</span><h2>Scope</h2></div><div class="dx-b">
        ${sub('1.1', `decay runs weekly, fully funded contracts on one market at a fixed leverage ${x('L')} of 2×, 3× or 5×. Prices come from Hyperliquid's own oracle, read on HyperEVM.`)}
        ${sub('1.2', `Each week compares two ways of holding the same market at ${x('L')}×. One counts only the first and the last stamp. The other resets ${x('L')}× at every 00:00 UTC. The gap between them, ${x('D')}, decides how the matched pool splits.`)}
        ${sub('1.3', `A week that chops back and forth pays <b class="decay">DECAY</b>. A week that runs steadily one way pays <b class="trend">TREND</b>. Two weeks that end at the same price can pay opposite sides.`)}
        ${sub('1.4', `Both sides deposit USDC before the week opens. Only the matched amount plays, and you can lose at most what plays. Nothing is borrowed and nothing is liquidated.`)}
        ${sub('1.5', `A week runs from ${T.day(LOAD_T0)} 00:00 UTC to the next ${T.day(LOAD_T0)} 00:00 UTC. ${T.wk(RUN_T0)} opened ${T.dShort(RUN_T0)} 00:00 UTC. ${T.wk(LOAD_T0)} opens ${T.dShort(LOAD_T0)} 00:00 UTC.`)}
      </div></section>

      <section class="dx-cl" id="dx-rule"><div class="dx-h"><span class="dx-hn mono">2</span><h2>The rule</h2></div><div class="dx-b">
        ${sub('2.1', `${x('S<sub>0</sub> … S<sub>7</sub>')} are the eight stamps of a week, one per 00:00 UTC. ${x('S<sub>0</sub>')} opens the week and ${x('S<sub>7</sub>')} closes it seven days later. Each daily return is ${x('r<sub>k</sub> = S<sub>k</sub> / S<sub>k−1</sub> − 1')}.`)}
        <div class="dx-fx" id="dx-fx">
          <div class="dx-fl"><span class="dx-fk mono">2.2</span><code><var>R</var><sub>lin</sub> = <var>L</var> · ( S<sub>7</sub> / S<sub>0</sub> − 1 )</code><em>L× counted from the endpoints only</em></div>
          <div class="dx-fl"><span class="dx-fk mono">2.3</span><code><var>R</var><sub>comp</sub> = <big>∏</big><sub class="lim">k=1…7</sub> max( 1 + <var>L</var> · r<sub>k</sub> , <u>0.05</u> ) − 1</code><em>L× reset every 00:00 UTC, each day floored at 0.05</em></div>
          <div class="dx-fl"><span class="dx-fk mono">2.4</span><code><var>D</var> = <var>R</var><sub>lin</sub> − <var>R</var><sub>comp</sub></code><em>the route gap, in percentage points</em></div>
          <div class="dx-fl sat"><span class="dx-fk mono">2.5</span><code><var>w</var><sub>decay</sub> = clamp( 0.5 + <var>D</var> / 0.10 , 0 , 1 )</code><em>SAT-500. DECAY gets 2M · w, TREND gets 2M · (1 − w)</em></div>
        </div>
        ${sub('2.6', `The floor in 2.3 keeps one day from taking the daily path below zero. A day that would wipe out the daily ${x('L')}× position keeps 5% of its value instead. After each day the vault caps the running product at 10<sup>12</sup> (${x('comp ≤ 1e30')} in 18-decimal fixed point), so settlement cannot overflow on any ${x('uint64')} price; only a week whose daily-reset value grows more than a trillionfold reaches the cap.`)}
        ${sub('2.7', `At ${x('D = 0')} the pool splits evenly. Each 1%p of ${x('D')} moves 10% of the pool. At ${x('|D| ≥ 5%p')} one side takes the whole pool.`)}
        ${sub('2.8', `On a round trip, resetting ${x('L')}× every day gives up value on each swing, so ${x('R<sub>comp</sub>')} ends below ${x('R<sub>lin</sub>')} and ${x('D')} is positive. On a steady run the daily reset compounds the gains, so ${x('R<sub>comp</sub>')} ends above ${x('R<sub>lin</sub>')} and ${x('D')} is negative.`)}
        <figure class="dx-fig wide" id="dx-sat"><div class="dx-sat" id="dx-sat-host"></div><figcaption><b>Fig. 1</b> SAT-500. Each dot is one recorded week at 3× (${nWeeks} weeks across ${MARKETS.length} markets, ${T.dShort(routesAll.reduce((a, r) => Math.min(a, r.w.t0), Infinity))} → ${T.dShort(RUN_T0)}). The area under the line is DECAY's share of the pool. Move along the line to read any split.</figcaption></figure>
      </div></section>

      <section class="dx-cl" id="dx-example"><div class="dx-h"><span class="dx-hn mono">3</span><h2>Worked example</h2></div><div class="dx-b">
        ${sub('3.1', `${x('xyz:NVDA')} at 3×, ${T.wk(wk.t0)}, ${T.range(wk.t0)}. The price moved ${F.pct(rows[1].r)} on the first day and ended the week ${F.pct(run.move)}. These are Hyperliquid's 00:00 UTC prices for that week.`)}
        <div class="dx-ex">
          <div class="plate dx-explate" id="dx-explate"></div>
          <div class="dx-tw"><table class="dx-t" id="dx-ext"><thead><tr><th>k</th><th>00:00 UTC</th><th class="r">S<sub>k</sub></th><th class="r">r<sub>k</sub></th><th class="r">max(1 + 3r<sub>k</sub>, 0.05)</th><th class="r">∏ (daily 3×)</th><th class="r">1 + 3(S<sub>k</sub>/S<sub>0</sub> − 1)</th><th class="r">gap</th></tr></thead>
            <tbody>${rows.map(r => `<tr data-k="${r.k}"><td class="mono">${r.k}</td><td class="mono">${T.dShort(r.t)}</td><td class="mono r">${r.S.toFixed(2)}</td><td class="mono r">${r.k ? F.pct(r.r, 4) : '·'}</td><td class="mono r">${r.k ? f6(r.f) : '·'}</td><td class="mono r">${f6(r.comp)}</td><td class="mono r">${f6(r.lin)}</td><td class="mono r ${F.side(r.gap)}">${r.k ? F.pp(r.gap) : '·'}</td></tr>`).join('')}</tbody></table></div>
        </div>
        <div class="dx-calc mono" id="dx-calc">
          <div><span>R<sub>lin</sub></span><b>= 3 × (${S[7].toFixed(2)} / ${S[0].toFixed(2)} − 1) = 3 × ${f6(S[7] / S[0] - 1)} = ${f6(run.R_lin)}</b><em>${F.pct(run.R_lin)}</em></div>
          <div><span>R<sub>comp</sub></span><b>= ${f6(rows[7].comp)} − 1 = ${f6(run.R_comp)}</b><em>${F.pct(run.R_comp)}</em></div>
          <div><span>D</span><b>= ${f6(run.R_lin)} − ${f6(run.R_comp)} = ${f6(run.D)}</b><em class="${F.side(run.D)}">${F.pp(run.D)}</em></div>
          <div><span>w<sub>decay</sub></span><b>= clamp(0.5 + ${f6(run.D)} / 0.10, 0, 1) = clamp(${(0.5 + run.D / 0.1).toFixed(4)}) = ${run.w.toFixed(4)}</b><em>${run.w >= 1 ? 'saturated' : ''}</em></div>
          <div class="pay"><span>Split</span><b>DECAY <i class="decay">${pay.decay.toFixed(2)}</i> · TREND <i class="trend">${pay.trend.toFixed(2)}</i></b><em>of 200</em></div>
        </div>
        ${sub('3.2', `Counted from the endpoints, 3× says ${F.pct(run.R_lin)}. Reset every day, 3× made ${F.pct(run.R_comp)}. ${x('D')} is ${F.pp(run.D)}${Math.abs(run.D) >= 0.05 ? ', past the 5%p saturation' : ''}, so of every 200 in play DECAY receives ${pay.decay.toFixed(2)} and TREND ${pay.trend.toFixed(2)}.`)}
      </div></section>

      <section class="dx-cl" id="dx-path"><div class="dx-h"><span class="dx-hn mono">4</span><h2>Stamp path</h2></div><div class="dx-b">
        ${sub('4.1', `Prices come from the HyperCore oracle through the HyperEVM precompile at ${x('0x0000000000000000000000000000000000000807')}. ${x('oraclePx(uint32 index)')} returns a ${x('uint64')}. No API key or off-chain feed sits in the path. Anyone can send a stamp, and the price is read on-chain inside that call.`)}
        ${sub('4.2', `RelayOracle on HyperEVM keeps the first read for each index and UTC day between 00:00 and 00:10 in ${x('recordedPx[index][day]')}. A retry sends the same value again. ${x('stamp(index, rt)')} carries one index and ${x('stampBatch(indices, rt)')} several in one ticket.`)}
        ${sub('4.3', `RelayOracle calls ${x('createRetryableTicket')} on Elysium's canonical inbox at ${x('0xce59f8B65ad41C9DAE4c07A0571a39824bD92cff')}. The ticket runs ${x('DecayVault.recordStep(index, day, px)')} or ${x('recordStepBatch')} on Elysium, and the vault accepts it only from the L1 alias of RelayOracle.`)}
        <figure class="dx-fig wide"><div class="dx-path" id="dx-pathfig">
          <div class="dx-node"><span class="label">HyperCore oracle</span><b class="mono">0x…0807</b><i>precompile on HyperEVM 999</i></div>
          <div class="dx-edge"><code class="mono">staticcall oraclePx(index)</code><i></i></div>
          <div class="dx-node"><span class="label">RelayOracle · HyperEVM</span><b class="mono">recordedPx</b><i><span class="mono dx-nw">[index][day]</span> keeps the first read of <span class="dx-nw">00:00–00:10</span> UTC</i></div>
          <div class="dx-edge"><code class="mono">createRetryableTicket</code><i></i></div>
          <div class="dx-node"><span class="label">Canonical inbox</span><b class="mono">0xce59…2cff</b><i>retryable to Elysium</i></div>
          <div class="dx-edge"><code class="mono">recordStep · L1 alias</code><i></i></div>
          <div class="dx-node end"><span class="label">DecayVault · Elysium 99901</span><b class="mono">dailyPx</b><i><span class="mono dx-nw">[index][day]</span>, accepted until t<sub>k</sub> + 2h</i></div>
        </div><figcaption><b>Fig. 2</b> The stamp path. Every hop is an on-chain call. The next stamp is in <span class="mono" id="dx-next">--:--:--</span>.</figcaption></figure>
        ${sub('4.4', `Prices arrive as integers scaled by ${x('10<sup>6 − szDecimals</sup>')}. The rule only uses ratios of stamps, so the scale cancels. Table 1 lists the index of each market and one word read from ${x('0x0807')} at HyperEVM block ${F.int(DATA.chain.hyperevm_block)}.`)}
        <figure class="dx-fig wide"><div class="dx-tw"><table class="dx-t dx-idx"><thead><tr><th>Market</th><th>Kind</th><th class="r">Index</th><th>Word at ${F.int(DATA.chain.hyperevm_block)}</th><th class="r">Price</th><th class="r">${T.dShort(MARKETS[0].cur.t0)} 00:00 UTC</th><th></th></tr></thead><tbody>${idxRows}</tbody></table></div>
          <figcaption><b>Table 1</b> ${x('oraclePx')} index per market. xyz indexes are 10000 + the market's position in the trade[XYZ] list. The words were read ${(DATA.chain.oracle_0807['xyz:GOLD'].read_utc || DATA.chain.utc).slice(0, 16).replace('T', ' ')} UTC.</figcaption></figure>
      </div></section>

      <section class="dx-cl" id="dx-timing"><div class="dx-h"><span class="dx-hn mono">5</span><h2>Timing</h2></div><div class="dx-b">
        ${sub('5.1', `Stamp ${x('k')} belongs to ${x('t<sub>k</sub> = t<sub>0</sub> + k days')}, ${x('k = 0 … 7')}, where ${x('t<sub>0</sub>')} is the week's opening 00:00 UTC.`)}
        ${sub('5.2', `From 00:00 to 00:10 UTC RelayOracle takes the first ${x('0x0807')} read as the stamp. Later sends that day, until 02:00, replay that value. If no read is taken by 00:10, the day can no longer be stamped (${x('StampWindowClosed')}).`)}
        ${sub('5.3', `DecayVault stores a stamp as ${x('dailyPx[index][day]')} if it arrives by ${x('t<sub>k</sub> + 2h')}. A later arrival reverts with ${x('StampDeadlinePassed')}, the ${x('ABORT-2H')} rule, and a zero or second price for the same key reverts with ${x('InvalidStamp')}. An epoch reads only its own market's index on its own eight days, so a price for one market can never settle another.`)}
        ${sub('5.4', `If a stamp is still missing after its deadline, anyone can call ${x('voidEpoch')}. The week becomes ${x('VOIDED')} and ${x('claimRefund')} pays each deposit minus any excess already claimed, so every depositor gets back 100% of what they put in.`)}
        ${sub('5.5', `Once all eight stamps are recorded and both sides have matched deposits, anyone can call ${x('settle')}. The split is final and each side claims its share with ${x('claimPayout')}.`)}
        <figure class="dx-fig wide"><div class="dx-tdg" id="dx-tdg"></div><figcaption><b>Fig. 3</b> One stamp, around 00:00 UTC. The white line is the current time.</figcaption></figure>
      </div></section>

      <section class="dx-cl" id="dx-load"><div class="dx-h"><span class="dx-hn mono">6</span><h2>Loading and matching</h2></div><div class="dx-b">
        ${sub('6.1', `Deposits for a week load from the moment its epoch opens until ${x('t<sub>0</sub>')}, normally through the week before it. ${T.wk(LOAD_T0)} matches at ${T.dShort(LOAD_T0)} 00:00 UTC. The minimum deposit is 1 USDC.`)}
        ${sub('6.2', `At ${x('t<sub>0</sub>')} the vault fixes ${x('V<sub>DECAY</sub>')} and ${x('V<sub>TREND</sub>')}, and each side plays ${x('M = min(V<sub>DECAY</sub>, V<sub>TREND</sub>)')}.`)}
        ${sub('6.3', `On the lighter side every deposit plays in full. On the heavier side the deposits share ${x('M')} pro rata, after SLOT-30 (clause 7).`)}
        ${sub('6.4', `The unmatched part of each deposit can be claimed from ${x('t<sub>0</sub>')} with ${x('claimExcess(epochId, side)')}.`)}
        ${sub('6.5', `If DECAY holds ${F.usd(ex.vd, 0)} USDC and TREND holds ${F.usd(ex.vt, 0)} USDC, then ${x('M')} = ${F.usd(ex.M, 0)} and ${F.usd(2 * ex.M, 0)} is in play. TREND plays in full. DECAY depositors play ${(100 * ex.M / ex.vd).toFixed(2)}% of each deposit and claim ${F.usd(ex.vd - ex.M, 0)} back.`)}
      </div></section>

      <section class="dx-cl" id="dx-priority"><div class="dx-h"><span class="dx-hn mono">7</span><h2>Priority · SLOT-30</h2></div><div class="dx-b">
        ${sub('7.1', `When one side is heavier, priority deposits from wallets with at least ${F.int(R.THRESH)} $DECAY registered fill the first 30% of that side's matched size, ${x('P = 0.3 · M')}. ${x('registerSlot')} locks $DECAY in the vault; each priority deposit, or ${x('upgradeToPriority')} before ${x('t<sub>0</sub>')}, keeps it locked until that epoch's ${x('t<sub>0</sub>')}, and ${x('unlockSlot')} returns it after.`)}
        ${sub('7.2', `Priority deposits ${x('H')} fill ${x('P')} first. If they add up to more than ${x('P')}, they share ${x('P')} pro rata.`)}
        ${sub('7.3', `The rest, ${x('M − min(H, P)')}, is shared pro rata by every remaining deposit on that side, including the part of priority deposits that ${x('P')} did not cover.`)}
        <div class="dx-fx sm"><div class="dx-fl"><span class="dx-fk mono">7.4</span><code>fill<sub>you</sub> = d · min(H, P) / H  +  ( M − min(H, P) ) · d<sub>rest</sub> / ( V − min(H, P) )</code><em>for a priority deposit; a regular deposit has only the second term</em></div></div>
        ${sub('7.5', `SLOT-30 changes who fills ${x('M')}. It never changes ${x('M')}. <button class="dx-link" data-href="#token">Load a crowded side on the $DECAY page →</button>`)}
      </div></section>

      <section class="dx-cl" id="dx-open"><div class="dx-h"><span class="dx-hn mono">8</span><h2>Opening markets</h2></div><div class="dx-b">
        ${sub('8.1', `Any asset the ${x('0x0807')} oracle prices can be opened at ${x('L ∈ {2, 3, 5}')} with ${x('createMarket(uint32 index, uint8 leverage, bool permanent)')} once its index is verified. Anyone can verify an index with ${x('RelayOracle.verifyIndex(index, rt)')} on HyperEVM, which reads a nonzero price and sends the index to the vault.`)}
        ${sub('8.2', `The caller posts a bond of ${F.int(R.BOND)} $DECAY. The first epoch starts at the next ${T.day(LOAD_T0)} 00:00 UTC that is at least an hour away (${x('nextT0')}).`)}
        ${sub('8.3', `For a single run the opener gets the full bond back with ${x('claimBond')} once the epoch is settled or voided, or from ${x('t<sub>0</sub>')} if nothing matched. For a permanent listing the bond goes to ${x('0x…dEaD')} in the same call, and anyone can open each next week with ${x('openNextEpoch')}.`)}
        ${sub('8.4', `The three flagships run at 3× and are listed permanently from deployment: ${FLAGSHIP.map(n => `${x(n)} (index ${tkIdx(MK[n])})`).join(', ')}.`)}
      </div></section>

      <section class="dx-cl" id="dx-seed"><div class="dx-h"><span class="dx-hn mono">9</span><h2>HOUSE-SEEDED</h2></div><div class="dx-b">
        ${sub('9.1', `The vault records one house address. When it deposits on both sides of an epoch, the vault emits ${x('HouseSeeded')} and the lens reports ${x('houseSeeded')}. The current pools of the three flagships are below.`)}
        ${sub('9.2', `An epoch with house deposits on both sides carries the on-chain label ${x('HOUSE-SEEDED')}. This site reads the label from the vault and shows it wherever that epoch appears.`)}
        <div class="dx-seeds">${FLAGSHIP.map(n => {
          const epoch = () => Adapter.loading(MK[n]), pool = () => Adapter.pool(epoch());
          return `<div class="dx-seed"><span class="dx-stamp mono">${Adapter.value(() => pool().seeded ? 'HOUSE-SEEDED' : Adapter.phase(epoch()))}</span><b>${n}</b><span class="mono">${Adapter.value(() => `3× · ${T.wk(LOAD_T0)} · ${T.range(LOAD_T0)}`)}</span><span class="mono"><i class="decay">${Adapter.value(() => 'DECAY ' + (epoch() ? F.usd(pool().vD) : '—'))}</i> · <i class="trend">${Adapter.value(() => 'TREND ' + (epoch() ? F.usd(pool().vT) : '—'))}</i></span></div>`;
        }).join('')}</div>
      </div></section>

      <section class="dx-cl" id="dx-limits"><div class="dx-h"><span class="dx-hn mono">10</span><h2>Limits</h2></div><div class="dx-b">
        ${sub('10.1', 'Settlement uses the first 0x0807 oracle price recorded on HyperEVM between 00:00 and 00:10 UTC, whenever in that window the first send lands; retries replay the same locked value.')}
        ${sub('10.2', 'If any stamp misses its 02:00 UTC arrival deadline, the vault rejects it, anyone can void the week, and every depositor claims 100% of their deposit back.')}
        ${sub('10.3', 'The 30% priority queue allocates existing matched capacity only; zero counter-liquidity means zero fill.')}
        ${sub('10.4', 'Epochs with house deposits on both sides are labeled HOUSE-SEEDED on chain, and this site shows the label wherever they appear.')}
        ${sub('10.5', `trade[XYZ] markets have no external price while their underlying market is closed. The oracle then starts from the last external price and follows Hyperliquid's own order book, as a 30-minute exponential average toward the impact bid or ask, capped at 50 bps per update and held inside the market's discovery bounds (trade[XYZ] docs: Oracle Price, Mark Price, Discovery Bounds). For 24/5 stocks such as ${x('xyz:NVDA')} the Sunday and Monday 00:00 UTC stamps read that internal price, as do stamps on US market holidays; in US summer time every 00:00 UTC stamp lands at 20:00 ET, a five-minute break between sessions the docs do not describe. For ${x('xyz:GOLD')} and ${x('xyz:SP500')} the Saturday and Sunday stamps are internal. ${x('xyz:ANT')} has no listed share yet, so all of its stamps are internal.`)}
      </div></section>

      <section class="dx-cl" id="dx-access"><div class="dx-h"><span class="dx-hn mono">11</span><h2>Access and funds</h2></div><div class="dx-b">
        ${sub('11.1', `None of the three contracts has an owner, an admin role, a pause switch, an upgrade path, ${x('selfdestruct')} or ${x('delegatecall')}. DecayVault's settings are immutable constructor values: the USDC address, RelayOracle and its alias, the house address, ${x('slotThreshold')} (${F.int(R.THRESH)} $DECAY), ${x('marketBond')} (${F.int(R.BOND)} $DECAY) and ${x('epochOffset')}, which starts every week on ${T.day(LOAD_T0)} at 00:00 UTC. Only the vault deployer can link $DECAY with ${x('setDecayToken')}. Once set, the address is permanent.`)}
        ${sub('11.2', `${x('recordStep')}, ${x('recordStepBatch')} and ${x('markIndexVerified')} accept only RelayOracle's L1 alias on Elysium, its HyperEVM address plus ${x('0x1111000000000000000000000000000000001111')}. They store prices and verified indexes and move no funds.`)}
        ${sub('11.3', 'What each caller can and cannot do:')}
        <dl class="dx-gl">${[
          ['Depositor', 'Deposit, move a deposit to priority, and claim the excess, payout or refund of its own position. Every payment goes to msg.sender, and no call reaches another position.'],
          ['$DECAY holder', 'Register $DECAY for SLOT-30 and unlock it after the slot\'s unlock time. While a priority deposit holds it, the slot stays locked.'],
          ['Market opener', 'Open a market with the bond. A one-run bond comes back to the opener; a permanent one is gone.'],
          ['RelayOracle', 'Store stamps and verify indexes through its alias. It cannot move funds or replace a stored price.'],
          ['Anyone', 'Open the next week of a permanent market, settle, void, and trigger claimBond. None of these pays the caller.'],
          ['House address', `Deposit like anyone. Deposits on both sides of an epoch give it the ${x('HOUSE-SEEDED')} label. It has no other role.`],
        ].map(([t, d]) => `<div><dt class="mono">${t}</dt><dd>${d}</dd></div>`).join('')}</dl>
        ${sub('11.4', 'Tokens leave DecayVault in six places, each to a fixed recipient. The vault has no payable function, and RelayOracle passes all of msg.value to the inbox and keeps nothing.')}
        ${table(2, ['Call', 'Token', 'To', 'Only when'], [
          ['`claimExcess', 'USDC', 'msg.sender', 'from t<sub>0</sub>, not refunded'], ['`claimPayout', 'USDC', 'msg.sender', 'SETTLED, once'], ['`claimRefund', 'USDC', 'msg.sender', 'VOIDED, once'],
          ['`unlockSlot', '$DECAY', 'msg.sender', 'after the unlock time'], ['`claimBond', '$DECAY', 'the market\'s opener', 'one-run market, after its epoch'], ['`createMarket(…, true)', '$DECAY', '`0x…dEaD', 'a permanent listing, at once']],
          'Every transfer out of DecayVault (DecayVault.sol 243, 285, 352, 389, 399, 411).')}
        ${sub('11.5', `Every transfer in or out checks both balances before and after and reverts with ${x('TokenTransfer')} unless each moved by exactly the amount (DecayVault.sol 440–457).`)}
        ${sub('11.6', `The settings are public getters. ${x('decayToken')} ${x(Adapter.value(() =>
          Adapter.tokenWaiting() ? TOKEN_WAIT : DATA.epochs?.params?.decayToken ?? '·'))}`)}
        ${block(3, 'Read the settings', 'cast · Elysium 99901')}
      </div></section>

      <section class="dx-cl" id="dx-gas"><div class="dx-h"><span class="dx-hn mono">12</span><h2>Gas and running cost</h2></div><div class="dx-b">
        ${sub('12.1', `Gas each call used as its own transaction, base cost included, on copies of HyperEVM at block 52,698,222 and Elysium at block 14,166,509 with the contracts deployed from ${x('contracts/script/deployment.json')}, measured on 2026-12-02. Every call starts with cold storage, as a real transaction does, and the first ten indexes are verified at deployment.`)}
        ${table(3, ['Call', '>Gas'], DX_GAS.map(([c, g]) => ['`' + c, '>' + g]), 'DecayVault calls on Elysium. A range runs from a call that only updates stored values to one that fills empty storage. Calls that move $DECAY were measured with a test token that emits no Transfer event. A standard Transfer event adds about 1,760 gas. Elysium receipts also add 13 to 64 gas at that block for posting data to HyperEVM.')}
        ${sub('12.2', `Storing stamps costs about 27,600 gas per index on Elysium, over a base of about 22,500. ${x('recordStepBatch')} by the number of indexes:`)}
        ${table(4, ['Indexes', ...DX_BATCH.map((_, i) => '>' + (i + 1))], [['Gas', ...DX_BATCH.map(g => '>' + g)]], 'recordStepBatch on Elysium, sent by the relay\'s alias as its own transaction, base cost included. Each index was verified at deployment and stored for the first time that day.')}
        ${sub('12.3', 'Deploying took 614,758 gas for RelayOracle on HyperEVM, and 2,912,692 for DecayVault and 969,914 for DecayLens on Elysium, on the same copies.')}
        ${sub('12.4', `What one day of stamps costs the relayer: one ${x('stampBatch')} that executes on arrival, net of the fee Elysium refunds. HyperEVM gas comes from a simulated call against this code, Elysium gas from ${x('recordStepBatch')} for the same indexes measured as in Table 4, plus 22,000 for the redeem, at gas prices read on 2026-12-01 near 09:28 UTC. HYPE is valued at $69.29, the 0x0807 price of index 159 at HyperEVM block 52,724,539. A week needs seven stamp days, because an epoch's last stamp is the next epoch's first. Redeeming a failed ticket, settling and voiding cost extra.`)}
        ${table(5, ['Indexes stamped', '>One day', '>One week'], [['3 · the flagships', '>0.000104 HYPE · $0.0072', '>0.000729 HYPE · $0.051'], ['10', '>0.000246 HYPE · $0.017', '>0.00172 HYPE · $0.12']],
          'Estimated cost of the daily stamp for the relayer.')}
      </div></section>

      <section class="dx-cl" id="dx-agents"><div class="dx-h"><span class="dx-hn mono">13</span><h2>Agent tools</h2></div><div class="dx-b">
        ${sub('13.1', `${x('mcp.server')} speaks the Model Context Protocol as newline-delimited JSON-RPC on stdio. Its eight tools read HyperEVM, Elysium, a saved snapshot or Hyperliquid's public info API, or build an unsigned transaction for a wallet you control to sign. None takes a key, signs or sends.`)}
        ${table(6, ['Tool', 'Input', 'Returns'], [
          ['`oracle_prices', '`indices', 'raw 0x0807 word of 1 to 256 indexes at one HyperEVM block, with name and szDecimals from Hyperliquid\'s info API, and the price'], ['`markets', '·', 'every market: index, leverage, permanent listing, latest epoch'],
          ['`epoch', '`epochId', 'phase, the eight stamps, side totals, M, the split and the house label'], ['`position', '`epochId, user, side', 'deposits, matched and excess amounts, and what it can claim now'],
          ['`slot', '`user', 'registered $DECAY and when it unlocks'], ['`history', '`market', 'weekly 00:00 UTC price paths from the snapshot or Hyperliquid candles'],
          ['`relay_plan', '`sender, indices?', 'the indexes due now, Elysium gas limit, fee and HYPE to send; needs sender once the contracts are deployed'], ['`build_tx', '`action, params', 'chainId, to, data and value for one of 16 actions']],
          'The tools of mcp.server.')}
        ${sub('13.2', `Before the contracts are deployed, the chain tools answer ${x('{"status": "not deployed"}')}. Add the server to any MCP client that runs stdio servers, for example Claude Code's ${x('.mcp.json')} or Claude Desktop's ${x('claude_desktop_config.json')}. ${x('HYPEREVM_RPC_URL')} and ${x('ELYSIUM_RPC_URL')} replace the public endpoints. ${x('--snapshot &lt;file&gt;')} points ${x('history')} at a site snapshot; without one it reads Hyperliquid candles.`)}
        ${block(4, 'MCP client entry', 'stdio · JSON')}
      </div></section>

      <section class="dx-cl" id="dx-relayer"><div class="dx-h"><span class="dx-hn mono">14</span><h2>Backup relayer</h2></div><div class="dx-b">
        ${sub('14.1', `Anyone can send the daily stamps with the relay in ${x('relay/')}, which needs Python 3.10 or newer with its standard library, ${x('curl')}, Foundry's ${x('cast')} and a Unix-like system. The vault keeps the first valid stamp of each index and day, so another relayer only adds coverage.`)}
        ${block(5, 'Run a relayer', 'HyperEVM 999 → Elysium 99901')}
        ${sub('14.2', `${x('plan')} prices today's stamps without sending anything. ${x('run')} sends the stamp in the first minutes after 00:00 UTC, replays the recorded price if a ticket fails before 02:00, redeems tickets that did not execute, and settles or voids epochs when they are due. With <span class="mono dx-nw">--open-next</span>, it also opens the next epoch for permanent markets.`)}
        ${sub('14.3', `${x('plan')} reads the public endpoints unless ${x('HYPEREVM_RPC_URL')} and ${x('ELYSIUM_RPC_URL')} name others. ${x('run')} reads and sends only through HTTP endpoints on ${x('127.0.0.1')} with a port, such as your own HyperEVM and Elysium nodes, and refuses to start otherwise. The sending account needs HYPE on HyperEVM for the tickets and on Elysium for redeem, settle, void and any enabled openings (clause 12). It signs with ${x('cast wallet')} from a keystore.`)}
      </div></section>

      <section class="dx-cl" id="dx-code"><div class="dx-h"><span class="dx-hn mono">A</span><h2>Contract excerpts</h2></div><div class="dx-b">
        ${sub('A.1', `The three excerpts below are copied line for line from the contract source, with the file and lines beside each: how RelayOracle takes a stamp (clauses 4 and 5), how DecayVault accepts it (clause 5), and how it settles, voids and pays (clauses 2, 5 and 6). The split itself is ${x('DecayMath.weight')}. Fixed-point values use 18 decimals.`)}
        <div class="dx-code" id="dx-codes">${DX_SRC.map(([f, a, b, at, w], i) => `<div class="dx-src"><div class="dx-src-h"><b class="mono">${dxList([f, `lines ${a}–${b}`])}</b><span class="mono">${dxList([...w.split(' · '), dxAt(at)])}</span><button class="dx-copy" data-i="${i}">Copy</button></div><pre class="mono" style="counter-reset: ln ${a - 1}"><code>${dxSol([DX_SOL.relay, DX_SOL.record, DX_SOL.settle][i])}</code></pre></div>`).join('')}</div>
      </div></section>

      <section class="dx-cl" id="dx-terms"><div class="dx-h"><span class="dx-hn mono">B</span><h2>Glossary</h2></div><div class="dx-b">
        <dl class="dx-gl">${[
          ['0x0807', 'HyperEVM precompile that returns HyperCore oracle prices by index.'], ['ABORT-2H', 'The 2-hour arrival deadline for each stamp. Later prices revert.'],
          ['Bond', `${F.int(R.BOND)} $DECAY posted with createMarket. A single run gets it back with claimBond; a permanent listing burns it.`], ['Canonical inbox', 'Elysium\'s inbox on HyperEVM for retryable tickets.'],
          ['claimExcess', 'Returns the unmatched part of a deposit from t<sub>0</sub>.'], ['D · route gap', 'R<sub>lin</sub> − R<sub>comp</sub>. Positive after chop, negative after a steady run.'],
          ['DECAY', 'The side paid when D is positive.'], ['DecayVault', 'Elysium contract that holds deposits, records steps and settles.'],
          ['Epoch', 'One seven-day week of one market at one leverage, from t<sub>0</sub> to t<sub>0</sub> + 7 days.'], ['HOUSE-SEEDED', 'An epoch with house deposits on both sides.'],
          ['L', 'The leverage of a market: 2, 3 or 5.'], ['LOAD-MATCH', 'Only the matched size M plays on each side.'],
          ['M', 'Matched size per side, min(V<sub>DECAY</sub>, V<sub>TREND</sub>).'], ['R<sub>comp</sub>', 'L× return with L reset at every stamp, each day floored at 0.05.'],
          ['R<sub>lin</sub>', 'L× return counted from S<sub>0</sub> and S<sub>7</sub> only.'], ['RelayOracle', 'HyperEVM contract that records the stamp and sends it to Elysium.'],
          ['SAT-500', 'The split w = clamp(0.5 + D / 0.10, 0, 1). Saturates at ±500 bps.'], ['SLOT-30', `The first 30% of a crowded side's M, filled by priority deposits from wallets with ${F.int(R.THRESH)} $DECAY registered.`],
          ['Stamp S<sub>k</sub>', 'The oracle price recorded at the k-th 00:00 UTC of an epoch, k = 0 … 7.'], ['TREND', 'The side paid when D is negative.'],
          ['VOIDED', 'An epoch voided over a missing stamp. Every depositor claims back 100% of the deposit.'], ['w<sub>decay</sub>', 'DECAY\'s share of the pool after SAT-500. TREND gets the rest.']
        ].map(([t, d]) => `<div><dt class="mono">${t}</dt><dd>${d}</dd></div>`).join('')}</dl>
      </div></section>

      <section class="dx-cl" id="dx-fns"><div class="dx-h"><span class="dx-hn mono">C</span><h2>Functions</h2></div><div class="dx-b">
        ${sub('C.1', `Every function of the three contracts that changes state, with ${x('nextT0')} and the two DecayLens views pages and agents read: who can call it, what it does, and the custom errors it reverts with. The rest are plain getters. Functions marked ${x('nonReentrant')} in DecayVault also revert with ${x('ReentrantCall')} on a call back into the vault. Lines are in contracts/src.`)}
        <dl class="dx-gl">${DX_FN.map(([f, sig, a, b, does, errs]) => `<div><dt class="mono">${wbr(sig)}</dt><dd>${does.replace('dailyPx[index][day]', '<span class="mono dx-nw">$&</span>').replace('0x…dEaD', '<span class="dx-nw">$&</span>')}${errs ? `<br><span class="mono">${dxList(errs.split(' · '))}</span>` : ''}<br><span class="mono dx-nw">${f} ${a}–${b}</span></dd></div>`).join('')}</dl>
      </div></section>

      <section class="dx-cl" id="dx-errs"><div class="dx-h"><span class="dx-hn mono">D</span><h2>Errors</h2></div><div class="dx-b">
        ${sub('D.1', 'Every custom error in contracts/src, where it is declared, the function that raises it, and what triggers it.')}
        ${table(7, ['Error', 'Declared', 'Raised in', 'When'], DX_ERR.map(([e, f, l, w, why]) => ['`' + e, '`' + f + ' ' + l, '`' + w, why]),
          'Custom errors. DecayVault\'s and DecayMath\'s InvalidLeverage() share one selector.')}
      </div></section>
    </article>
    <footer class="foot"><div class="wrap">${MARK}<nav><a href="#route">Route</a><a href="#epochs">Epochs</a><a href="#record">Record</a><a href="#token">$DECAY</a></nav><div class="foot-c"><span class="mono">DCY-1 · ${T.wk(RUN_T0)} · Elysium 99901</span>${extLinks()}</div></div></footer>`;

    this.off = [];
    /* ---- contents, running head ---- */
    const secs = CL.map(([id, n, t]) => ({ id, n, t, el: $('#dx-' + id) }));
    const runH = () => (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--menu-h')) || 60) + 46;
    const go = id => { const s = $('#dx-' + id); if (!s) return; window.scrollTo({ top: s.getBoundingClientRect().top + window.scrollY - runH() - 18, behavior: RM ? 'auto' : 'smooth' }); };
    $$('#dx-toc [data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
    $$('.dx-link').forEach(b => b.onclick = () => { location.hash = b.dataset.href; });
    let cur = 0;
    const onScroll = () => {
      const y = runH() + 40; let i = 0; secs.forEach((s, k) => { if (s.el.getBoundingClientRect().top < y) i = k; }); cur = i;
      const tb = $('#dx-toc').getBoundingClientRect().bottom; $('#dx-run').classList.toggle('on', tb < runH());
      $('#dx-run-t').textContent = (/^\d/.test(secs[i].n) ? '§' : 'Annex ') + secs[i].n + ' · ' + secs[i].t;
    };
    window.addEventListener('scroll', onScroll, { passive: true }); this.off.push(() => window.removeEventListener('scroll', onScroll));
    $$('.dx-run-a').forEach(b => b.onclick = () => go(secs[clamp(cur + +b.dataset.dir, 0, secs.length - 1)].id));
    $('#dx-run-c').onclick = () => window.scrollTo({ top: $('#dx-toc').getBoundingClientRect().top + window.scrollY - 80, behavior: RM ? 'auto' : 'smooth' });
    onScroll();
    $$('.dx-copy').forEach(b => b.onclick = () => { const src = SRCS[+b.dataset.i]; try { navigator.clipboard.writeText(src).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1400); }, () => {}); } catch (e) {} });

    /* ---- Fig. 1: the SAT-500 split, every recorded week on it ---- */
    const satHost = $('#dx-sat-host');
    const sat = () => {
      const W = satHost.clientWidth || 720, narrow = W < 560, H = narrow ? 250 : 300, pl = narrow ? 34 : 56, pr = 18, pt = 22, pb = 42, Dm = 0.12;
      const X = d => pl + (clamp(d, -Dm, Dm) + Dm) / (2 * Dm) * (W - pl - pr), Y = w => pt + (1 - w) * (H - pt - pb);
      const curve = `M${X(-Dm)},${Y(0)} L${X(-0.05)},${Y(0)} L${X(0.05)},${Y(1)} L${X(Dm)},${Y(1)}`;
      let g = '';
      for (let p = -12; p <= 12; p++) { const xx = X(p / 100), major = p % 5 === 0 || p === 0; g += `<line class="${major ? 'mj' : ''}" x1="${xx}" y1="${Y(0) + 4}" x2="${xx}" y2="${Y(0) + (major ? 12 : 7)}"/>`; if (major && (!narrow || p % 10 === 0 || p === 5 || p === -5)) g += `<text x="${xx}" y="${Y(0) + 26}" text-anchor="middle">${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)}</text>`; }
      for (const w of [0, 0.5, 1]) g += `<line class="gy" x1="${pl}" y1="${Y(w)}" x2="${W - pr}" y2="${Y(w)}"/><text x="${pl - 8}" y="${Y(w) + 4}" text-anchor="end">${w.toFixed(1)}</text>`;
      const dots = routesAll.map(r => { const D = r.w.run.D, foc = r.market === 'xyz:NVDA' && r.w.t0 === wk.t0; return `<circle class="${D > 0 ? 'd' : D < 0 ? 't' : ''}${foc ? ' foc' : ''}" cx="${X(D).toFixed(1)}" cy="${Y(DC.split(D)).toFixed(1)}" r="${foc ? 6 : 3}"/>`; }).join('');
      satHost.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Split w against D">
        <defs><linearGradient id="dxsg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ff4d00" stop-opacity=".28"/><stop offset="1" stop-color="#ff4d00" stop-opacity=".06"/></linearGradient><linearGradient id="dxtg" x1="0" x2="0" y1="1" y2="0"><stop offset="0" stop-color="#3d7bff" stop-opacity=".22"/><stop offset="1" stop-color="#3d7bff" stop-opacity=".05"/></linearGradient></defs>
        <path d="${curve} L${X(Dm)},${Y(0)} L${X(-Dm)},${Y(0)} Z" fill="url(#dxsg)"/><path d="${curve} L${X(Dm)},${Y(1)} L${X(-Dm)},${Y(1)} Z" fill="url(#dxtg)"/>
        <rect class="band" x="${X(-0.05)}" y="${pt}" width="${X(0.05) - X(-0.05)}" height="${H - pt - pb}"/>
        <g class="ax">${g}</g><text class="cap" x="${(pl + W - pr) / 2}" y="${H - 4}" text-anchor="middle">D  (%p)</text>
        ${narrow ? '' : `<text class="cap d" x="${X(0.085)}" y="${Y(0.62)}" text-anchor="middle">DECAY share</text><text class="cap t" x="${X(-0.085)}" y="${Y(0.42)}" text-anchor="middle">TREND share</text>`}
        <path class="curve" d="${curve}"/>${dots}
        <g class="hov" id="dx-sat-hov" style="display:none"><line y1="${pt}" y2="${H - pb}"/><circle r="5"/><rect rx="3" height="22"/><text></text></g>
        ${narrow ? `<g class="lab"><line x1="${X(run.D) - 7}" y1="${Y(1) + 3}" x2="${pl + 150}" y2="${Y(1) + 2}"/><text x="${pl + 6}" y="${Y(1) + 6}">NVDA ${T.wk(wk.t0)} · w ${run.w.toFixed(4)}</text></g>`
          : `<g class="lab"><line x1="${X(run.D)}" y1="${Y(1) + 8}" x2="${X(run.D) - 18}" y2="${Y(1) + 42}"/><text x="${X(run.D) - 22}" y="${Y(1) + 56}" text-anchor="end">xyz:NVDA ${T.wk(wk.t0)} · D ${F.pp(run.D)} → w ${run.w.toFixed(4)}</text></g>`}</svg>`;
      const svg = $('svg', satHost), hov = $('#dx-sat-hov');
      svg.onpointermove = e => { const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) * W / r.width; if (px < pl || px > W - pr) { hov.style.display = 'none'; return; } const D = ((px - pl) / (W - pl - pr)) * 2 * Dm - Dm, p = DC.payout(D);
        hov.style.display = ''; const yy = Y(p.w); hov.querySelector('line').setAttribute('x1', px); hov.querySelector('line').setAttribute('x2', px); const c = hov.querySelector('circle'); c.setAttribute('cx', px); c.setAttribute('cy', yy);
        const t = hov.querySelector('text'); t.textContent = `D ${F.pp(D)} → w ${p.w.toFixed(4)} → DECAY ${p.decay.toFixed(2)} · TREND ${p.trend.toFixed(2)}`; const tw = t.getComputedTextLength() + 16, bx = clamp(px + 12, pl, W - pr - tw), by = yy < H / 2 ? yy + 12 : yy - 34;
        const rc = hov.querySelector('rect'); rc.setAttribute('x', bx); rc.setAttribute('y', by); rc.setAttribute('width', tw); t.setAttribute('x', bx + 8); t.setAttribute('y', by + 15); };
      svg.onpointerleave = () => { hov.style.display = 'none'; };
    };
    sat(); const ro1 = new ResizeObserver(() => sat()); ro1.observe(satHost); this.off.push(() => ro1.disconnect());

    /* ---- Fig. in clause 3: the W48 route, stamps linked to the table ---- */
    const route = { id: 'ex', market: 'xyz:NVDA', w: wk, pts: run.pts };
    let xr0 = 1, xr1 = 1, ymin = -0.06, ymax = 0.03; for (const p of run.pts) { xr0 = Math.min(xr0, p.x); xr1 = Math.max(xr1, p.x); ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y); }
    const ep = new Plate($('#dx-explate'), { xr: [Math.min(0.96, xr0 - 0.03), xr1 + 0.03], yr: [ymin - 0.02, Math.max(ymax + 0.015, 0.06)], hoverable: false, crosshair: true, padR: 112, padT: 22, padB: 54, reveal: true, notches: false, metalSeed: 31 });
    ep.setRoutes([]); ep.focus = route;
    // each capped-zone label sits at one end of its zone; where the week's trail inside the zone leaves too little room at both ends,
    // the price window widens on the side that needs less, so the label and the trail stay apart
    const XR = ep.o.xr.slice(), capX = [1, -1].map(sg => { const xs = []; run.pts.forEach((q, k) => { if (k) for (let j = 0; j <= 24; j++) { const p0 = run.pts[k - 1], f = j / 24; if (sg * (p0.y + (q.y - p0.y) * f) > ep.o.sat) xs.push(p0.x + (q.x - p0.x) * f); } }); return xs.length ? [Math.min(...xs), Math.max(...xs)] : null; });
    const epFit = () => {
      const wide = ep.w >= 640; ep.o.payScale = wide; ep.pr = wide ? 112 : 22;
      const g = ep.g; g.save(); g.font = '600 10px "Barlow Condensed", sans-serif'; const tw = Math.max(...['OVER +5%P · TREND CAPPED', 'UNDER −5%P · DECAY CAPPED'].map(t => g.measureText(t + (wide ? ' AT 200' : '')).width)); g.restore();
      const k = (tw + 26) / (ep.w - ep.pl - ep.pr); let [a, b] = XR;
      if (k > 0 && k < 0.9) for (let i = 0; i < 3; i++) for (const z of capX) if (z) { const aL = (z[0] - k * b) / (1 - k), bR = (z[1] - k * a) / (1 - k); if (aL >= a || bR <= b) continue; if (a - aL <= bR - b) a = aL; else b = bR; }
      ep.o.xr = [a, b];
    }; epFit(); ep.on('resize', epFit);
    let hk = -1;
    ep.extra.push((g, p) => {
      g.save(); g.font = '600 11px "Barlow Condensed", sans-serif'; g.textAlign = 'center';
      run.pts.forEach((q, k) => { if (!k || (k > 2 && k < 7 && k !== hk)) return; const a = p.anchor(q); const up = k === 1 || q.y > run.pts[k - 1].y; const ly = a.y + (up ? -14 : 16);
        g.fillStyle = k === hk ? '#ffffff' : 'rgba(200,208,216,.7)'; g.fillText('S' + k, a.x + (k === 1 ? 0 : 10), ly); });
      if (hk > 0) { const a = p.anchor(run.pts[hk]); g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 1.5; g.beginPath(); g.arc(a.x, a.y, 11, 0, Math.PI * 2); g.stroke(); g.strokeStyle = 'rgba(255,255,255,.25)'; g.beginPath(); g.arc(a.x, a.y, 18, 0, Math.PI * 2); g.stroke(); }
      g.restore();
    });
    $$('#dx-ext tbody tr').forEach(tr => { tr.onmouseenter = () => { hk = +tr.dataset.k; tr.classList.add('on'); }; tr.onmouseleave = () => { hk = -1; tr.classList.remove('on'); }; });

    /* ---- Fig. 3: timing diagram, with the real clock ---- */
    const tdg = $('#dx-tdg');
    const tdgDraw = () => {
      const W = tdg.clientWidth || 900, narrow = W < 560, lw = narrow ? 92 : 190, pr = 14, rowH = narrow ? 34 : 40, top = 28, H = top + rowH * 4 + 44;
      const h0 = -2, h1 = 4, X = h => lw + (h - h0) / (h1 - h0) * (W - lw - pr);
      const rows = [
        ['0x0807 oraclePx', 'live'], ['RelayOracle record', 'rec'], ['recordStep accepted', 'acc'], ['Epoch state', 'st']];
      let s = '';
      for (let h = h0; h <= h1; h++) { const xx = X(h), lab = ((h + 24) % 24).toString().padStart(2, '0') + ':00'; s += `<line class="grid${h === 0 ? ' zero' : ''}" x1="${xx}" y1="${top - 8}" x2="${xx}" y2="${top + rowH * 4}"/><text class="tk" x="${xx}" y="${top + rowH * 4 + 18}" text-anchor="middle">${lab}</text>`; }
      rows.forEach(([name, kind], i) => {
        const y = top + i * rowH, yh = y + 8, yl = y + rowH - 10;
        s += `<text class="rl" x="${narrow ? 4 : 0}" y="${y + rowH / 2 + 4}">${narrow ? name.replace('recordStep accepted', 'recordStep').replace('RelayOracle record', 'Relay').replace('0x0807 oraclePx', '0x0807').replace('Epoch state', 'Epoch') : name}</text>`;
        if (kind === 'live') { let d = `M${X(h0)},${(yh + yl) / 2}`; for (let h = h0; h <= h1; h += 0.05) d += ` L${X(h).toFixed(1)},${((yh + yl) / 2 + Math.sin(h * 37) * 3 + Math.sin(h * 91) * 2).toFixed(1)}`; s += `<path class="sig live" d="${d}"/>`; }
        if (kind === 'rec') s += `<path class="sig" d="M${X(h0)},${yl} L${X(0)},${yl} L${X(0)},${yh} L${X(1 / 6)},${yh} L${X(1 / 6)},${yl} L${X(h1)},${yl}"/><rect class="hi c" x="${X(0)}" y="${yh}" width="${X(1 / 6) - X(0)}" height="${yl - yh}"/><text class="an" x="${X(1 / 6) + 6}" y="${yh + 10}">${narrow ? 'first read kept' : '00:00–00:10 first read kept'}</text>`;
        if (kind === 'acc') s += `<path class="sig" d="M${X(h0)},${yl} L${X(0)},${yl} L${X(0)},${yh} L${X(2)},${yh} L${X(2)},${yl} L${X(h1)},${yl}"/><rect class="hi w" x="${X(0)}" y="${yh}" width="${X(2) - X(0)}" height="${yl - yh}"/><text class="an h" x="${X(2) + 6}" y="${yh + 10}">${narrow ? 'ABORT-2H' : 'ABORT-2H · later prices revert'}</text>`;
        if (kind === 'st') s += `<rect class="bar run" x="${X(h0)}" y="${yh}" width="${X(2) - X(h0)}" height="${yl - yh}" rx="3"/><text class="bt" x="${X(h0) + 8}" y="${(yh + yl) / 2 + 4}">RUNNING</text><rect class="bar void" x="${X(2)}" y="${yh}" width="${X(h1) - X(2)}" height="${yl - yh}" rx="3"/><text class="bt v" x="${X(2) + 8}" y="${(yh + yl) / 2 + 4}"></text>`;
      });
      s += `<g id="dx-now"><line class="now" y1="${top - 14}" y2="${top + rowH * 4 + 4}"/><text class="nowt" y="${top - 16}"></text></g>`;
      tdg.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Timing of one stamp">${s}</svg>`;
      // the void label takes the longest wording that ends inside its bar (02:00 to the right edge), measured in the drawn font
      const vt = $('.bt.v', tdg), room = X(h1) - X(2) - 16;
      for (const v of ['VOIDABLE if the stamp is missing · claimRefund 100%', 'VOIDABLE if missing', 'VOIDABLE']) { vt.textContent = v; if (vt.getComputedTextLength() <= room) break; }
      tdg._X = X; tdg._r = [h0, h1, lw, W - pr];
    };
    tdgDraw(); const ro2 = new ResizeObserver(() => tdgDraw()); ro2.observe(tdg); this.off.push(() => ro2.disconnect());
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(() => { if (tdg.isConnected) { tdgDraw(); epFit(); } });
    this.off.push(Ticker.add(() => {
      const nx = $('#dx-next'), n2 = $('#dx-next2'); if (nx) nx.textContent = T.hms(T.toNextStamp()); if (n2) n2.textContent = T.hms(T.toNextStamp());
      const g = $('#dx-now'); if (!g || !tdg._X) return;
      const tod = (T.now() % DAY) / 3600000; let h = tod > 12 ? tod - 24 : tod; const [h0, h1, xa, xb] = tdg._r;
      const inside = h >= h0 && h <= h1, xx = inside ? tdg._X(h) : (h < h0 ? xa : xb);
      g.querySelector('line').setAttribute('x1', xx); g.querySelector('line').setAttribute('x2', xx); g.classList.toggle('out', !inside);
      const t = g.querySelector('text'); const hh = Math.floor(tod), mm = Math.floor((tod - hh) * 60), ss = Math.floor(((tod - hh) * 60 - mm) * 60);
      t.textContent = `now ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')} UTC` + (inside ? '' : ' →');
      t.setAttribute('x', xx); t.setAttribute('text-anchor', xx > (xa + xb) / 2 ? 'end' : 'start');
    }));
  },
  unmount() { (this.off || []).forEach(f => f()); this.off = []; },
  tour() {
    const nv = MK['xyz:NVDA'], ex = nv.weeks.find(w => w.t0 === RUN_T0 - 7 * DAY) || nv.weeks[nv.weeks.length - 1];
    return [
      { sel: '#dx-tb', t: 'DCY-1', d: 'The full rule of a decay week, set out as a test specification. Fig. 1 and the worked example use recorded 00:00 UTC prices.' },
      { sel: '#dx-toc', t: 'Contents', d: '14 clauses and 4 annexes. Jump to any of them. The running head at the top follows you as you read.' },
      { sel: '#dx-fx', t: 'The rule', d: 'Two ways to hold L×, their gap D, and the SAT-500 split. These four lines are the whole split rule.' },
      { sel: '#dx-sat', t: 'Every recorded week', d: 'Each dot is a real week at 3×. Move along the line to read the split for any D.' },
      { sel: '#dx-ext', t: 'Worked example', d: `xyz:NVDA, ${T.range(ex.t0)}, day by day. Hover a row to light that day on the plate above.` },
      { sel: '#dx-pathfig', t: 'Stamp path', d: 'From the 0x0807 oracle on HyperEVM to DecayVault on Elysium. Every hop is an on-chain call.' },
      { sel: '#dx-tdg', t: 'Timing', d: 'A 10-minute record window, a 2-hour arrival deadline, and a full refund if a stamp never arrives.' },
      { sel: '#dx-limits', t: 'Limits', d: 'What the method does not cover, stated plainly.' },
      { sel: '#dx-codes', t: 'Contract excerpts', d: 'RelayOracle and DecayVault in Solidity, copied line for line with their file and line numbers.' },
    ];
  }
};
