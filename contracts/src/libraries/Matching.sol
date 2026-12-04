// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

library Matching {
    function allocation(uint128 priority, uint128 regular, uint128 volume, uint128 priorityVolume, uint128 matchedPool)
        internal
        pure
        returns (uint256 matched, uint256 excess)
    {
        uint256 deposit = uint256(priority) + regular;
        if (volume == matchedPool) return (deposit, 0);

        uint256 cap = uint256(matchedPool) * 3 / 10;
        uint256 reserved = priorityVolume < cap ? priorityVolume : cap;
        uint256 floor;
        uint256 ceil;
        if (reserved != 0) {
            uint256 numerator = uint256(priority) * reserved;
            floor = numerator / priorityVolume;
            ceil = floor + (numerator % priorityVolume == 0 ? 0 : 1);
        }

        // All multiplicands fit in 128 bits because a position is bounded by its side's volume.
        uint256 remainder = deposit - ceil;
        uint256 divisor = volume - reserved;
        matched = floor + remainder * (matchedPool - reserved) / divisor;
        excess = remainder * (volume - matchedPool) / divisor;
    }
}
