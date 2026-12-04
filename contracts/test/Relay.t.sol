// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {PriceSource} from "./TestSupport.sol";
import {RelayOracle} from "../src/RelayOracle.sol";
import {IDecayVault} from "../src/interfaces/IDecayVault.sol";
import {IInbox} from "../src/interfaces/IInbox.sol";

contract TestInbox is IInbox {
    bytes public lastData;
    uint256 public submission;
    address public excessRefund;
    address public callRefund;
    address public destination;
    uint256 public deposit;
    uint256 public count;

    function calculateRetryableSubmissionFee(uint256 length, uint256 baseFee) external pure returns (uint256) {
        return (length + 100) * baseFee;
    }

    function createRetryableTicket(
        address to,
        uint256 l2CallValue,
        uint256 maxSubmissionCost,
        address excessFeeRefundAddress,
        address callValueRefundAddress,
        uint256 gasLimit,
        uint256 maxFeePerGas,
        bytes calldata data
    ) external payable returns (uint256) {
        require(l2CallValue == 0 && gasLimit * maxFeePerGas + maxSubmissionCost == msg.value);
        lastData = data;
        submission = maxSubmissionCost;
        destination = to;
        excessRefund = excessFeeRefundAddress;
        callRefund = callValueRefundAddress;
        deposit = msg.value;
        return ++count;
    }
}

contract RelayTest is Test {
    address private constant A = address(0xAAA);
    address private constant B = address(0xBBB);
    address private constant DESTINATION = address(0xCCC);
    address private constant ORACLE = address(0x0807);
    uint256 private constant DAY = 25000;
    uint256 private constant T0 = DAY * 1 days;
    uint256 private constant VALUE = 1e15;
    uint32 private constant INDEX = 10002;
    TestInbox private inbox;
    RelayOracle private relay;

    function setUp() external {
        inbox = new TestInbox();
        relay = new RelayOracle(inbox, DESTINATION);
        vm.etch(ORACLE, type(PriceSource).runtimeCode);
        vm.warp(T0);
        vm.fee(2 gwei);
        vm.deal(A, 1 ether);
        vm.deal(B, 1 ether);
    }

    function testWindowAndRetry() external {
        uint256 balance = address(relay).balance;
        vm.recordLogs();
        vm.prank(A, A);
        relay.stamp{value: VALUE}(INDEX, _rt(A));
        assertEq(relay.recordedPx(INDEX, DAY), 110002);
        bytes memory init = inbox.lastData();
        assertEq(init, abi.encodeCall(IDecayVault.recordStep, (INDEX, DAY, 110002)));
        vm.warp(T0 + 10 minutes - 1);
        vm.prank(A, A);
        relay.stamp{value: VALUE}(INDEX + 1, _rt(A));
        assertEq(relay.recordedPx(INDEX + 1, DAY), 110003);
        vm.warp(T0 + 10 minutes);
        vm.prank(A, A);
        vm.expectRevert(RelayOracle.StampWindowClosed.selector);
        relay.stamp{value: VALUE}(INDEX + 2, _rt(A));

        vm.etch(ORACLE, hex"5f5ffd");
        vm.warp(T0 + 15 minutes);
        vm.prank(B, B);
        relay.stamp{value: VALUE}(INDEX, _rt(B));
        assertEq(inbox.lastData(), init);
        assertEq(inbox.excessRefund(), B);
        assertEq(inbox.callRefund(), B);
        assertEq(inbox.destination(), DESTINATION);
        assertEq(inbox.deposit(), VALUE);
        assertEq(inbox.submission(), VALUE - 200000 * 1 gwei);
        assertEq(address(relay).balance, balance);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 3);
        (uint64 first, bool fresh) = abi.decode(logs[0].data, (uint64, bool));
        (uint64 resent, bool repeat) = abi.decode(logs[2].data, (uint64, bool));
        assertTrue(fresh);
        assertFalse(repeat);
        assertEq(first, resent);
        vm.warp(T0 + 2 hours - 1);
        vm.prank(A, A);
        relay.stamp{value: VALUE}(INDEX, _rt(A));
        vm.warp(T0 + 2 hours);
        vm.prank(A, A);
        vm.expectRevert(RelayOracle.StampDeadlinePassed.selector);
        relay.stamp{value: VALUE}(INDEX, _rt(A));
        vm.warp(T0 + 2 hours + 1);
        vm.etch(ORACLE, type(PriceSource).runtimeCode);
        vm.prank(A, A);
        relay.verifyIndex{value: VALUE}(INDEX, _rt(A));
        assertEq(inbox.lastData(), abi.encodeCall(IDecayVault.markIndexVerified, (INDEX)));
    }

    function testBatchAndFunding() external {
        uint32[] memory indices = new uint32[](2);
        indices[0] = INDEX;
        indices[1] = INDEX;
        vm.prank(A, A);
        vm.expectRevert(RelayOracle.EmptyBatch.selector);
        relay.stampBatch{value: VALUE}(new uint32[](0), _rt(A));
        vm.prank(A, A);
        vm.expectRevert(abi.encodeWithSelector(RelayOracle.DuplicateIndex.selector, INDEX));
        relay.stampBatch{value: VALUE}(indices, _rt(A));
        assertEq(relay.recordedPx(INDEX, DAY), 0);
        indices[1] = 999998;
        vm.prank(A, A);
        vm.expectRevert(abi.encodeWithSelector(RelayOracle.InvalidPrice.selector, uint32(999998)));
        relay.stampBatch{value: VALUE}(indices, _rt(A));
        assertEq(relay.recordedPx(INDEX, DAY), 0);
        indices[1] = 159;
        vm.prank(A, A);
        vm.expectRevert(RelayOracle.InsufficientFee.selector);
        relay.stampBatch{value: 200000 * 1 gwei}(indices, _rt(A));
        assertEq(relay.recordedPx(INDEX, DAY), 0);
        vm.prank(A, A);
        relay.stampBatch{value: VALUE}(indices, _rt(A));
        uint64[] memory prices = new uint64[](2);
        prices[0] = 110002;
        prices[1] = 100159;
        assertEq(inbox.lastData(), abi.encodeCall(IDecayVault.recordStepBatch, (indices, DAY, prices)));
        assertEq(address(relay).balance, 0);
    }

    function testInvalidPriceAndGasBound() external {
        _invalid(999998);
        _invalid(999999);
        vm.etch(ORACLE, hex"600160005360016000f3"); // One-byte return.
        _invalid(INDEX);
        vm.etch(ORACLE, hex"600160401b5f5260205ff3"); // A price of 2**64.
        _invalid(INDEX);
        vm.etch(ORACLE, hex"5b600056"); // Exhaust all gas forwarded to the oracle.
        vm.prank(A, A);
        uint256 start = gasleft();
        (bool ok, bytes memory reason) =
            address(relay).call{gas: 60000, value: VALUE}(abi.encodeCall(RelayOracle.stamp, (INDEX, _rt(A))));
        uint256 used = start - gasleft();
        assertFalse(ok);
        assertEq(reason, abi.encodeWithSelector(RelayOracle.InvalidPrice.selector, INDEX));
        assertLt(used, 60000);
        assertEq(relay.PRICE_READ_GAS(), 30000);
        console2.log("oracle read cap", relay.PRICE_READ_GAS());
        console2.log("exhausted oracle rejection gas", used);
    }

    function testRefundEOAOnly() external {
        address[4] memory choices = [B, DESTINATION, address(relay), address(0)];
        for (uint256 i; i < choices.length; ++i) {
            vm.prank(A, A);
            vm.expectRevert(RelayOracle.InvalidRefundAddress.selector);
            relay.stamp{value: VALUE}(INDEX, _rt(choices[i]));
        }
        vm.deal(address(this), VALUE);
        vm.prank(address(this), A);
        vm.expectRevert(RelayOracle.InvalidRefundAddress.selector);
        relay.stamp{value: VALUE}(INDEX, _rt(address(this)));
        vm.prank(address(this), address(this));
        vm.expectRevert(RelayOracle.InvalidRefundAddress.selector);
        relay.stamp{value: VALUE}(INDEX, _rt(address(this)));
        assertEq(inbox.count(), 0);
        assertEq(relay.recordedPx(INDEX, DAY), 0);
    }

    function _invalid(uint32 index) private {
        vm.prank(A, A);
        vm.expectRevert(abi.encodeWithSelector(RelayOracle.InvalidPrice.selector, index));
        relay.stamp{value: VALUE}(index, _rt(A));
    }

    function _rt(address sender) private pure returns (RelayOracle.RetryParams memory) {
        return RelayOracle.RetryParams(200000, 1 gwei, sender);
    }
}
