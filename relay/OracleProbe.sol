// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract OracleProbe {
    function snapshot(uint32[] calldata indices)
        external
        view
        returns (uint256 number, uint256 timestamp, uint256 valid, uint256[] memory prices)
    {
        require(indices.length <= 256);
        prices = new uint256[](indices.length);
        for (uint256 i; i < indices.length; ++i) {
            (bool ok, bytes memory out) = address(0x0807).staticcall{gas: 30_000}(abi.encode(indices[i]));
            if (ok && out.length == 32) {
                uint256 p = abi.decode(out, (uint256));
                if (p > 0 && p <= type(uint64).max) {
                    prices[i] = p;
                    valid |= 1 << i;
                }
            }
        }
        return (block.number, block.timestamp, valid, prices);
    }
}
