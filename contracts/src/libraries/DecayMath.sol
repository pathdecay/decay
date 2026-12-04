// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

library DecayMath {
    int256 internal constant WAD = 1e18;
    uint256 private constant PAYOUT_SCALE = 1e18;
    int256 internal constant FLOOR = 5e16;
    int256 internal constant COMP_CAP = 1e30;

    error InvalidLeverage();
    error MissingPrice();

    function weight(uint64[8] memory p, uint8 leverage) internal pure returns (uint256) {
        if (leverage != 2 && leverage != 3 && leverage != 5) revert InvalidLeverage();
        if (p[0] == 0) revert MissingPrice();

        int256 comp = WAD;
        int256 l = int256(uint256(leverage));
        for (uint256 k = 1; k < p.length; ++k) {
            if (p[k] == 0) revert MissingPrice();
            int256 previous = int256(uint256(p[k - 1]));
            int256 current = int256(uint256(p[k]));
            int256 factor = (previous + l * (current - previous)) * WAD / previous;
            if (factor < FLOOR) factor = FLOOR;
            comp = comp * factor / WAD;
            if (comp > COMP_CAP) comp = COMP_CAP;
        }

        int256 first = int256(uint256(p[0]));
        int256 rLin = l * (int256(uint256(p[7])) - first) * WAD / first;
        int256 w = WAD / 2 + 10 * (rLin - (comp - WAD));
        if (w <= 0) return 0;
        if (w >= WAD) return PAYOUT_SCALE;
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint256(w);
    }

    function payout(uint256 matched, uint256 sideWeight) internal pure returns (uint256) {
        return matched * 2 * sideWeight / PAYOUT_SCALE;
    }
}
