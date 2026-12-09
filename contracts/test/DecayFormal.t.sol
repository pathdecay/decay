// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {DecayVault} from "../src/DecayVault.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";
import {DecayMath} from "../src/libraries/DecayMath.sol";
import {Matching} from "../src/libraries/Matching.sol";
import {TestToken} from "./TestSupport.sol";

/// @custom:halmos --loop 8 --solver z3 --solver-threads 2
contract DecayFormalTest is Test {
    uint256 private constant WAD = 1e18;
    uint32 private constant INDEX = 10002;
    DecayVault.Side private constant D = DecayVault.Side.DECAY;
    DecayVault.Side private constant T = DecayVault.Side.TREND;
    address private constant ALICE = address(0xA11CE);
    address private constant BOB = address(0xB0B);
    TestToken private usd;
    TestToken private token;
    DecayVault private vault;
    address private alias_;

    function setUp() public {
        vm.warp(2_000_000_000);
        usd = new TestToken(false);
        token = new TestToken(false);
        uint32[] memory indices = new uint32[](1);
        indices[0] = INDEX;
        DecayVault.InitialMarket[] memory markets = new DecayVault.InitialMarket[](1);
        markets[0] = DecayVault.InitialMarket(INDEX, 3);
        vault = new DecayVault(usd, IERC20(address(0)), address(0xB451), ALICE, 1, 1, 4 days, indices, markets);
        alias_ = vault.relayAlias();
    }

    // Five paths cover the floor, cap, both clamps and interior weights. Bound the principal to
    // four bits for SMT division; the Forge boundary test also checks type(uint128).max.
    function check_decayMath_weight_bounds_and_solvency(uint8 scenario, uint8 leverage, uint8 matched) public pure {
        vm.assume(scenario < 5);
        vm.assume(leverage == 2 || leverage == 3 || leverage == 5);
        matched &= 15;
        uint64[8] memory prices = _path(scenario);
        uint256 w;
        if (leverage == 2) w = DecayMath.weight(prices, 2);
        else if (leverage == 3) w = DecayMath.weight(prices, 3);
        else w = DecayMath.weight(prices, 5);
        assert(w <= WAD);
        assert(DecayMath.payout(matched, w) + DecayMath.payout(matched, WAD - w) <= 2 * uint256(matched));
    }

    function check_decayMath_flat_path_even(uint64 p0, uint8 leverage) public pure {
        vm.assume(p0 != 0);
        vm.assume(leverage == 2 || leverage == 3 || leverage == 5);
        uint64[8] memory prices = [p0, p0, p0, p0, p0, p0, p0, p0];
        assert(DecayMath.weight(prices, leverage) == WAD / 2);
    }

    // Enumerate the allocation regimes and valid positions for their pools.
    function check_matching_principal_conservation(uint8 scenario, uint8 priorityChoice, uint8 regularChoice) public pure {
        vm.assume(scenario < 5);
        (uint128 volume, uint128 pool, uint128 priorityVolume) = _pools(scenario);
        uint8 pri = _amount(priorityChoice);
        uint8 reg = _amount(regularChoice);
        vm.assume(pri <= priorityVolume && reg <= volume - priorityVolume);
        (uint256 matched, uint256 excess) = Matching.allocation(pri, reg, volume, priorityVolume, pool);
        uint256 deposit = uint256(pri) + reg;
        assert(matched + excess <= deposit);
        // The rounded priority allocation and the two regular quotients leave at most two base units.
        assert(deposit - matched - excess <= 2);
        if (volume > pool) {
            uint256 cap = uint256(pool) * 3 / 10;
            uint256 reserved = priorityVolume < cap ? priorityVolume : cap;
            uint256 complement = uint256(priorityVolume) - pri;
            if (reserved > 0) {
                uint256 prioritySum = uint256(pri) * reserved / priorityVolume + complement * reserved / priorityVolume;
                assert(prioritySum <= cap);
            }
        }
    }

    function check_matching_fully_matched(uint128 volume, uint128 priorityVolume, uint128 pri, uint128 reg) public pure {
        vm.assume(priorityVolume <= volume && pri <= priorityVolume && reg <= volume - priorityVolume);
        (uint256 matched, uint256 excess) = Matching.allocation(pri, reg, volume, priorityVolume, volume);
        assert(matched == uint256(pri) + reg && excess == 0);
    }

    function _pools(uint8 scenario) private pure returns (uint128, uint128, uint128) {
        if (scenario == 1) return (8, 7, 0);
        if (scenario == 2) return (11, 7, 2);
        if (scenario == 3) return (11, 7, 5);
        if (scenario == 4) return (9, 2, 6);
        return (8, 8, 3);
    }

    // The branch index is concrete in Halmos, so it can resolve each division on the path.
    function _amount(uint8 choice) private pure returns (uint8) {
        for (uint8 i; i < 8; ++i) {
            if (choice == i) return i;
        }
        return 8;
    }

    // The small side varies by up to 255 USDC base units. The large side has excess on both paths.
    function check_vault_settled_and_void_invariants(uint8 extra, uint8 scenario, bool shouldSettle) public {
        vm.assume(scenario < 5);
        uint256 minimum = vault.MIN_DEPOSIT();
        uint256 depositD = 2 * minimum;
        uint256 depositT = minimum + extra;
        uint256 epoch = vault.openNextEpoch(1);
        _deposit(epoch, ALICE, D, depositD);
        _deposit(epoch, BOB, T, depositT);
        DecayVault.Epoch memory e = vault.epochs(epoch);
        if (shouldSettle) {
            uint64[8] memory prices = _path(scenario);
            for (uint256 k; k < prices.length; ++k) {
                vm.warp(e.t0 + k * 1 days);
                vm.prank(alias_);
                vault.recordStep(INDEX, e.day0 + k, prices[k]);
            }
            vault.settle(epoch);
            assert(vault.epochs(epoch).state == DecayVault.State.SETTLED);
        } else {
            vm.warp(e.t0 + vault.ABORT() + 1);
            vault.voidEpoch(epoch, 0);
            assert(vault.epochs(epoch).state == DecayVault.State.VOIDED);
        }
        uint256 excessD = _excess(epoch, ALICE, D);
        uint256 excessT = _excess(epoch, BOB, T);
        if (shouldSettle) {
            uint256 payD = _claim(epoch, ALICE, D, vault.claimPayout.selector);
            uint256 payT = _claim(epoch, BOB, T, vault.claimPayout.selector);
            uint256 claimed = excessD + excessT + payD + payT;
            assert(claimed <= depositD + depositT);
            assert(usd.balanceOf(address(vault)) == depositD + depositT - claimed);
            assert(usd.balanceOf(ALICE) == excessD + payD && usd.balanceOf(BOB) == excessT + payT);
        } else {
            uint256 refundD = _claim(epoch, ALICE, D, vault.claimRefund.selector);
            uint256 refundT = _claim(epoch, BOB, T, vault.claimRefund.selector);
            assert(excessD + refundD == depositD && excessT + refundT == depositT);
            assert(usd.balanceOf(ALICE) == depositD && usd.balanceOf(BOB) == depositT);
            assert(usd.balanceOf(address(vault)) == 0);
        }
    }

    function check_vault_access_and_token_lock(address caller, address replacement, uint32 index, uint256 day, uint64 px)
        public
    {
        vault.setDecayToken(token);
        vm.prank(caller);
        (bool success, bytes memory reason) = address(vault).call(abi.encodeCall(vault.setDecayToken, (IERC20(replacement))));
        bytes4 expected = caller == vault.tokenSetter() ? DecayVault.TokenAlreadySet.selector : DecayVault.UnauthorizedSetter.selector;
        assert(!success && keccak256(reason) == keccak256(abi.encodeWithSelector(expected)));
        assert(address(vault.decayToken()) == address(token));

        if (caller != alias_) {
            vm.prank(caller);
            (success, reason) = address(vault).call(abi.encodeCall(vault.recordStep, (index, day, px)));
            _unauthorizedRelay(success, reason);
            uint32[] memory indices = new uint32[](1);
            uint64[] memory prices = new uint64[](1);
            indices[0] = index;
            prices[0] = px;
            vm.prank(caller);
            (success, reason) = address(vault).call(abi.encodeCall(vault.recordStepBatch, (indices, day, prices)));
            _unauthorizedRelay(success, reason);
        }
    }

    function test_RoundingAndCallers() external {
        (uint256 matched, uint256 excess) = Matching.allocation(0, 1, 3, 0, 2);
        assertEq(matched + excess, 0);
        check_vault_access_and_token_lock(ALICE, address(0), INDEX, 0, 0);
    }

    function test_SettledClaims() external {
        check_vault_settled_and_void_invariants(43, 4, true);
    }

    function test_VoidedClaims() external {
        check_vault_settled_and_void_invariants(172, 2, false);
    }

    function test_MathBoundaryPaths() external pure {
        for (uint8 leverage = 2; leverage <= 5; ++leverage) {
            if (leverage == 4) continue;
            assertEq(DecayMath.weight(_path(1), leverage), WAD);
            assertEq(DecayMath.weight(_path(2), leverage), 0);
            assertEq(DecayMath.weight(_path(3), leverage), WAD);
            uint256 interior = DecayMath.weight(_path(4), leverage);
            assertTrue(interior > 0 && interior < WAD);
            for (uint8 scenario; scenario < 5; ++scenario) {
                uint256 w = DecayMath.weight(_path(scenario), leverage);
                uint256 m = type(uint128).max;
                assertLe(DecayMath.payout(m, w) + DecayMath.payout(m, WAD - w), 2 * m);
            }
        }
    }

    // Both clamps, the factor floor, the compound cap and an interior nonflat price path.
    function _path(uint8 scenario) private pure returns (uint64[8] memory) {
        if (scenario == 1) return [uint64(100), 50, 100, 100, 100, 100, 100, 100];
        if (scenario == 2) return [uint64(100), 1, 100, 100, 100, 100, 100, 100];
        if (scenario == 3) return [uint64(1), 10_000, 10**8, 10**12, 10**16, 10**16, 10**16, 10**16];
        if (scenario == 4) return [uint64(100), 101, 100, 100, 100, 100, 100, 100];
        return [uint64(100), 100, 100, 100, 100, 100, 100, 100];
    }

    function _deposit(uint256 epoch, address user, DecayVault.Side side, uint256 amount) private {
        usd.mint(user, amount);
        vm.startPrank(user);
        usd.approve(address(vault), amount);
        vault.deposit(epoch, side, amount, false);
        vm.stopPrank();
    }

    function _excess(uint256 epoch, address user, DecayVault.Side side) private returns (uint256 amount) {
        vm.startPrank(user);
        amount = vault.claimExcess(epoch, side);
        assert(vault.claimExcess(epoch, side) == 0);
        vm.stopPrank();
    }

    function _claim(uint256 epoch, address user, DecayVault.Side side, bytes4 selector) private returns (uint256) {
        vm.prank(user);
        (bool success, bytes memory amount) = address(vault).call(abi.encodeWithSelector(selector, epoch, side));
        assert(success);
        vm.prank(user);
        (bool duplicate, bytes memory reason) = address(vault).call(abi.encodeWithSelector(selector, epoch, side));
        assert(!duplicate && keccak256(reason) == keccak256(abi.encodeWithSelector(DecayVault.CannotClaim.selector)));
        return abi.decode(amount, (uint256));
    }

    function _unauthorizedRelay(bool success, bytes memory reason) private pure {
        assert(!success && keccak256(reason) == keccak256(abi.encodeWithSelector(DecayVault.UnauthorizedRelay.selector)));
    }
}
