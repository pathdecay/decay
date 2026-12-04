// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {DecayVault} from "../src/DecayVault.sol";
import {DecayLens} from "../src/DecayLens.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";

contract TestToken is IERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    bool private immutable fee;

    constructor(bool fee_) {
        fee = fee_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - amount;
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) private {
        balanceOf[from] -= amount;
        balanceOf[to] += fee && amount != 0 ? amount - 1 : amount;
    }
}

contract PriceSource {
    fallback(bytes calldata data) external returns (bytes memory) {
        uint32 index = abi.decode(data, (uint32));
        require(index != 999999, "unknown index");
        if (index == 999998) return abi.encode(uint64(0));
        return abi.encode(uint64(index) + 100000);
    }
}

library Checks {
    uint256 internal constant WAD = 1e18;

    // Integer reference using the specification's floor and ceiling quotients.
    function allocation(uint256 pri, uint256 d, uint256 v, uint256 h, uint256 m)
        internal
        pure
        returns (uint256 matchAmount, uint256 excess)
    {
        if (v == m) return (d, 0);
        uint256 cap = 3 * m / 10;
        uint256 p = h <= cap ? h : cap;
        uint256 hf = h == 0 ? 1 : h;
        uint256 q = pri * p;
        uint256 rem = d - (q + hf - 1) / hf;
        return (q / hf + rem * (m - p) / (v - p), rem * (v - m) / (v - p));
    }

    // Exact share minus tokens received, expressed as a rational number.
    // Test amounts are bounded so the cross products fit in uint256.
    function residual(uint256 pri, uint256 d, uint256 v, uint256 h, uint256 m, uint256 weight, uint256 received)
        internal
        pure
        returns (uint256 numerator, uint256 denominator)
    {
        if (v == m) return (2 * weight * d - received * WAD, WAD);
        uint256 p = h <= 3 * m / 10 ? h : 3 * m / 10;
        uint256 hf = h == 0 ? 1 : h;
        uint256 reserved = pri * p;
        uint256 rem = d * hf - reserved;
        uint256 full = v - p;
        denominator = WAD * hf * full;
        uint256 exactMatched = reserved * full + rem * (m - p);
        uint256 exactExcess = rem * (v - m);
        numerator = exactExcess * WAD + 2 * weight * exactMatched - received * denominator;
    }
}

abstract contract VaultTestBase is Test {
    uint256 internal constant AMOUNT = 1e6;
    uint256 internal constant WAD = 1e18;
    uint256 internal constant SLOT = 1_000_000e18;
    uint256 internal constant BOND = 5_000_000e18;
    uint256 internal constant OFFSET = 4 days;
    uint32 internal constant INDEX = 10002;
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    address internal constant HOUSE = address(0xCA5A);
    address internal constant L1 = address(0xB451);
    DecayVault.Side internal constant D = DecayVault.Side.DECAY;
    DecayVault.Side internal constant T = DecayVault.Side.TREND;
    DecayVault internal vault;
    DecayLens internal lens;
    TestToken internal usd;
    TestToken internal decay;
    address internal alias_;

    function setUp() public virtual {
        vm.warp(2_000_000_000);
        usd = new TestToken(false);
        decay = new TestToken(false);
        vault = _newVault(decay);
        lens = new DecayLens(vault);
        alias_ = vault.relayAlias();
        _fund(ALICE);
        _fund(BOB);
        _fund(HOUSE);
    }

    function _defaults() internal pure returns (uint32[] memory indices, DecayVault.InitialMarket[] memory markets) {
        uint32[10] memory fixedIndices = [uint32(0), 1, 5, 159, 10001, 10002, 10003, 10017, 10052, 10138];
        indices = new uint32[](fixedIndices.length);
        for (uint256 i; i < indices.length; ++i) {
            indices[i] = fixedIndices[i];
        }
        markets = new DecayVault.InitialMarket[](3);
        markets[0] = DecayVault.InitialMarket(INDEX, 3);
        markets[1] = DecayVault.InitialMarket(159, 3);
        markets[2] = DecayVault.InitialMarket(0, 3);
    }

    function _newVault(TestToken token) internal returns (DecayVault) {
        (uint32[] memory indices, DecayVault.InitialMarket[] memory markets) = _defaults();
        return new DecayVault(usd, token, L1, HOUSE, SLOT, BOND, OFFSET, indices, markets);
    }

    function _fund(address user) internal {
        usd.mint(user, 1e17);
        decay.mint(user, BOND * 1000);
        vm.startPrank(user);
        usd.approve(address(vault), type(uint256).max);
        decay.approve(address(vault), type(uint256).max);
        vm.stopPrank();
    }

    function _deposit(uint256 epoch, address user, DecayVault.Side side, uint256 amount, bool priority) internal {
        vm.prank(user);
        vault.deposit(epoch, side, amount, priority);
    }

    function _register(address user, uint256 amount) internal {
        vm.prank(user);
        vault.registerSlot(amount);
    }

    function _create(uint32 index, uint8 leverage, bool permanent) internal returns (uint256 market, uint256 epoch) {
        vm.prank(ALICE);
        return vault.createMarket(index, leverage, permanent);
    }

    function _record(uint32 index, uint256 day, uint64 price) internal {
        vm.prank(alias_);
        vault.recordStep(index, day, price);
    }

    function _publish(uint256 epoch, uint64[8] memory path) internal {
        DecayVault.Epoch memory e = vault.epochs(epoch);
        uint32 index = vault.markets(e.marketId).index;
        for (uint256 k; k < path.length; ++k) {
            vm.warp(e.t0 + k * 1 days);
            _record(index, e.day0 + k, path[k]);
        }
    }

    function _flat() internal pure returns (uint64[8] memory) {
        return [uint64(100), 100, 100, 100, 100, 100, 100, 100];
    }

    function _extreme() internal pure returns (uint64[8] memory) {
        return [uint64(1), 100, 10000, 1000000, 100000000, 10000000000, 1000000000000, 100000000000000];
    }

    function _claim(uint256 epoch, address user, DecayVault.Side side, bool payout) internal returns (uint256 amount) {
        DecayLens.UserView memory view_ = lens.userView(epoch, user, side);
        uint256 balance = usd.balanceOf(user);
        vm.prank(user);
        amount = payout ? vault.claimPayout(epoch, side) : vault.claimExcess(epoch, side);
        assertEq(amount, payout ? view_.claimablePayout : view_.claimableExcess);
        assertEq(usd.balanceOf(user) - balance, amount);
    }
}
