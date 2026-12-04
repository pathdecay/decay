// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {DecayVault} from "./DecayVault.sol";
import {DecayMath} from "./libraries/DecayMath.sol";
import {Matching} from "./libraries/Matching.sol";

contract DecayLens {
    enum Phase {
        LOADING,
        RUNNING,
        SETTLED,
        VOIDED,
        UNMATCHED
    }

    struct EpochView {
        uint256 marketId;
        uint256 t0;
        uint256 day0;
        uint32 index;
        uint8 leverage;
        Phase phase;
        uint64[8] stamps;
        uint128 vDecay;
        uint128 vTrend;
        uint128 hDecay;
        uint128 hTrend;
        uint128 matchedPool;
        uint256 wDecay;
        bool houseSeeded;
        uint256 nextVoidAt;
    }

    struct UserView {
        uint128 pri;
        uint128 reg;
        uint256 matched;
        uint256 excess;
        uint256 claimableExcess;
        uint256 claimablePayout;
        uint256 claimableRefund;
        uint256 slotLocked;
        uint256 slotUnlockTime;
    }

    DecayVault public immutable vault;

    error ZeroVault();

    constructor(DecayVault vault_) {
        if (address(vault_) == address(0)) revert ZeroVault();
        vault = vault_;
    }

    function epochView(uint256 epochId) external view returns (EpochView memory result) {
        DecayVault.Epoch memory e = vault.epochs(epochId);
        DecayVault.Market memory market = vault.markets(e.marketId);
        result.marketId = e.marketId;
        result.t0 = e.t0;
        result.day0 = e.day0;
        result.index = market.index;
        result.leverage = market.leverage;
        result.vDecay = e.vDecay;
        result.vTrend = e.vTrend;
        result.hDecay = e.hDecay;
        result.hTrend = e.hTrend;
        result.matchedPool = _matchedPool(e);
        result.wDecay = e.wDecay;
        result.houseSeeded = e.houseDecay && e.houseTrend;
        result.phase = _phase(e, result.matchedPool);

        uint256 abort = vault.ABORT();
        for (uint256 k; k < result.stamps.length; ++k) {
            uint64 px = vault.dailyPx(market.index, e.day0 + k);
            result.stamps[k] = px;
            if (px == 0 && result.nextVoidAt == 0 && e.state == DecayVault.State.ACTIVE) {
                result.nextVoidAt = e.t0 + k * 1 days + abort + 1;
            }
        }
    }

    function userView(uint256 epochId, address user, DecayVault.Side side)
        external
        view
        returns (UserView memory result)
    {
        DecayVault.Epoch memory e = vault.epochs(epochId);
        DecayVault.Position memory p = vault.positions(epochId, user, side);
        bool decay = side == DecayVault.Side.DECAY;
        result.pri = p.pri;
        result.reg = p.reg;
        result.slotLocked = vault.slotLocked(user);
        result.slotUnlockTime = vault.slotUnlockTime(user);
        (result.matched, result.excess) = Matching.allocation(
            p.pri, p.reg, decay ? e.vDecay : e.vTrend, decay ? e.hDecay : e.hTrend, _matchedPool(e)
        );
        if (p.refunded) return result;
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= e.t0) result.claimableExcess = result.excess - p.claimedExcess;
        if (e.state == DecayVault.State.SETTLED && !p.payoutClaimed) {
            result.claimablePayout = DecayMath.payout(result.matched, decay ? e.wDecay : 1e18 - e.wDecay);
        }
        if (e.state == DecayVault.State.VOIDED) {
            result.claimableRefund = uint256(p.pri) + p.reg - p.claimedExcess;
        }
    }

    function marketCount() external view returns (uint256) {
        return vault.marketCount();
    }

    function epochCount() external view returns (uint256) {
        return vault.epochCount();
    }

    function latestEpoch(uint256 marketId) external view returns (uint256) {
        return vault.latestEpoch(marketId);
    }

    function _matchedPool(DecayVault.Epoch memory e) private pure returns (uint128) {
        return e.vDecay < e.vTrend ? e.vDecay : e.vTrend;
    }

    function _phase(DecayVault.Epoch memory e, uint128 pool) private view returns (Phase) {
        if (e.state == DecayVault.State.SETTLED) return Phase.SETTLED;
        if (e.state == DecayVault.State.VOIDED) return Phase.VOIDED;
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < e.t0) return Phase.LOADING;
        return pool == 0 ? Phase.UNMATCHED : Phase.RUNNING;
    }
}
