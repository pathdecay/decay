// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract RetryableMock {
    event TicketCreated(bytes32 indexed ticketId);
    event RedeemScheduled(bytes32 indexed ticketId, bytes32 indexed retryTxHash, uint64 indexed sequenceNum,
                          uint64 donatedGas, address gasDonor, uint256 maxRefund, uint256 submissionFeeRefund);
    event RedeemRequested(bytes32 indexed ticketId, address indexed sender);

    mapping(bytes32 => bool) private available;

    function create(bytes32 id) external {
        available[id] = true;
        emit TicketCreated(id);
    }

    function redeem(bytes32 id) external returns (bytes32) {
        require(available[id]);
        emit RedeemRequested(id, msg.sender);
        return id;
    }

    function schedule(bytes32 id, bytes32 retryHash) external {
        require(available[id]);
        emit RedeemScheduled(id, retryHash, 0, 0, msg.sender, 0, 0);
    }
}
