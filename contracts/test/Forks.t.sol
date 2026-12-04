// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {VaultTestBase, PriceSource, TestToken} from "./TestSupport.sol";
import {DecayVault} from "../src/DecayVault.sol";
import {DecayLens} from "../src/DecayLens.sol";
import {RelayOracle} from "../src/RelayOracle.sol";
import {IInbox} from "../src/interfaces/IInbox.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";
import {IDecayVault} from "../src/interfaces/IDecayVault.sol";
import {AddressAlias} from "../src/libraries/AddressAlias.sol";

interface IForkUsdc is IERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
    function decimals() external view returns (uint8);
}

contract ForksTest is VaultTestBase {
    address private constant INBOX = 0xce59f8B65ad41C9DAE4c07A0571a39824bD92cff;
    address private constant BRIDGE = 0x503D572157113fAaaD4DbeD2647Bb10b949216B6;
    address private constant POOL = 0x0BDd22E5683caC279139F1d67c494421cc59Aa45;
    IForkUsdc private constant USDC = IForkUsdc(0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65);
    address private constant ORACLE = address(0x0807);
    address private constant DEPLOYER = address(0xDECAB1);
    uint256 private constant L2_GAS_PRICE = 1250000000;
    uint256 private constant L2_GAS_LIMIT = 600000;
    uint32 private constant OTHER = 222;
    uint32 private constant VERIFIED = 42;
    bytes32 private constant INBOX_EVENT = keccak256("InboxMessageDelivered(uint256,bytes)");
    bytes32 private constant BRIDGE_EVENT =
        keccak256("MessageDelivered(uint256,bytes32,address,uint8,address,bytes32,uint256,uint64)");

    uint256 private hyper;
    uint256 private elysium;
    RelayOracle private relay;

    function setUp() public override {
        hyper = vm.createSelectFork(vm.envString("DECAY_FORK_HYPEREVM_RPC"), vm.envUint("DECAY_FORK_HYPEREVM_BLOCK"));
        assertEq(block.chainid, 999);
        assertGt(INBOX.code.length, 0);
        vm.setNonce(DEPLOYER, 1);
        address predictedRelay = vm.computeCreateAddress(DEPLOYER, vm.getNonce(DEPLOYER));
        elysium = vm.createSelectFork(vm.envString("DECAY_FORK_ELYSIUM_RPC"), vm.envUint("DECAY_FORK_ELYSIUM_BLOCK"));
        assertEq(block.chainid, 99901);
        assertEq(USDC.decimals(), 6);
        address predictedVault = vm.computeCreateAddress(DEPLOYER, vm.getNonce(DEPLOYER));
        decay = new TestToken(false);
        (uint32[] memory indices, DecayVault.InitialMarket[] memory markets) = _defaults();
        vm.prank(DEPLOYER);
        vault = new DecayVault(USDC, decay, predictedRelay, HOUSE, SLOT, BOND, OFFSET, indices, markets);
        assertEq(address(vault), predictedVault);
        alias_ = vault.relayAlias();
        lens = new DecayLens(vault);
        vm.selectFork(hyper);
        vm.prank(DEPLOYER);
        relay = new RelayOracle(IInbox(INBOX), predictedVault);
        assertEq(address(relay), predictedRelay);
        vm.deal(ALICE, 1 ether);
        vm.deal(BOB, 1 ether);
        vm.etch(ORACLE, type(PriceSource).runtimeCode);
        vm.selectFork(elysium);
    }

    function testCrossForkSettlementVoidAndGas() external {
        _fundFork(ALICE);
        _fundFork(BOB);
        _fundFork(HOUSE);
        uint256 gasStart = gasleft();
        uint256 settled = vault.openNextEpoch(1);
        console2.log("gas openNextEpoch", gasStart - gasleft());
        vm.prank(ALICE);
        gasStart = gasleft();
        (, uint256 voided) = vault.createMarket(159, 3, false);
        console2.log("gas createMarket", gasStart - gasleft());

        _depositGas(settled, HOUSE, D, 2 * AMOUNT);
        _depositGas(settled, HOUSE, T, 2 * AMOUNT);
        _depositGas(settled, ALICE, D, 7 * AMOUNT);
        _depositGas(settled, BOB, T, 3 * AMOUNT);
        _depositGas(voided, ALICE, D, 4 * AMOUNT);
        _depositGas(voided, BOB, T, 2 * AMOUNT);
        vm.prank(ALICE);
        gasStart = gasleft();
        vault.registerSlot(SLOT);
        console2.log("gas registerSlot", gasStart - gasleft());
        vm.prank(ALICE);
        gasStart = gasleft();
        vault.upgradeToPriority(settled, D);
        console2.log("gas upgradeToPriority", gasStart - gasleft());

        DecayVault.Epoch memory e = vault.epochs(settled);
        assertTrue(lens.epochView(settled).houseSeeded);
        _firstDay(e.t0, e.day0);
        _claimGas(settled, ALICE, D, false);
        vm.prank(ALICE);
        gasStart = gasleft();
        vault.unlockSlot(SLOT);
        console2.log("gas unlockSlot", gasStart - gasleft());

        // The second market received S0 in the nine-index batch, but receives no S1.
        for (uint256 k = 1; k < 8; ++k) {
            uint256 timestamp = e.t0 + k * 1 days;
            vm.selectFork(hyper);
            vm.warp(timestamp);
            bytes memory single = _single(ALICE, INDEX, e.day0 + k, 110002);
            vm.selectFork(elysium);
            vm.warp(timestamp);
            _deliver(single);
            assertEq(vault.dailyPx(INDEX, e.day0 + k), 110002);
            if (k == 1) {
                _claimGas(voided, ALICE, D, false);
                vm.warp(timestamp + 2 hours + 1);
                gasStart = gasleft();
                vault.voidEpoch(voided, 1);
                console2.log("gas voidEpoch", gasStart - gasleft());
                _refund(voided, ALICE, D);
                _refund(voided, BOB, T);
                gasStart = gasleft();
                assertEq(vault.claimBond(voided), BOND);
                console2.log("gas claimBond", gasStart - gasleft());
                assertEq(USDC.balanceOf(ALICE), 15_933_333);
                assertEq(USDC.balanceOf(BOB), 17 * AMOUNT);
            }
        }
        gasStart = gasleft();
        vault.settle(settled);
        console2.log("gas settle", gasStart - gasleft());
        assertEq(vault.epochs(settled).wDecay, WAD / 2);
        _claimGas(settled, ALICE, D, true);
        _claimGas(settled, BOB, T, true);
        _claimGas(settled, HOUSE, D, false);
        _claimGas(settled, BOB, T, false);
        _claimGas(settled, HOUSE, D, true);
        _claimGas(settled, HOUSE, T, true);
        assertEq(USDC.balanceOf(address(vault)), 2);
        console2.log("settlement vault dust micro-USDC", USDC.balanceOf(address(vault)));
    }

    function testRecordBatchGasOneThroughTen() external {
        uint256 day = vm.getBlockTimestamp() / 1 days + 1;
        for (uint256 n = 1; n <= 10; ++n) {
            uint32[] memory indices = new uint32[](n);
            uint64[] memory prices = new uint64[](n);
            for (uint256 k; k < n; ++k) {
                // forge-lint: disable-next-line(unsafe-typecast)
                indices[k] = uint32(20000 + n * 10 + k);
                prices[k] = 100000;
            }
            vm.warp((day + n) * 1 days);
            vm.prank(alias_);
            uint256 start = gasleft();
            vault.recordStepBatch(indices, day + n, prices);
            console2.log("gas recordStepBatch size and execution", n, start - gasleft());
        }
    }

    function _firstDay(uint256 timestamp, uint256 day) private {
        vm.selectFork(hyper);
        vm.warp(timestamp);
        bytes memory first = _single(ALICE, INDEX, day, 110002);
        uint32[] memory rest = _rest();
        bytes memory batch = _batch(ALICE, rest, day);
        uint32[] memory overlap = new uint32[](2);
        overlap[0] = 1;
        overlap[1] = OTHER;
        bytes memory mixed = _batch(ALICE, overlap, day);
        bytes memory verify = abi.encodeCall(IDecayVault.markIndexVerified, (VERIFIED));
        verify = _ticket(ALICE, verify, abi.encodeCall(RelayOracle.verifyIndex, (VERIFIED, _params(ALICE))));

        vm.selectFork(elysium);
        vm.warp(timestamp);
        vm.prank(alias_);
        (bool success,) = address(vault).call{gas: 4000}(first);
        assertFalse(success);
        assertEq(vault.dailyPx(INDEX, day), 0);
        _deliver(batch);
        vm.prank(alias_);
        (bool accepted, bytes memory reason) = address(vault).call(mixed);
        assertFalse(accepted);
        assertEq(reason, abi.encodeWithSelector(DecayVault.InvalidStamp.selector));
        assertEq(vault.dailyPx(OTHER, day), 0);
        assertFalse(vault.verifiedIndex(VERIFIED));
        _deliver(verify);
        assertTrue(vault.verifiedIndex(VERIFIED));

        vm.selectFork(hyper);
        vm.warp(timestamp + 15 minutes);
        vm.etch(ORACLE, hex"62ab12345f5260205ff3"); // A different nonzero price for any index.
        bytes memory retry = _single(BOB, INDEX, day, 110002);
        bytes memory remainder = _single(BOB, OTHER, day, 100222);
        assertEq(retry, first);
        vm.selectFork(elysium);
        vm.warp(timestamp + 15 minutes);
        _deliver(retry);
        _deliver(remainder);
        assertEq(vault.dailyPx(INDEX, day), 110002);
        assertEq(vault.dailyPx(OTHER, day), 100222);
        for (uint256 i; i < rest.length; ++i) {
            assertEq(vault.dailyPx(rest[i], day), uint64(rest[i]) + 100000);
        }
        vm.selectFork(hyper);
        vm.etch(ORACLE, type(PriceSource).runtimeCode);
        vm.selectFork(elysium);
        console2.log("first L2 failure then cached retry at seconds", uint256(900));
        console2.log("duplicate batch reverted then remaining index", OTHER);
    }

    function _fundFork(address user) private {
        uint256 before = USDC.balanceOf(user);
        uint256 poolBefore = USDC.balanceOf(POOL);
        vm.prank(POOL);
        assertTrue(USDC.transfer(user, 20 * AMOUNT));
        assertEq(USDC.balanceOf(user) - before, 20 * AMOUNT);
        assertEq(poolBefore - USDC.balanceOf(POOL), 20 * AMOUNT);
        decay.mint(user, BOND + SLOT);
        vm.startPrank(user);
        assertTrue(USDC.approve(address(vault), type(uint256).max));
        assertTrue(decay.approve(address(vault), type(uint256).max));
        vm.stopPrank();
    }

    function _depositGas(uint256 epoch, address user, DecayVault.Side side, uint256 amount) private {
        vm.prank(user);
        uint256 start = gasleft();
        vault.deposit(epoch, side, amount, false);
        console2.log("gas deposit", start - gasleft());
    }

    function _claimGas(uint256 epoch, address user, DecayVault.Side side, bool payout) private {
        DecayLens.UserView memory info = lens.userView(epoch, user, side);
        uint256 prior = USDC.balanceOf(user);
        vm.prank(user);
        uint256 start = gasleft();
        uint256 value = payout ? vault.claimPayout(epoch, side) : vault.claimExcess(epoch, side);
        console2.log(payout ? "gas claimPayout" : "gas claimExcess", start - gasleft());
        assertEq(value, payout ? info.claimablePayout : info.claimableExcess);
        assertEq(USDC.balanceOf(user) - prior, value);
    }

    function _refund(uint256 epoch, address user, DecayVault.Side side) private {
        uint256 quote = lens.userView(epoch, user, side).claimableRefund;
        uint256 prior = USDC.balanceOf(user);
        vm.prank(user);
        uint256 start = gasleft();
        uint256 amount = vault.claimRefund(epoch, side);
        console2.log("gas claimRefund", start - gasleft());
        assertEq(amount, quote);
        assertEq(USDC.balanceOf(user) - prior, amount);
    }

    function _rest() private pure returns (uint32[] memory result) {
        uint32[9] memory fixedIndices = [uint32(0), 1, 5, 159, 10001, 10003, 10017, 10052, 10138];
        result = new uint32[](9);
        for (uint256 i; i < fixedIndices.length; ++i) {
            result[i] = fixedIndices[i];
        }
    }

    function _params(address user) private pure returns (RelayOracle.RetryParams memory) {
        return RelayOracle.RetryParams(L2_GAS_LIMIT, L2_GAS_PRICE, user);
    }

    function _single(address user, uint32 index, uint256 day, uint64 price) private returns (bytes memory) {
        bytes memory inner = abi.encodeCall(IDecayVault.recordStep, (index, day, price));
        return _ticket(user, inner, abi.encodeCall(RelayOracle.stamp, (index, _params(user))));
    }

    function _batch(address user, uint32[] memory indices, uint256 day) private returns (bytes memory) {
        uint64[] memory prices = new uint64[](indices.length);
        for (uint256 i; i < indices.length; ++i) {
            prices[i] = uint64(indices[i]) + 100000;
        }
        bytes memory inner = abi.encodeCall(IDecayVault.recordStepBatch, (indices, day, prices));
        return _ticket(user, inner, abi.encodeCall(RelayOracle.stampBatch, (indices, _params(user))));
    }

    function _ticket(address user, bytes memory expected, bytes memory data) private returns (bytes memory inner) {
        uint256 submission = IInbox(INBOX).calculateRetryableSubmissionFee(expected.length, block.basefee) + 1e12;
        uint256 value = L2_GAS_LIMIT * L2_GAS_PRICE + submission;
        uint256 relayBalance = address(relay).balance;
        vm.recordLogs();
        vm.prank(user, user);
        (bool ok, bytes memory output) = address(relay).call{value: value}(data);
        assertTrue(ok, vm.toString(output));
        assertEq(address(relay).balance, relayBalance);
        uint256 message = abi.decode(output, (uint256));
        (bytes memory packed, bytes32 packedHash) = _messages(vm.getRecordedLogs(), message);
        assertEq(keccak256(packed), packedHash);
        assertEq(
            packed,
            abi.encodePacked(
                uint256(uint160(address(vault))),
                uint256(0),
                value,
                value - L2_GAS_LIMIT * L2_GAS_PRICE,
                uint256(uint160(user)),
                uint256(uint160(user)),
                L2_GAS_LIMIT,
                L2_GAS_PRICE,
                expected.length,
                expected
            )
        );
        inner = new bytes(packed.length - 9 * 32);
        for (uint256 i; i < inner.length; ++i) {
            inner[i] = packed[9 * 32 + i];
        }
        console2.log("retryable message/submission", message, submission);
        console2.logBytes32(packedHash);
    }

    function _messages(Vm.Log[] memory logs, uint256 number) private view returns (bytes memory packed, bytes32 hash) {
        bool inboxFound;
        bool bridgeFound;
        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory entry = logs[i];
            if (entry.emitter == INBOX && entry.topics[0] == INBOX_EVENT) {
                assertEq(uint256(entry.topics[1]), number);
                packed = abi.decode(entry.data, (bytes));
                inboxFound = true;
            }
            if (entry.emitter == BRIDGE && entry.topics[0] == BRIDGE_EVENT) {
                assertEq(uint256(entry.topics[1]), number);
                (address inbox, uint8 kind, address sender, bytes32 dataHash,,) =
                    abi.decode(entry.data, (address, uint8, address, bytes32, uint256, uint64));
                assertEq(inbox, INBOX);
                assertEq(kind, 9);
                assertEq(sender, AddressAlias.applyL1ToL2Alias(address(relay)));
                hash = dataHash;
                bridgeFound = true;
            }
        }
        assertTrue(inboxFound && bridgeFound);
    }

    function _deliver(bytes memory payload) private {
        vm.prank(alias_);
        (bool success, bytes memory reason) = address(vault).call(payload);
        assertTrue(success, vm.toString(reason));
    }
}
