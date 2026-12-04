// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {VaultTestBase, TestToken, Checks} from "./TestSupport.sol";
import {DecayVault} from "../src/DecayVault.sol";
import {DecayLens} from "../src/DecayLens.sol";

contract SolvencyHandler is Test {
    DecayVault private immutable vault;
    DecayLens private immutable lens;
    TestToken private immutable usd;
    TestToken private immutable decay;
    address private immutable alias_;
    uint256 private immutable t0;
    address[3] private users;
    uint256[3] private epochs;
    uint32[3] private indices = [uint32(10002), 159, 0];
    mapping(uint256 => mapping(address => mapping(DecayVault.Side => uint256))) private paid;
    uint256 private nextDay;

    constructor(DecayVault v, DecayLens l, TestToken u, TestToken d, address[3] memory actors, uint256[3] memory IDs) {
        vault = v;
        lens = l;
        usd = u;
        decay = d;
        users = actors;
        epochs = IDs;
        alias_ = v.relayAlias();
        t0 = v.epochs(IDs[0]).t0;
    }

    function fundSlot(uint256 seed, uint96 amount) external {
        address user = users[seed % 3];
        uint256 quantity = uint256(amount) % (vault.slotThreshold() * 2) + 1;
        vm.prank(user);
        vault.registerSlot(quantity);
    }

    function unfreeze(uint256 seed, uint96 amount) external {
        address user = users[seed % 3];
        uint256 locked = vault.slotLocked(user);
        if (locked == 0 || vm.getBlockTimestamp() < vault.slotUnlockTime(user)) return;
        vm.prank(user);
        vault.unlockSlot(uint256(amount) % locked + 1);
    }

    function deposit(uint256 seed, uint32 amount, bool priority) external {
        (uint256 i, address user, DecayVault.Side side) = _target(seed);
        if (vm.getBlockTimestamp() >= t0 || (i == 2 && side == DecayVault.Side.TREND)) return;
        priority = priority && vault.slotLocked(user) >= vault.slotThreshold();
        vm.prank(user);
        vault.deposit(epochs[i], side, 1e6 + uint256(amount) % 1e9, priority);
    }

    function upgrade(uint256 seed) external {
        (uint256 i, address user, DecayVault.Side side) = _target(seed);
        if (vm.getBlockTimestamp() >= t0 || vault.slotLocked(user) < vault.slotThreshold()) return;
        vm.prank(user);
        vault.upgradeToPriority(epochs[i], side);
    }

    function advance(uint64 seed) external {
        if (nextDay > 7) return;
        vm.warp(t0 + nextDay * 1 days + uint256(seed) % 601);
        _record(0, nextDay, seed);
        ++nextDay;
    }

    function record(uint256 seed, uint64 price) external {
        if (nextDay == 0) return;
        _record(seed % 3, nextDay - 1, price);
    }

    function settle(uint256 seed) external {
        _settle(seed % 3);
    }

    function voidMissing(uint256 seed) external {
        uint256 i = seed % 3;
        DecayVault.Epoch memory e = vault.epochs(epochs[i]);
        if (e.state != DecayVault.State.ACTIVE) return;
        uint8 k = uint8((seed / 3) % 8);
        if (vm.getBlockTimestamp() <= t0 + uint256(k) * 1 days + 2 hours || vault.dailyPx(indices[i], e.day0 + k) != 0)
        {
            return;
        }
        vault.voidEpoch(epochs[i], k);
    }

    function claim(uint256 seed) external {
        (uint256 i, address user, DecayVault.Side side) = _target(seed);
        _claim(epochs[i], user, side, (seed / 18) % 3);
    }

    function bond(uint256 seed) external {
        _bond(epochs[seed % 3]);
    }

    function audit() external view {
        uint256 usdRequired;
        uint256 decayRequired;
        for (uint256 i; i < users.length; ++i) {
            decayRequired += vault.slotLocked(users[i]);
        }
        for (uint256 i; i < epochs.length; ++i) {
            uint256 id = epochs[i];
            DecayVault.Epoch memory e = vault.epochs(id);
            if (!e.bondClaimed) decayRequired += e.bond;
            uint256 paidFromEpoch;
            for (uint256 j; j < users.length; ++j) {
                for (uint256 k; k < 2; ++k) {
                    DecayVault.Side side = DecayVault.Side(k);
                    DecayVault.Position memory p = vault.positions(id, users[j], side);
                    uint256 amount = uint256(p.pri) + p.reg;
                    uint256 paidHere = paid[id][users[j]][side];
                    paidFromEpoch += paidHere;
                    if (e.state == DecayVault.State.SETTLED) {
                        if (amount == 0) continue;
                        DecayLens.UserView memory info = lens.userView(id, users[j], side);
                        usdRequired += info.claimableExcess + info.claimablePayout;
                    } else {
                        if (e.state == DecayVault.State.VOIDED) {
                            uint256 possibleRefund = p.refunded ? 0 : amount - p.claimedExcess;
                            assertEq(paidHere + possibleRefund, amount);
                        }
                        usdRequired += amount - paidHere;
                    }
                }
            }
            assertLe(paidFromEpoch, uint256(e.vDecay) + e.vTrend);
        }
        assertGe(usd.balanceOf(address(vault)), usdRequired);
        assertEq(decay.balanceOf(address(vault)), decayRequired);
    }

    function finish() external returns (uint256 dust, uint256 settledCount, uint256 voidedCount) {
        while (nextDay <= 7) {
            vm.warp(t0 + nextDay * 1 days);
            _record(0, nextDay, 1000000);
            ++nextDay;
        }
        vm.warp(t0 + 7 days + 2 hours + 1);
        for (uint256 i; i < epochs.length; ++i) {
            uint256 id = epochs[i];
            _settle(i);
            DecayVault.Epoch memory e = vault.epochs(id);
            uint256 m = e.vDecay < e.vTrend ? e.vDecay : e.vTrend;
            if (e.state == DecayVault.State.ACTIVE && m != 0) {
                for (uint8 k; k < 8; ++k) {
                    if (vault.dailyPx(indices[i], e.day0 + k) != 0) continue;
                    vault.voidEpoch(id, k);
                    break;
                }
                e = vault.epochs(id);
            }
            uint256 paidFromEpoch;
            for (uint256 j; j < users.length; ++j) {
                address user = users[j];
                for (uint256 k; k < 2; ++k) {
                    DecayVault.Side side = DecayVault.Side(k);
                    _claim(id, user, side, 0);
                    _claim(id, user, side, 1);
                    _claim(id, user, side, 2);
                    uint256 amountPaid = paid[id][user][side];
                    paidFromEpoch += amountPaid;
                    DecayVault.Position memory p = vault.positions(id, user, side);
                    uint256 d = uint256(p.pri) + p.reg;
                    if (e.state != DecayVault.State.SETTLED) {
                        assertEq(amountPaid, d);
                        continue;
                    }
                    uint256 v = k == 0 ? e.vDecay : e.vTrend;
                    uint256 h = k == 0 ? e.hDecay : e.hTrend;
                    uint256 w = k == 0 ? e.wDecay : 1e18 - e.wDecay;
                    (uint256 matched, uint256 excess) = Checks.allocation(p.pri, d, v, h, m);
                    assertLe(d - matched - excess, v == m ? 0 : 2);
                    (uint256 n, uint256 denom) = Checks.residual(p.pri, d, v, h, m, w, amountPaid);
                    assertLt(n, (v == m ? 1 : 5) * denom);
                }
            }
            if (e.state == DecayVault.State.SETTLED) {
                dust += uint256(e.vDecay) + e.vTrend - paidFromEpoch;
                ++settledCount;
            }
            if (e.state == DecayVault.State.VOIDED) ++voidedCount;
            _bond(id);
        }
        for (uint256 j; j < users.length; ++j) {
            uint256 locked = vault.slotLocked(users[j]);
            vm.prank(users[j]);
            vault.unlockSlot(locked);
        }
        assertEq(usd.balanceOf(address(vault)), dust);
        assertEq(decay.balanceOf(address(vault)), 0);
        assertGe(settledCount, 1);
        this.audit();
    }

    function _target(uint256 seed) private view returns (uint256, address, DecayVault.Side) {
        return (seed % 3, users[(seed / 3) % 3], DecayVault.Side((seed / 9) % 2));
    }

    function _record(uint256 i, uint256 day, uint64 raw) private {
        uint256 key = t0 / 1 days + day;
        if (i == 1 && day == 0) return;
        if (vault.dailyPx(indices[i], key) != 0) return;
        vm.prank(alias_);
        vault.recordStep(indices[i], key, 900000 + raw % 200001);
    }

    function _settle(uint256 i) private {
        uint256 id = epochs[i];
        DecayVault.Epoch memory e = vault.epochs(id);
        if (e.state != DecayVault.State.ACTIVE || e.vDecay == 0 || e.vTrend == 0) return;
        for (uint256 k; k < 8; ++k) {
            if (vault.dailyPx(indices[i], e.day0 + k) == 0) return;
        }
        vault.settle(id);
    }

    function _claim(uint256 id, address user, DecayVault.Side side, uint256 mode) private {
        DecayLens.UserView memory info = lens.userView(id, user, side);
        uint256 quote = mode == 0 ? info.claimableExcess : mode == 1 ? info.claimablePayout : info.claimableRefund;
        if (quote == 0) return;
        uint256 prior = usd.balanceOf(user);
        vm.prank(user);
        uint256 actual = mode == 0
            ? vault.claimExcess(id, side)
            : mode == 1 ? vault.claimPayout(id, side) : vault.claimRefund(id, side);
        assertEq(actual, quote);
        assertEq(usd.balanceOf(user) - prior, actual);
        paid[id][user][side] += actual;
    }

    function _bond(uint256 id) private {
        DecayVault.Epoch memory e = vault.epochs(id);
        if (
            e.bondClaimed
                || (e.state == DecayVault.State.ACTIVE
                    && (vm.getBlockTimestamp() < t0 || (e.vDecay != 0 && e.vTrend != 0)))
        ) return;
        address opener = vault.markets(e.marketId).opener;
        uint256 prior = decay.balanceOf(opener);
        assertEq(vault.claimBond(id), e.bond);
        assertEq(decay.balanceOf(opener) - prior, e.bond);
    }
}

contract SolvencyTest is VaultTestBase {
    SolvencyHandler private handler;

    function setUp() public override {
        super.setUp();
        (, uint256 happy) = _create(INDEX, 3, false);
        (, uint256 missing) = _create(159, 3, false);
        (, uint256 oneSided) = _create(0, 3, false);
        _register(ALICE, SLOT);
        _deposit(happy, ALICE, D, 3 * AMOUNT, true);
        _deposit(happy, BOB, T, 2 * AMOUNT, false);
        _deposit(missing, ALICE, D, 3 * AMOUNT, true);
        _deposit(missing, BOB, T, 2 * AMOUNT, false);
        _deposit(oneSided, HOUSE, D, AMOUNT, false);
        handler = new SolvencyHandler(vault, lens, usd, decay, [ALICE, BOB, HOUSE], [happy, missing, oneSided]);

        bytes4[] memory selectors = new bytes4[](10);
        selectors[0] = handler.fundSlot.selector;
        selectors[1] = handler.unfreeze.selector;
        selectors[2] = handler.deposit.selector;
        selectors[3] = handler.upgrade.selector;
        selectors[4] = handler.advance.selector;
        selectors[5] = handler.record.selector;
        selectors[6] = handler.settle.selector;
        selectors[7] = handler.voidMissing.selector;
        selectors[8] = handler.claim.selector;
        selectors[9] = handler.bond.selector;
        targetContract(address(handler));
        targetSelector(FuzzSelector(address(handler), selectors));
    }

    function invariantSolvency() external view {
        handler.audit();
    }

    function afterInvariant() external {
        (uint256 dust, uint256 settled, uint256 voided) = handler.finish();
        console2.log("terminal dust wei, settled epochs, voided epochs", dust, settled, voided);
    }
}
