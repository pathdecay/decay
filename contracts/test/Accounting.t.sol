// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";
import {VaultTestBase, Checks} from "./TestSupport.sol";
import {DecayVault} from "../src/DecayVault.sol";
import {DecayLens} from "../src/DecayLens.sol";
import {Matching} from "../src/libraries/Matching.sol";

contract AccountingTest is VaultTestBase {
    uint256 private constant SCALE = 1e9;

    struct Maximum {
        uint256 matchedDust;
        uint256 finalDustAtto;
    }

    function testAllocationUnits() external pure {
        _unit(5, 5, 10, 5, 10, 10, 0);
        _unit(1, 0, 1, 1, 1, 1, 0);
        _unit(0, 10, 40, 0, 20, 5, 5);
        _unit(2, 8, 40, 2, 20, 5, 4);
        _unit(10, 0, 30, 30, 10, 3, 6);
        _unit(5, 5, 40, 10, 0, 0, 10);
        _unit(0, 1, 2, 0, 1, 0, 0);
    }

    function testFixedResidualsAndTie() external {
        uint256 settled = vault.openNextEpoch(1);
        uint256 tied = vault.openNextEpoch(2);
        address[3] memory users = [ALICE, BOB, HOUSE];
        for (uint256 i; i < users.length; ++i) {
            _register(users[i], SLOT);
            _deposit(settled, users[i], D, AMOUNT, true);
        }
        _deposit(settled, HOUSE, T, AMOUNT + 5, false);
        _deposit(tied, ALICE, D, AMOUNT, false);
        _deposit(tied, BOB, T, AMOUNT, false);
        _publish(settled, _extreme());
        _publish(tied, _flat());
        vault.settle(settled);
        vault.settle(tied);
        assertEq(vault.epochs(settled).wDecay, WAD);
        assertEq(vault.epochs(tied).wDecay, WAD / 2);
        for (uint256 i; i < users.length; ++i) {
            DecayLens.UserView memory info = lens.userView(settled, users[i], D);
            assertEq(info.matched, 333334);
            assertEq(info.excess, 666664);
            uint256 actual = _claim(settled, users[i], D, false) + _claim(settled, users[i], D, true);
            (uint256 n, uint256 d) = Checks.residual(AMOUNT, AMOUNT, 3 * AMOUNT, 3 * AMOUNT, AMOUNT + 5, WAD, actual);
            assertEq(n, 3 * d);
            assertEq(AMOUNT - info.matched - info.excess, 2);
        }
        assertEq(_claim(settled, HOUSE, T, true), 0);
        assertEq(_claim(tied, ALICE, D, true), AMOUNT);
        assertEq(_claim(tied, BOB, T, true), AMOUNT);
        assertEq(usd.balanceOf(address(vault)), 9);
        console2.log("fixed match residual wei", uint256(2));
        console2.log("fixed final residual wei", uint256(3));
        console2.log("tie final residual wei", uint256(0));
        console2.log("fixed vault dust wei", uint256(9));
    }

    function testFuzzActualClaims(uint256 seed) external {
        _case(seed);
    }

    function testResidualSample() external {
        Maximum memory maxHeavy;
        Maximum memory maxLight;
        for (uint256 i; i < 512; ++i) {
            uint256 snap = vm.snapshotState();
            (Maximum memory heavy, Maximum memory light) = _case(uint256(keccak256(abi.encode("residual", i))));
            assertTrue(vm.revertToStateAndDelete(snap));
            maxHeavy = _max(maxHeavy, heavy);
            maxLight = _max(maxLight, light);
        }
        console2.log("residual sample cases", uint256(512));
        console2.log("heavy sample match residual wei", maxHeavy.matchedDust);
        console2.log("light sample match residual wei", maxLight.matchedDust);
        console2.log("heavy sample final residual atto-wei", maxHeavy.finalDustAtto);
        console2.log("light sample final residual atto-wei", maxLight.finalDustAtto);
    }

    function _case(uint256 seed) private returns (Maximum memory maxHeavy, Maximum memory maxLight) {
        uint256 epoch = vault.openNextEpoch(1);
        address[3] memory users = [ALICE, BOB, HOUSE];
        for (uint256 i; i < users.length; ++i) {
            _register(users[i], SLOT);
            for (uint256 k; k < 2; ++k) {
                uint256 input = uint256(keccak256(abi.encode(seed, i, k)));
                DecayVault.Side side = k == 0 ? D : T;
                _deposit(epoch, users[i], side, AMOUNT + input % SCALE, input % 2 == 0);
                if (input % 3 == 0) _deposit(epoch, users[i], side, AMOUNT + (input >> 64) % SCALE, input % 2 != 0);
            }
        }
        uint64[8] memory path = _flat();
        for (uint256 k; k < path.length; ++k) {
            // forge-lint: disable-next-line(unsafe-typecast)
            path[k] = uint64(900000 + uint256(keccak256(abi.encode(seed, k))) % 200001);
        }
        if (seed % 7 == 0) path = _extreme();
        _publish(epoch, path);
        vault.settle(epoch);
        DecayVault.Epoch memory e = vault.epochs(epoch);
        uint256 m = e.vDecay < e.vTrend ? e.vDecay : e.vTrend;
        for (uint256 k; k < 2; ++k) {
            bool isDecay = k == 0;
            uint256 v = isDecay ? e.vDecay : e.vTrend;
            uint256 h = isDecay ? e.hDecay : e.hTrend;
            uint256 w = isDecay ? e.wDecay : WAD - e.wDecay;
            for (uint256 i; i < users.length; ++i) {
                Maximum memory sample = _position(epoch, users[i], isDecay ? D : T, v, h, m, w);
                if (v == m) maxLight = _max(maxLight, sample);
                else maxHeavy = _max(maxHeavy, sample);
            }
        }
        assertLe(usd.balanceOf(address(vault)), 15);
    }

    function _position(uint256 epoch, address user, DecayVault.Side side, uint256 v, uint256 h, uint256 m, uint256 w)
        private
        returns (Maximum memory sample)
    {
        DecayVault.Position memory p = vault.positions(epoch, user, side);
        uint256 amount = uint256(p.pri) + p.reg;
        (uint256 matched, uint256 excess) = Checks.allocation(p.pri, amount, v, h, m);
        DecayLens.UserView memory info = lens.userView(epoch, user, side);
        assertEq(info.matched, matched);
        assertEq(info.excess, excess);
        uint256 excessPaid = _claim(epoch, user, side, false);
        uint256 payout = _claim(epoch, user, side, true);
        assertEq(excessPaid, excess);
        assertEq(payout, matched * 2 * w / WAD);
        sample.matchedDust = amount - matched - excess;
        (uint256 n, uint256 d) = Checks.residual(p.pri, amount, v, h, m, w, excessPaid + payout);
        assertLe(sample.matchedDust, v == m ? 0 : 2);
        assertLt(n, (v == m ? 1 : 5) * d);
        sample.finalDustAtto = n * WAD / d;
    }

    function _max(Maximum memory a, Maximum memory b) private pure returns (Maximum memory) {
        return Maximum(
            a.matchedDust >= b.matchedDust ? a.matchedDust : b.matchedDust,
            a.finalDustAtto >= b.finalDustAtto ? a.finalDustAtto : b.finalDustAtto
        );
    }

    function _unit(uint128 pri, uint128 reg, uint128 v, uint128 h, uint128 m, uint256 matched, uint256 excess)
        private
        pure
    {
        (uint256 a, uint256 b) = Matching.allocation(pri, reg, v, h, m);
        assertEq(a, matched);
        assertEq(b, excess);
    }
}
