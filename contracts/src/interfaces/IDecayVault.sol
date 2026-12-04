// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IDecayVault {
    function recordStep(uint32 index, uint256 day, uint64 px) external;
    function recordStepBatch(uint32[] calldata indices, uint256 day, uint64[] calldata prices) external;
    function markIndexVerified(uint32 index) external;
}
