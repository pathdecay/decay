// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "./interfaces/IERC20.sol";
import {IDecayVault} from "./interfaces/IDecayVault.sol";
import {AddressAlias} from "./libraries/AddressAlias.sol";
import {DecayMath} from "./libraries/DecayMath.sol";
import {Matching} from "./libraries/Matching.sol";

contract DecayVault is IDecayVault {
    enum Side {
        DECAY,
        TREND
    }
    enum State {
        ACTIVE,
        SETTLED,
        VOIDED
    }

    struct InitialMarket {
        uint32 index;
        uint8 leverage;
    }

    struct Market {
        uint32 index;
        uint8 leverage;
        bool permanent;
        address opener;
    }

    struct Epoch {
        uint256 marketId;
        uint256 t0;
        uint256 day0;
        State state;
        uint128 vDecay;
        uint128 vTrend;
        uint128 hDecay;
        uint128 hTrend;
        uint256 wDecay;
        bool houseDecay;
        bool houseTrend;
        uint256 bond;
        bool bondClaimed;
    }

    struct Position {
        uint128 pri;
        uint128 reg;
        uint256 claimedExcess;
        bool payoutClaimed;
        bool refunded;
    }

    uint256 public constant ABORT = 2 hours;
    uint256 public constant MIN_DEPOSIT = 1e6;
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;
    uint256 private constant WEEK = 7 days;

    IERC20 public immutable usdc;
    IERC20 public decayToken;
    address public immutable tokenSetter;
    address public immutable relayOracle;
    address public immutable relayAlias;
    address public immutable houseAddress;
    uint256 public immutable slotThreshold;
    uint256 public immutable marketBond;
    uint256 public immutable epochOffset;

    uint256 public marketCount;
    uint256 public epochCount;
    mapping(uint256 => Market) private _markets;
    mapping(uint256 => Epoch) private _epochs;
    mapping(uint256 => mapping(address => mapping(Side => Position))) private _positions;
    mapping(uint256 => mapping(uint256 => uint256)) public epochOf;
    mapping(uint256 => uint256) public latestEpoch;
    mapping(uint32 => mapping(uint256 => uint64)) public dailyPx;
    mapping(uint32 => bool) public verifiedIndex;
    mapping(address => uint256) public slotLocked;
    mapping(address => uint256) public slotUnlockTime;

    bool private transient _entered;

    error InvalidConfiguration();
    error UnauthorizedSetter();
    error TokenAlreadySet();
    error TokenNotSet();
    error UnauthorizedRelay();
    error InvalidBatch();
    error InvalidStamp();
    error StampDeadlinePassed();
    error UnknownMarket();
    error UnknownEpoch();
    error UnverifiedIndex();
    error InvalidLeverage();
    error EpochAlreadyOpened();
    error MarketNotPermanent();
    error DepositClosed();
    error BelowMinimum();
    error VolumeOverflow();
    error SlotThreshold();
    error SlotStillLocked();
    error InsufficientSlot();
    error CannotSettle();
    error CannotVoid();
    error CannotClaim();
    error TokenTransfer();
    error ReentrantCall();

    event StepReceived(uint32 indexed index, uint256 indexed day, uint64 px, address sender);
    event IndexVerified(uint32 indexed index);
    event DecayTokenSet(address token);
    event MarketCreated(uint256 indexed marketId, uint32 indexed index, uint8 leverage, bool permanent, address opener);
    event EpochOpened(uint256 indexed epochId, uint256 indexed marketId, uint256 t0, uint256 bond);
    event SlotRegistered(address indexed user, uint256 amount);
    event SlotUnlocked(address indexed user, uint256 amount);
    event Deposited(uint256 indexed epochId, address indexed user, Side indexed side, uint256 amount, bool priority);
    event PriorityUpgraded(uint256 indexed epochId, address indexed user, Side indexed side, uint256 amount);
    event HouseSeeded(uint256 indexed epochId);
    event EpochSettled(uint256 indexed epochId, uint256 wDecay);
    event EpochVoided(uint256 indexed epochId, uint8 missingStep);
    event ExcessClaimed(uint256 indexed epochId, address indexed user, Side indexed side, uint256 amount);
    event PayoutClaimed(uint256 indexed epochId, address indexed user, Side indexed side, uint256 amount);
    event Refunded(uint256 indexed epochId, address indexed user, Side indexed side, uint256 amount);
    event BondClaimed(uint256 indexed epochId, address indexed opener, uint256 amount);

    constructor(
        IERC20 usdc_,
        IERC20 decayToken_,
        address relay,
        address house,
        uint256 threshold,
        uint256 bond,
        uint256 offset,
        uint32[] memory initialIndices,
        InitialMarket[] memory permanentMarkets
    ) {
        if (
            address(usdc_) == address(0)
                || (address(decayToken_) != address(0) && address(usdc_) == address(decayToken_)) || relay == address(0)
                || house == address(0) || threshold == 0 || bond == 0 || offset >= WEEK || offset % 1 days != 0
        ) revert InvalidConfiguration();
        usdc = usdc_;
        decayToken = decayToken_;
        tokenSetter = msg.sender;
        relayOracle = relay;
        relayAlias = AddressAlias.applyL1ToL2Alias(relay);
        houseAddress = house;
        slotThreshold = threshold;
        marketBond = bond;
        epochOffset = offset;

        for (uint256 i; i < initialIndices.length; ++i) {
            _verify(initialIndices[i]);
        }
        for (uint256 i; i < permanentMarkets.length; ++i) {
            InitialMarket memory market = permanentMarkets[i];
            _createMarket(market.index, market.leverage, true);
        }
    }

    modifier onlyRelayAlias() {
        if (msg.sender != relayAlias) revert UnauthorizedRelay();
        _;
    }

    modifier nonReentrant() {
        if (_entered) revert ReentrantCall();
        _entered = true;
        _;
        _entered = false;
    }

    function markets(uint256 marketId) external view returns (Market memory) {
        return _market(marketId);
    }

    function epochs(uint256 epochId) external view returns (Epoch memory) {
        return _epoch(epochId);
    }

    function positions(uint256 epochId, address user, Side side) external view returns (Position memory) {
        return _positions[epochId][user][side];
    }

    function recordStep(uint32 index, uint256 day, uint64 px) external onlyRelayAlias {
        _record(index, day, px);
    }

    function recordStepBatch(uint32[] calldata indices, uint256 day, uint64[] calldata prices) external onlyRelayAlias {
        if (indices.length == 0 || indices.length != prices.length) revert InvalidBatch();
        for (uint256 i; i < indices.length; ++i) {
            _record(indices[i], day, prices[i]);
        }
    }

    function markIndexVerified(uint32 index) external onlyRelayAlias {
        _verify(index);
    }

    function _record(uint32 index, uint256 day, uint64 px) private {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > day * 1 days + ABORT) revert StampDeadlinePassed();
        if (px == 0 || dailyPx[index][day] != 0) revert InvalidStamp();
        dailyPx[index][day] = px;
        _verify(index);
        emit StepReceived(index, day, px, msg.sender);
    }

    function _verify(uint32 index) private {
        if (verifiedIndex[index]) return;
        verifiedIndex[index] = true;
        emit IndexVerified(index);
    }

    function nextT0(uint256 timestamp) public view returns (uint256) {
        uint256 boundary = timestamp - timestamp % WEEK + epochOffset;
        if (boundary <= timestamp) boundary += WEEK;
        return boundary - timestamp >= 1 hours ? boundary : boundary + WEEK;
    }

    function setDecayToken(IERC20 token_) external {
        if (msg.sender != tokenSetter) revert UnauthorizedSetter();
        if (address(decayToken) != address(0)) revert TokenAlreadySet();
        if (address(token_) == address(0) || address(token_) == address(usdc) || address(token_).code.length == 0) {
            revert InvalidConfiguration();
        }
        decayToken = token_;
        emit DecayTokenSet(address(token_));
    }

    function createMarket(uint32 index, uint8 leverage, bool permanent)
        external
        nonReentrant
        returns (uint256 marketId, uint256 epochId)
    {
        if (address(decayToken) == address(0)) revert TokenNotSet();
        marketId = _createMarket(index, leverage, permanent);
        epochId = _open(marketId, permanent ? 0 : marketBond);
        _receive(decayToken, msg.sender, marketBond);
        if (permanent) _send(decayToken, BURN, marketBond);
    }

    function openNextEpoch(uint256 marketId) external returns (uint256 epochId) {
        if (!_market(marketId).permanent) revert MarketNotPermanent();
        return _open(marketId, 0);
    }

    function _createMarket(uint32 index, uint8 leverage, bool permanent) private returns (uint256 marketId) {
        if (!verifiedIndex[index]) revert UnverifiedIndex();
        if (leverage != 2 && leverage != 3 && leverage != 5) revert InvalidLeverage();
        marketId = ++marketCount;
        _markets[marketId] = Market(index, leverage, permanent, msg.sender);
        emit MarketCreated(marketId, index, leverage, permanent, msg.sender);
    }

    function _open(uint256 marketId, uint256 bond) private returns (uint256 epochId) {
        uint256 t0 = nextT0(block.timestamp);
        if (epochOf[marketId][t0] != 0) revert EpochAlreadyOpened();
        epochId = ++epochCount;
        Epoch storage e = _epochs[epochId];
        e.marketId = marketId;
        e.t0 = t0;
        e.day0 = t0 / 1 days;
        e.bond = bond;
        epochOf[marketId][t0] = epochId;
        latestEpoch[marketId] = epochId;
        emit EpochOpened(epochId, marketId, t0, bond);
    }

    function registerSlot(uint256 amount) external nonReentrant {
        if (address(decayToken) == address(0)) revert TokenNotSet();
        slotLocked[msg.sender] += amount;
        _receive(decayToken, msg.sender, amount);
        emit SlotRegistered(msg.sender, amount);
    }

    function unlockSlot(uint256 amount) external nonReentrant {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < slotUnlockTime[msg.sender]) revert SlotStillLocked();
        if (amount > slotLocked[msg.sender]) revert InsufficientSlot();
        slotLocked[msg.sender] -= amount;
        _send(decayToken, msg.sender, amount);
        emit SlotUnlocked(msg.sender, amount);
    }

    function _lockFor(address user, uint256 t0) private {
        if (slotLocked[user] < slotThreshold) revert SlotThreshold();
        if (slotUnlockTime[user] < t0) slotUnlockTime[user] = t0;
    }

    function deposit(uint256 epochId, Side side, uint256 amount, bool priority) external nonReentrant {
        Epoch storage e = _epoch(epochId);
        _checkLoading(e);
        if (amount < MIN_DEPOSIT) revert BelowMinimum();
        if (amount > type(uint128).max) revert VolumeOverflow();
        // forge-lint: disable-next-line(unsafe-typecast)
        uint128 quantity = uint128(amount);
        if (side == Side.DECAY) e.vDecay += quantity;
        else e.vTrend += quantity;

        Position storage p = _positions[epochId][msg.sender][side];
        if (priority) {
            _lockFor(msg.sender, e.t0);
            p.pri += quantity;
            _increasePriority(e, side, quantity);
        } else {
            p.reg += quantity;
        }

        if (msg.sender == houseAddress && !(e.houseDecay && e.houseTrend)) {
            if (side == Side.DECAY) e.houseDecay = true;
            else e.houseTrend = true;
            if (e.houseDecay && e.houseTrend) emit HouseSeeded(epochId);
        }
        _receive(usdc, msg.sender, amount);
        emit Deposited(epochId, msg.sender, side, amount, priority);
    }

    function upgradeToPriority(uint256 epochId, Side side) external {
        Epoch storage e = _epoch(epochId);
        _checkLoading(e);
        _lockFor(msg.sender, e.t0);
        Position storage p = _positions[epochId][msg.sender][side];
        uint128 quantity = p.reg;
        p.reg = 0;
        p.pri += quantity;
        _increasePriority(e, side, quantity);
        emit PriorityUpgraded(epochId, msg.sender, side, quantity);
    }

    function _increasePriority(Epoch storage e, Side side, uint128 quantity) private {
        if (side == Side.DECAY) e.hDecay += quantity;
        else e.hTrend += quantity;
    }

    function _checkLoading(Epoch storage e) private view {
        // forge-lint: disable-next-line(block-timestamp)
        if (e.state != State.ACTIVE || block.timestamp >= e.t0) revert DepositClosed();
    }

    function claimExcess(uint256 epochId, Side side) external nonReentrant returns (uint256 amount) {
        Epoch storage e = _epoch(epochId);
        Position storage p = _positions[epochId][msg.sender][side];
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < e.t0 || p.refunded) revert CannotClaim();
        (, uint256 excess) = _allocation(e, p, side);
        amount = excess - p.claimedExcess;
        p.claimedExcess = excess;
        _send(usdc, msg.sender, amount);
        emit ExcessClaimed(epochId, msg.sender, side, amount);
    }

    function settle(uint256 epochId) external {
        Epoch storage e = _epoch(epochId);
        if (e.state != State.ACTIVE || _matchedPool(e) == 0) revert CannotSettle();
        Market storage m = _markets[e.marketId];
        uint64[8] memory prices;
        for (uint256 k; k < prices.length; ++k) {
            uint64 px = dailyPx[m.index][e.day0 + k];
            if (px == 0) revert CannotSettle();
            prices[k] = px;
        }
        e.wDecay = DecayMath.weight(prices, m.leverage);
        e.state = State.SETTLED;
        emit EpochSettled(epochId, e.wDecay);
    }

    function voidEpoch(uint256 epochId, uint8 k) external {
        Epoch storage e = _epoch(epochId);
        if (
            // forge-lint: disable-next-line(block-timestamp)
            e.state != State.ACTIVE || k > 7 || block.timestamp <= e.t0 + uint256(k) * 1 days + ABORT
                || dailyPx[_markets[e.marketId].index][e.day0 + k] != 0
        ) revert CannotVoid();
        e.state = State.VOIDED;
        emit EpochVoided(epochId, k);
    }

    function claimPayout(uint256 epochId, Side side) external nonReentrant returns (uint256 amount) {
        Epoch storage e = _epoch(epochId);
        Position storage p = _positions[epochId][msg.sender][side];
        if (e.state != State.SETTLED || p.payoutClaimed) revert CannotClaim();
        (uint256 matched,) = _allocation(e, p, side);
        amount = DecayMath.payout(matched, side == Side.DECAY ? e.wDecay : 1e18 - e.wDecay);
        p.payoutClaimed = true;
        _send(usdc, msg.sender, amount);
        emit PayoutClaimed(epochId, msg.sender, side, amount);
    }

    function claimRefund(uint256 epochId, Side side) external nonReentrant returns (uint256 amount) {
        Epoch storage e = _epoch(epochId);
        Position storage p = _positions[epochId][msg.sender][side];
        if (e.state != State.VOIDED || p.refunded) revert CannotClaim();
        amount = uint256(p.pri) + p.reg - p.claimedExcess;
        p.refunded = true;
        _send(usdc, msg.sender, amount);
        emit Refunded(epochId, msg.sender, side, amount);
    }

    function claimBond(uint256 epochId) external nonReentrant returns (uint256 amount) {
        Epoch storage e = _epoch(epochId);
        Market storage m = _markets[e.marketId];
        if (m.permanent || e.bondClaimed) revert CannotClaim();
        // forge-lint: disable-next-line(block-timestamp)
        if (e.state == State.ACTIVE && (block.timestamp < e.t0 || _matchedPool(e) != 0)) revert CannotClaim();
        amount = e.bond;
        e.bondClaimed = true;
        _send(decayToken, m.opener, amount);
        emit BondClaimed(epochId, m.opener, amount);
    }

    function _allocation(Epoch storage e, Position storage p, Side side)
        private
        view
        returns (uint256 matched, uint256 excess)
    {
        uint128 pool = _matchedPool(e);
        return side == Side.DECAY
            ? Matching.allocation(p.pri, p.reg, e.vDecay, e.hDecay, pool)
            : Matching.allocation(p.pri, p.reg, e.vTrend, e.hTrend, pool);
    }

    function _matchedPool(Epoch storage e) private view returns (uint128) {
        return e.vDecay < e.vTrend ? e.vDecay : e.vTrend;
    }

    function _market(uint256 marketId) private view returns (Market storage market) {
        if (marketId == 0 || marketId > marketCount) revert UnknownMarket();
        return _markets[marketId];
    }

    function _epoch(uint256 epochId) private view returns (Epoch storage epoch) {
        if (epochId == 0 || epochId > epochCount) revert UnknownEpoch();
        return _epochs[epochId];
    }

    function _receive(IERC20 token, address from, uint256 amount) private {
        uint256 source = token.balanceOf(from);
        uint256 target = token.balanceOf(address(this));
        if (!token.transferFrom(from, address(this), amount)) revert TokenTransfer();
        if (token.balanceOf(from) + amount != source || token.balanceOf(address(this)) != target + amount) {
            revert TokenTransfer();
        }
    }

    function _send(IERC20 token, address to, uint256 amount) private {
        if (amount == 0) return;
        uint256 source = token.balanceOf(address(this));
        uint256 target = token.balanceOf(to);
        if (!token.transfer(to, amount)) revert TokenTransfer();
        if (token.balanceOf(address(this)) + amount != source || token.balanceOf(to) != target + amount) {
            revert TokenTransfer();
        }
    }
}
