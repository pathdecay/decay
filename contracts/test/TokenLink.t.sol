// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {DecayVault, DecayLens, TestToken, VaultTestBase} from "./TestSupport.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";

contract TokenLinkTest is VaultTestBase {
    event DecayTokenSet(address token);

    function setUp() public override {
        super.setUp();
        vault = _newVault(TestToken(address(0)));
        lens = new DecayLens(vault);
        alias_ = vault.relayAlias();
        _fund(ALICE);
        _fund(HOUSE);
    }

    function testLinksOnlyOnceWithTheDeploymentAccount() external {
        assertEq(vault.tokenSetter(), address(this));
        assertEq(address(vault.decayToken()), address(0));
        vm.prank(ALICE);
        vm.expectRevert(DecayVault.UnauthorizedSetter.selector);
        vault.setDecayToken(decay);
        vm.expectRevert(DecayVault.InvalidConfiguration.selector);
        vault.setDecayToken(IERC20(address(0)));
        vm.expectRevert(DecayVault.InvalidConfiguration.selector);
        vault.setDecayToken(usd);
        vm.expectRevert(DecayVault.InvalidConfiguration.selector);
        vault.setDecayToken(IERC20(ALICE));
        vm.expectEmit(false, false, false, true, address(vault));
        emit DecayTokenSet(address(decay));
        vault.setDecayToken(decay);
        assertEq(address(vault.decayToken()), address(decay));
        TestToken other = new TestToken(false);
        vm.expectRevert(DecayVault.TokenAlreadySet.selector);
        vault.setDecayToken(other);
        assertEq(address(vault.decayToken()), address(decay));
    }

    function testConstructorTokenIsAlreadyFinal() external {
        DecayVault linked = _newVault(decay);
        assertEq(address(linked.decayToken()), address(decay));
        vm.expectRevert(DecayVault.TokenAlreadySet.selector);
        linked.setDecayToken(decay);
    }

    function testFlagshipsTradeAndClaimWithNoLinkedToken() external {
        uint256[3] memory epochs;
        for (uint256 i; i < epochs.length; ++i) {
            uint256 epoch = vault.openNextEpoch(i + 1);
            epochs[i] = epoch;
            _deposit(epoch, HOUSE, D, 100 * AMOUNT, false);
            _deposit(epoch, HOUSE, T, 100 * AMOUNT, false);
            assertTrue(lens.epochView(epoch).houseSeeded);
            assertEq(vault.epochs(epoch).bond, 0);
        }
        _deposit(epochs[0], ALICE, D, 100 * AMOUNT, false);
        vm.expectRevert(DecayVault.TokenNotSet.selector);
        vault.registerSlot(SLOT);
        vm.expectRevert(DecayVault.TokenNotSet.selector);
        vault.createMarket(INDEX, 3, false);
        vm.expectRevert(DecayVault.InsufficientSlot.selector);
        vault.unlockSlot(1);
        vm.expectRevert(DecayVault.CannotClaim.selector);
        vault.claimBond(epochs[0]);
        vm.expectRevert(DecayVault.UnknownEpoch.selector);
        vault.claimBond(4);
        assertEq(vault.marketCount(), 3);

        DecayVault.Epoch memory first = vault.epochs(epochs[0]);
        vm.warp(first.t0);
        uint32[] memory indices = new uint32[](2);
        uint64[] memory prices = new uint64[](2);
        indices[0] = INDEX;
        indices[1] = 0;
        prices[0] = 100;
        prices[1] = 200;
        vm.prank(alias_);
        vault.recordStepBatch(indices, first.day0, prices);
        assertEq(vault.dailyPx(INDEX, first.day0), 100);
        assertEq(vault.dailyPx(0, first.day0), 200);
        assertEq(_claim(epochs[0], ALICE, D, false), 50 * AMOUNT);
        vm.warp(first.t0 + 2 hours + 1);
        vault.voidEpoch(epochs[1], 0);
        uint256 before = usd.balanceOf(HOUSE);
        vm.prank(HOUSE);
        assertEq(vault.claimRefund(epochs[1], T), 100 * AMOUNT);
        assertEq(usd.balanceOf(HOUSE) - before, 100 * AMOUNT);
        for (uint256 k = 1; k < 8; ++k) {
            vm.warp(first.t0 + k * 1 days);
            _record(INDEX, first.day0 + k, 100);
        }
        vault.settle(epochs[0]);
        assertEq(_claim(epochs[0], ALICE, D, true), 50 * AMOUNT);
        assertEq(address(vault.decayToken()), address(0));
    }

    function testLinkedTokenEnablesSlotsAndBonds() external {
        vault.setDecayToken(decay);
        _register(ALICE, SLOT);
        assertEq(vault.slotLocked(ALICE), SLOT);
        vm.prank(ALICE);
        vault.unlockSlot(SLOT);
        (, uint256 epoch) = _create(INDEX, 3, false);
        vm.warp(vault.epochs(epoch).t0);
        assertEq(vault.claimBond(epoch), BOND);
        uint256 before = decay.balanceOf(vault.BURN());
        _create(INDEX, 2, true);
        assertEq(decay.balanceOf(vault.BURN()) - before, BOND);
    }
}
