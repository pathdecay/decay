// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IDecayVault} from "./interfaces/IDecayVault.sol";
import {IInbox} from "./interfaces/IInbox.sol";

contract RelayOracle {
    uint256 public constant WINDOW = 10 minutes;
    uint256 public constant ABORT = 2 hours;
    uint256 public constant PRICE_READ_GAS = 30_000;

    IInbox public immutable inbox;
    address public immutable l2Vault;
    mapping(uint32 => mapping(uint256 => uint64)) public recordedPx;

    struct RetryParams {
        uint256 gasLimit;
        uint256 maxFeePerGas;
        address refundTo;
    }

    error ZeroAddress();
    error StampWindowClosed();
    error StampDeadlinePassed();
    error InvalidPrice(uint32 index);
    error EmptyBatch();
    error DuplicateIndex(uint32 index);
    error InsufficientFee();
    error InvalidRefundAddress();

    event Stamped(uint256 indexed msgNum, uint32 indexed index, uint256 indexed day, uint64 px, bool newlyRecorded);
    event BatchStamped(
        uint256 indexed msgNum, uint256 indexed day, uint32[] indices, uint64[] prices, bool[] newlyRecorded
    );
    event IndexVerified(uint256 indexed msgNum, uint32 indexed index);

    constructor(IInbox inbox_, address vault) {
        if (address(inbox_) == address(0) || vault == address(0)) revert ZeroAddress();
        inbox = inbox_;
        l2Vault = vault;
    }

    function stamp(uint32 index, RetryParams calldata rt) external payable returns (uint256 msgNum) {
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
    }

    function _price(uint32 index) private view returns (uint64) {
        bool ok;
        uint256 length;
        uint256 px;
        assembly ("memory-safe") {
            mstore(0, and(index, 0xffffffff))
            ok := staticcall(PRICE_READ_GAS, 0x0807, 0, 0x20, 0, 0x20)
            length := returndatasize()
            px := mload(0)
        }
        if (!ok || length != 32 || px == 0 || px > type(uint64).max) revert InvalidPrice(index);
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(px);
    }

    function _send(RetryParams calldata rt, bytes memory data) private returns (uint256) {
        if (rt.refundTo != msg.sender || msg.sender != tx.origin || msg.sender.code.length != 0) {
            revert InvalidRefundAddress();
        }
        uint256 execution = rt.gasLimit * rt.maxFeePerGas;
        uint256 required = inbox.calculateRetryableSubmissionFee(data.length, block.basefee);
        if (msg.value < execution || msg.value - execution < required) revert InsufficientFee();
        return inbox.createRetryableTicket{value: msg.value}(
            l2Vault, 0, msg.value - execution, rt.refundTo, rt.refundTo, rt.gasLimit, rt.maxFeePerGas, data
        );
    }
}
