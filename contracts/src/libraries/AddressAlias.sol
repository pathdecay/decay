// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

library AddressAlias {
    uint160 internal constant OFFSET = uint160(0x1111000000000000000000000000000000001111);

    function applyL1ToL2Alias(address parent) internal pure returns (address) {
        unchecked {
            return address(uint160(parent) + OFFSET);
        }
    }

    function undoL1ToL2Alias(address child) internal pure returns (address) {
        unchecked {
            return address(uint160(child) - OFFSET);
        }
    }
}
