// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {VaultTestBase, TestToken} from "./TestSupport.sol";
import {DecayVault} from "../src/DecayVault.sol";
import {DecayLens} from "../src/DecayLens.sol";
import {DecayMath} from "../src/libraries/DecayMath.sol";
import {AddressAlias} from "../src/libraries/AddressAlias.sol";

contract VaultTest is VaultTestBase {
    struct Reference {
        uint64[] raw;
        uint8 leverage;
        uint256 floor;
        uint256 ceil;
        uint256 decayAmount;
        uint256 trendAmount;
        uint256 siteDeltaAtto;
        string market;
        uint256 t0Ms;
        uint256 size;
    }

    function testFixtures() external {
        string memory source = vm.readFile("test/fixtures/weeks104.json");
        Reference[] memory rows = abi.decode(vm.parseJson(source, ".rows"), (Reference[]));
        assertEq(rows.length, 312);
        for (uint256 i; i < rows.length; ++i) {
            Reference memory row = rows[i];
            uint64[8] memory path;
            assertEq(row.raw.length, path.length);
            for (uint256 k; k < path.length; ++k) {
                path[k] = row.raw[k];
            }
            (, uint256 epoch) = _create(INDEX, row.leverage, false);
            _deposit(epoch, ALICE, D, 100 * AMOUNT, false);
            _deposit(epoch, BOB, T, 100 * AMOUNT, false);
            _publish(epoch, path);
            vault.settle(epoch);
            uint256 w = vault.epochs(epoch).wDecay;
            assertEq(w, DecayMath.weight(path, row.leverage));
            assertEq(_claim(epoch, ALICE, D, true), row.decayAmount);
            assertEq(_claim(epoch, BOB, T, true), row.trendAmount);
        }
        console2.log("fixture cases", rows.length);
        console2.log("weight mismatch wei", uint256(0));
        console2.log("payout mismatch wei", uint256(0));
    }

    function testCompCap() external {
        uint256 epoch = vault.openNextEpoch(1);
        _deposit(epoch, ALICE, D, AMOUNT, false);
        _deposit(epoch, BOB, T, AMOUNT, false);
        _publish(epoch, _extreme());
        vault.settle(epoch);
        assertGt(uint256(298 ** 7), uint256(3 * 100 ** 7));
        uint256 w = vault.epochs(epoch).wDecay;
        assertEq(w, WAD);
        console2.log("exact cap vector weight wei", uint256(0));
        console2.log("implementation cap vector weight wei", w);
        console2.log("settlement reverts", uint256(0));
    }

    function testSenderAndPriceBoundary() external {
        uint256 epoch = vault.openNextEpoch(1);
        DecayVault.Epoch memory e = vault.epochs(epoch);
        uint32[] memory one = new uint32[](1);
        uint64[] memory price = new uint64[](1);
        one[0] = INDEX;
        price[0] = 100;
        address[4] memory invalid = [L1, BOB, AddressAlias.applyL1ToL2Alias(address(0xDEAD)), address(this)];
        for (uint256 i; i < invalid.length; ++i) {
            vm.startPrank(invalid[i]);
            vm.expectRevert(DecayVault.UnauthorizedRelay.selector);
            vault.recordStep(INDEX, e.day0, 100);
            vm.expectRevert(DecayVault.UnauthorizedRelay.selector);
            vault.recordStepBatch(one, e.day0, price);
            vm.expectRevert(DecayVault.UnauthorizedRelay.selector);
            vault.markIndexVerified(281);
            vm.stopPrank();
        }

        vm.startPrank(vault.relayAlias());
        vm.expectRevert(DecayVault.InvalidBatch.selector);
        vault.recordStepBatch(new uint32[](0), e.day0, price);
        vm.expectRevert(DecayVault.InvalidBatch.selector);
        vault.recordStepBatch(new uint32[](0), e.day0, new uint64[](0));
        vm.expectRevert(DecayVault.InvalidStamp.selector);
        vault.recordStep(INDEX, e.day0, 0);
        vm.warp(e.t0 + 2 hours);
        vault.recordStep(159, e.day0, 100);
        vm.expectRevert(DecayVault.InvalidStamp.selector);
        vault.recordStep(159, e.day0, 101);
        vm.warp(e.t0 + 2 hours + 1);
        vm.expectRevert(DecayVault.StampDeadlinePassed.selector);
        vault.recordStep(INDEX, e.day0, 100);
        vm.stopPrank();
        vault.voidEpoch(epoch, 0);
        vm.prank(vault.relayAlias());
        vm.expectRevert(DecayVault.StampDeadlinePassed.selector);
        vault.recordStep(INDEX, e.day0, 100);
        assertEq(vault.dailyPx(159, e.day0), 100);
        assertEq(vault.dailyPx(INDEX, e.day0), 0);
    }

    function testFuzzScopedAndTerminal(uint64[8] memory path, uint16[8] memory arrivals, uint64 noise, uint8 omitted)
        external
    {
        uint256 epoch = vault.openNextEpoch(1);
        DecayVault.Epoch memory e = vault.epochs(epoch);
        _deposit(epoch, ALICE, D, AMOUNT, false);
        _deposit(epoch, BOB, T, AMOUNT, false);
        uint8 missing = 8;
        _record(INDEX, e.day0 - 1, noise == 0 ? 1 : noise);
        for (uint8 k; k < 8; ++k) {
            if (path[k] == 0) path[k] = 1;
            uint256 arrival = arrivals[k] % 7402;
            vm.warp(e.t0 + k * 1 days + arrival);
            _record(INDEX + 1, e.day0 + k + 1, noise == 0 ? 1 : noise);
            if (omitted % 10 == k) {
                if (missing == 8) missing = k;
                continue;
            }
            if (arrival > 2 hours) {
                if (missing == 8) missing = k;
                vm.expectRevert(DecayVault.StampDeadlinePassed.selector);
            }
            _record(INDEX, e.day0 + k, path[k]);
        }
        vm.warp(e.t0 + 7 days + 2 hours + 1);
        _record(INDEX, e.day0 + 8, noise == 0 ? 1 : noise);
        if (missing == 8) {
            for (uint8 k; k < 8; ++k) {
                vm.expectRevert(DecayVault.CannotVoid.selector);
                vault.voidEpoch(epoch, k);
            }
            vault.settle(epoch);
            assertEq(vault.epochs(epoch).wDecay, DecayMath.weight(path, 3));
        } else {
            vm.expectRevert(DecayVault.CannotSettle.selector);
            vault.settle(epoch);
            vault.voidEpoch(epoch, missing);
        }
        vm.expectRevert(DecayVault.CannotSettle.selector);
        vault.settle(epoch);
        vm.expectRevert(DecayVault.CannotVoid.selector);
        vault.voidEpoch(epoch, missing == 8 ? 0 : missing);
    }

    function testSlotFlashLoanSybilAndExactUnlock() external {
        uint256 e = vault.openNextEpoch(1);
        _deposit(e, ALICE, D, AMOUNT, false);
        _register(ALICE, SLOT - 1);
        vm.startPrank(ALICE);
        vm.expectRevert(DecayVault.SlotThreshold.selector);
        vault.deposit(e, D, AMOUNT, true);
        vm.expectRevert(DecayVault.SlotThreshold.selector);
        vault.upgradeToPriority(e, D);
        vault.registerSlot(1);
        vault.deposit(e, D, AMOUNT, true);
        vault.upgradeToPriority(e, D);
        vm.expectRevert(DecayVault.SlotStillLocked.selector);
        vault.unlockSlot(SLOT);
        vm.stopPrank();
        vm.prank(BOB);
        vm.expectRevert(DecayVault.SlotThreshold.selector);
        vault.deposit(e, T, AMOUNT, true);
        assertEq(decay.balanceOf(address(vault)), SLOT);
        assertEq(vault.slotUnlockTime(ALICE), vault.epochs(e).t0);

        vm.warp(vault.epochs(e).t0);
        uint256 old = decay.balanceOf(ALICE);
        vm.startPrank(ALICE);
        vault.unlockSlot(1);
        assertEq(vault.slotLocked(ALICE), SLOT - 1);
        vault.unlockSlot(SLOT - 1);
        vm.expectRevert(DecayVault.InsufficientSlot.selector);
        vault.unlockSlot(1);
        vm.stopPrank();
        assertEq(decay.balanceOf(ALICE) - old, SLOT);
        assertEq(decay.balanceOf(address(vault)), 0);
    }

    function testFeeToken() external {
        TestToken fee = new TestToken(true);
        DecayVault feeVault = _newVault(fee);
        fee.mint(ALICE, SLOT);
        vm.startPrank(ALICE);
        fee.approve(address(feeVault), SLOT);
        vm.expectRevert(DecayVault.TokenTransfer.selector);
        feeVault.registerSlot(SLOT);
        vm.stopPrank();
        assertEq(fee.balanceOf(ALICE), SLOT);
        assertEq(fee.balanceOf(address(feeVault)), 0);
        assertEq(feeVault.slotLocked(ALICE), 0);
    }

    function testOpeningAndConstructor() external {
        uint256 boundary = vault.nextT0(block.timestamp);
        assertEq(vault.nextT0(boundary - 1 hours), boundary);
        assertEq(vault.nextT0(boundary - 1 hours + 1), boundary + 7 days);
        assertEq(vault.marketCount(), 3);
        assertEq(vault.markets(1).index, INDEX);
        assertEq(vault.markets(2).index, 159);
        assertEq(vault.markets(3).index, 0);
        (, uint256 single) = _create(INDEX, 3, false);
        uint256 permanent = vault.openNextEpoch(1);
        assertEq(vault.epochs(single).t0, vault.epochs(permanent).t0);
        vm.expectRevert(DecayVault.EpochAlreadyOpened.selector);
        vault.openNextEpoch(1);
        uint256 singleMarket = vault.epochs(single).marketId;
        vm.expectRevert(DecayVault.MarketNotPermanent.selector);
        vault.openNextEpoch(singleMarket);
        vm.expectRevert(DecayVault.UnverifiedIndex.selector);
        _create(99, 3, false);
        vm.expectRevert(DecayVault.InvalidLeverage.selector);
        _create(INDEX, 4, false);
        (uint32[] memory indices, DecayVault.InitialMarket[] memory markets) = _defaults();
        markets[0].leverage = 4;
        vm.expectRevert(DecayVault.InvalidLeverage.selector);
        new DecayVault(usd, decay, L1, HOUSE, SLOT, BOND, OFFSET, indices, markets);
        markets[0].leverage = 3;
        markets[0].index = 99;
        vm.expectRevert(DecayVault.UnverifiedIndex.selector);
        new DecayVault(usd, decay, L1, HOUSE, SLOT, BOND, OFFSET, indices, markets);
    }

    function testBondTerminalPaths() external {
        uint256 burnBefore = decay.balanceOf(vault.BURN());
        _create(INDEX, 3, true);
        assertEq(decay.balanceOf(vault.BURN()) - burnBefore, BOND);
        (, uint256 settled) = _create(INDEX, 3, false);
        (, uint256 voided) = _create(159, 3, false);
        (, uint256 unmatched) = _create(0, 3, false);
        _deposit(settled, ALICE, D, AMOUNT, false);
        _deposit(settled, BOB, T, AMOUNT, false);
        _deposit(voided, ALICE, D, AMOUNT, false);
        _deposit(voided, BOB, T, AMOUNT, false);
        _deposit(unmatched, ALICE, D, AMOUNT, false);
        vm.expectRevert(DecayVault.CannotClaim.selector);
        vault.claimBond(unmatched);
        _publish(settled, _flat());
        vault.settle(settled);
        vault.voidEpoch(voided, 0);
        uint256[3] memory epochs = [settled, voided, unmatched];
        for (uint256 i; i < epochs.length; ++i) {
            uint256 before = decay.balanceOf(ALICE);
            vm.prank(BOB);
            assertEq(vault.claimBond(epochs[i]), BOND);
            vm.expectRevert(DecayVault.CannotClaim.selector);
            vault.claimBond(epochs[i]);
            assertEq(decay.balanceOf(ALICE) - before, BOND);
        }
        _claim(settled, ALICE, D, true);
        uint256 afterPayout = usd.balanceOf(ALICE);
        vm.prank(ALICE);
        vm.expectRevert(DecayVault.CannotClaim.selector);
        vault.claimPayout(settled, D);
        assertEq(usd.balanceOf(ALICE), afterPayout);
    }

    function testVoidLifecycleAndLens() external {
        uint256 epoch = vault.openNextEpoch(1);
        DecayVault.Epoch memory e = vault.epochs(epoch);
        assertEq(uint8(lens.epochView(epoch).phase), uint8(DecayLens.Phase.LOADING));
        assertEq(lens.epochView(epoch).nextVoidAt, e.t0 + 2 hours + 1);
        vm.recordLogs();
        _deposit(epoch, HOUSE, D, AMOUNT, false);
        _deposit(epoch, HOUSE, T, AMOUNT, false);
        _deposit(epoch, HOUSE, T, AMOUNT, false);
        uint256 seeded;
        bytes32 signature = keccak256("HouseSeeded(uint256)");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == signature) ++seeded;
        }
        assertEq(seeded, 1);
        assertTrue(lens.epochView(epoch).houseSeeded);
        _deposit(epoch, ALICE, D, 4 * AMOUNT, false);
        assertEq(lens.userView(epoch, ALICE, D).claimableExcess, 0);
        vm.warp(e.t0);
        vm.expectRevert(DecayVault.DepositClosed.selector);
        _deposit(epoch, ALICE, D, AMOUNT, false);
        assertEq(uint8(lens.epochView(epoch).phase), uint8(DecayLens.Phase.RUNNING));
        uint256 excess = _claim(epoch, ALICE, D, false);
        assertGt(excess, 0);
        assertLt(excess, 4 * AMOUNT);
        vm.warp(e.t0 + 2 hours);
        vm.expectRevert(DecayVault.CannotVoid.selector);
        vault.voidEpoch(epoch, 0);
        vm.warp(e.t0 + 2 hours + 1);
        vault.voidEpoch(epoch, 0);
        assertEq(uint8(lens.epochView(epoch).phase), uint8(DecayLens.Phase.VOIDED));
        uint256 quoted = lens.userView(epoch, ALICE, D).claimableRefund;
        uint256 before = usd.balanceOf(ALICE);
        vm.prank(ALICE);
        uint256 refund = vault.claimRefund(epoch, D);
        assertEq(usd.balanceOf(ALICE) - before, quoted);
        assertEq(refund, quoted);
        assertEq(excess + refund, 4 * AMOUNT);
        DecayLens.UserView memory afterView = lens.userView(epoch, ALICE, D);
        assertEq(afterView.claimableExcess + afterView.claimableRefund + afterView.claimablePayout, 0);
        vm.startPrank(ALICE);
        vm.expectRevert(DecayVault.CannotClaim.selector);
        vault.claimExcess(epoch, D);
        vm.expectRevert(DecayVault.CannotClaim.selector);
        vault.claimRefund(epoch, D);
        vm.expectRevert(DecayVault.CannotClaim.selector);
        vault.claimPayout(epoch, D);
        vm.stopPrank();

        uint256 next = vault.openNextEpoch(1);
        assertGt(vault.epochs(next).t0, e.t0);
        assertEq(lens.latestEpoch(1), next);
        assertEq(lens.marketCount(), 3);
        assertEq(lens.epochCount(), 2);
    }
}
