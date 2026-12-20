// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint64, externalEbool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

import {IPriceOracle} from "./interfaces/IPriceOracle.sol";

/// @title Blind Desk
/// @notice A prop-trading challenge where the firm can verify you passed or failed,
///         but can never see your trades, your position or your balance.
///
/// How it works
/// - The firm publishes challenge tiers. Tier rules are public and can never be edited.
/// - A trader opens a challenge. Their balance (cash) starts at the tier's start balance, encrypted.
/// - The trader sets an encrypted position: direction (long/short) and size in USD.
///   Every update realises the previous position's profit or loss at the oracle price, so the chain
///   only ever sees "this trader updated their position". A size of 0 is a valid, invisible no-op,
///   which lets traders hide when they actually trade.
/// - Anyone can ask for a rule check. The contract computes equity and the rules on encrypted data and
///   reveals a single encrypted outcome: 0 = still active, 1 = passed, 2 = breached.
/// - The outcome is decrypted by the Zama network and verified on-chain before the status changes.
///
/// What stays private: direction, size, balance, equity, profit and loss.
/// What is public: tier rules, the oracle price, when a position was updated, and each check's outcome.
///
/// Units: USD amounts use 6 decimals. Prices use 8 decimals.
contract BlindDesk is ZamaMultiChainConfig {
    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    enum Status {
        None,
        Active,
        Passed,
        Failed
    }

    struct Tier {
        uint64 startBalance; // USD, 6 decimals
        uint64 profitTarget; // USD gain needed to pass, 6 decimals
        uint64 maxLoss; // USD loss that breaches the challenge, 6 decimals
        uint64 maxPositionSize; // USD notional cap, 6 decimals (larger requests are clamped, privately)
        bool active;
    }

    struct Account {
        Status status;
        uint32 tierId;
        uint64 startedAt;
        uint64 entryPrice; // public: equals the oracle price at the last position update
        uint64 positionUpdates; // public count of position updates (real or dummy)
        uint64 lastCheckAt;
        bool checkPending;
        euint64 cash; // realised balance
        ebool isLong;
        euint64 size; // USD notional
        euint64 lastEquity; // last mark-to-market equity, readable only by the trader
        euint8 pendingOutcome; // 0 active, 1 passed, 2 breached
    }

    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------

    uint64 public constant PPM = 1_000_000;
    /// @dev Caps the price move used in one PnL calculation at 1000% to keep encrypted maths in range.
    uint64 public constant MAX_MOVE_PPM = 10_000_000;
    /// @dev size * MAX_MOVE_PPM must fit in 64 bits: 1e12 * 1e7 = 1e19 < 1.8e19.
    uint64 public constant MAX_POSITION_CAP = 1_000_000_000_000; // 1,000,000 USD

    uint8 public constant OUTCOME_ACTIVE = 0;
    uint8 public constant OUTCOME_PASSED = 1;
    uint8 public constant OUTCOME_BREACHED = 2;

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    address public immutable firm;
    IPriceOracle public immutable oracle;
    /// @notice Oldest price (in seconds) the contract accepts.
    uint64 public immutable maxPriceAge;
    /// @notice How often someone other than the trader may request a check for that trader.
    uint64 public immutable checkCooldown;

    Tier[] private _tiers;
    mapping(address trader => Account) private _accounts;

    // ---------------------------------------------------------------------
    // Events and errors
    // ---------------------------------------------------------------------

    event TierCreated(uint32 indexed tierId, uint64 startBalance, uint64 profitTarget, uint64 maxLoss, uint64 maxPositionSize);
    event TierClosed(uint32 indexed tierId);
    event ChallengeOpened(address indexed trader, uint32 indexed tierId, uint64 price);
    event PositionUpdated(address indexed trader, uint64 price, uint64 positionUpdates);
    event EquityMarked(address indexed trader, uint64 price);
    event CheckRequested(address indexed trader, address indexed requester, bytes32 outcomeHandle, uint64 price);
    event CheckSettled(address indexed trader, uint8 outcome, Status status);

    error NotFirm();
    error InvalidTier();
    error TierInactive();
    error InvalidTierRules();
    error ChallengeAlreadyActive();
    error ChallengeNotActive();
    error NotTrader();
    error StalePrice();
    error InvalidPrice();
    error CheckAlreadyPending();
    error NoPendingCheck();
    error CheckCooldown();
    error InvalidOutcome();

    modifier onlyFirm() {
        if (msg.sender != firm) revert NotFirm();
        _;
    }

    constructor(IPriceOracle oracle_, uint64 maxPriceAge_, uint64 checkCooldown_) {
        firm = msg.sender;
        oracle = oracle_;
        maxPriceAge = maxPriceAge_;
        checkCooldown = checkCooldown_;
    }

    // ---------------------------------------------------------------------
    // Firm: tiers (public, immutable once created)
    // ---------------------------------------------------------------------

    function createTier(
        uint64 startBalance,
        uint64 profitTarget,
        uint64 maxLoss,
        uint64 maxPositionSize
    ) external onlyFirm returns (uint32 tierId) {
        if (
            startBalance == 0 ||
            profitTarget == 0 ||
            maxLoss == 0 ||
            maxLoss >= startBalance ||
            maxPositionSize == 0 ||
            maxPositionSize > MAX_POSITION_CAP
        ) revert InvalidTierRules();

        tierId = uint32(_tiers.length);
        _tiers.push(Tier(startBalance, profitTarget, maxLoss, maxPositionSize, true));
        emit TierCreated(tierId, startBalance, profitTarget, maxLoss, maxPositionSize);
    }

    /// @notice Stops new challenges on a tier. Running challenges keep their rules.
    function closeTier(uint32 tierId) external onlyFirm {
        if (tierId >= _tiers.length) revert InvalidTier();
        _tiers[tierId].active = false;
        emit TierClosed(tierId);
    }

    // ---------------------------------------------------------------------
    // Trader
    // ---------------------------------------------------------------------

    function openChallenge(uint32 tierId) external {
        if (tierId >= _tiers.length) revert InvalidTier();
        Tier storage tier = _tiers[tierId];
        if (!tier.active) revert TierInactive();

        Account storage acct = _accounts[msg.sender];
        if (acct.status == Status.Active) revert ChallengeAlreadyActive();

        uint64 price = _freshPrice();

        acct.status = Status.Active;
        acct.tierId = tierId;
        acct.startedAt = uint64(block.timestamp);
        acct.entryPrice = price;
        acct.positionUpdates = 0;
        acct.lastCheckAt = 0;
        acct.checkPending = false;

        acct.cash = FHE.asEuint64(tier.startBalance);
        acct.isLong = FHE.asEbool(true);
        acct.size = FHE.asEuint64(0);
        acct.lastEquity = acct.cash;

        _grantTrader(acct, msg.sender);
        emit ChallengeOpened(msg.sender, tierId, price);
    }

    /// @notice Replace your position. The old position's PnL is realised at the oracle price first.
    /// @param isLongInput encrypted direction (true = long)
    /// @param sizeInput encrypted USD notional (6 decimals). 0 closes the position / acts as a dummy update.
    function setPosition(externalEbool isLongInput, externalEuint64 sizeInput, bytes calldata inputProof) external {
        Account storage acct = _accounts[msg.sender];
        if (acct.status != Status.Active) revert ChallengeNotActive();

        uint64 price = _freshPrice();
        Tier storage tier = _tiers[acct.tierId];

        // 1. Realise the current position.
        acct.cash = _equityAt(acct, price);

        // 2. Open the new one. Oversized requests are clamped to the tier cap, without revealing anything.
        ebool newIsLong = FHE.fromExternal(isLongInput, inputProof);
        euint64 newSize = FHE.min(FHE.fromExternal(sizeInput, inputProof), tier.maxPositionSize);

        acct.isLong = newIsLong;
        acct.size = newSize;
        acct.entryPrice = price;
        acct.lastEquity = acct.cash;
        acct.positionUpdates += 1;

        _grantTrader(acct, msg.sender);
        emit PositionUpdated(msg.sender, price, acct.positionUpdates);
    }

    /// @notice Recompute your equity at the current price so you can decrypt it in the app.
    function markEquity() external {
        Account storage acct = _accounts[msg.sender];
        if (acct.status != Status.Active) revert ChallengeNotActive();

        uint64 price = _freshPrice();
        acct.lastEquity = _equityAt(acct, price);
        FHE.allowThis(acct.lastEquity);
        FHE.allow(acct.lastEquity, msg.sender);
        emit EquityMarked(msg.sender, price);
    }

    // ---------------------------------------------------------------------
    // Rule checks (anyone can request; outcome is decrypted by the Zama network)
    // ---------------------------------------------------------------------

    /// @notice Evaluate the trader's rules at the current price.
    ///         Only one encrypted value becomes public: 0 active, 1 passed, 2 breached.
    function requestCheck(address trader) external returns (bytes32 outcomeHandle) {
        Account storage acct = _accounts[trader];
        if (acct.status != Status.Active) revert ChallengeNotActive();
        if (acct.checkPending) revert CheckAlreadyPending();
        if (msg.sender != trader && acct.lastCheckAt != 0 && block.timestamp < acct.lastCheckAt + checkCooldown) {
            revert CheckCooldown();
        }

        uint64 price = _freshPrice();
        Tier storage tier = _tiers[acct.tierId];

        euint64 equity = _equityAt(acct, price);
        ebool breached = FHE.lt(equity, tier.startBalance - tier.maxLoss);
        ebool passed = FHE.ge(equity, tier.startBalance + tier.profitTarget);

        euint8 outcome = FHE.select(
            breached,
            FHE.asEuint8(OUTCOME_BREACHED),
            FHE.select(passed, FHE.asEuint8(OUTCOME_PASSED), FHE.asEuint8(OUTCOME_ACTIVE))
        );

        FHE.allowThis(outcome);
        FHE.makePubliclyDecryptable(outcome);

        acct.pendingOutcome = outcome;
        acct.checkPending = true;
        acct.lastCheckAt = uint64(block.timestamp);

        outcomeHandle = FHE.toBytes32(outcome);
        emit CheckRequested(trader, msg.sender, outcomeHandle, price);
    }

    /// @notice Apply a check's outcome using the Zama network's decryption proof. Anyone can call it.
    function settleCheck(address trader, bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof) external {
        Account storage acct = _accounts[trader];
        if (!acct.checkPending) revert NoPendingCheck();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(acct.pendingOutcome);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        uint8 outcome = abi.decode(abiEncodedCleartexts, (uint8));
        if (outcome > OUTCOME_BREACHED) revert InvalidOutcome();

        acct.checkPending = false;
        if (outcome == OUTCOME_PASSED) {
            acct.status = Status.Passed;
        } else if (outcome == OUTCOME_BREACHED) {
            acct.status = Status.Failed;
        }
        emit CheckSettled(trader, outcome, acct.status);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function tierCount() external view returns (uint256) {
        return _tiers.length;
    }

    function getTier(uint32 tierId) external view returns (Tier memory) {
        if (tierId >= _tiers.length) revert InvalidTier();
        return _tiers[tierId];
    }

    /// @notice Public fields of an account. Encrypted fields are returned as handles; only the trader can decrypt them.
    function getAccount(
        address trader
    )
        external
        view
        returns (
            Status status,
            uint32 tierId,
            uint64 startedAt,
            uint64 entryPrice,
            uint64 positionUpdates,
            uint64 lastCheckAt,
            bool checkPending
        )
    {
        Account storage acct = _accounts[trader];
        return (
            acct.status,
            acct.tierId,
            acct.startedAt,
            acct.entryPrice,
            acct.positionUpdates,
            acct.lastCheckAt,
            acct.checkPending
        );
    }

    function getEncryptedState(
        address trader
    ) external view returns (euint64 cash, ebool isLong, euint64 size, euint64 lastEquity, euint8 pendingOutcome) {
        Account storage acct = _accounts[trader];
        return (acct.cash, acct.isLong, acct.size, acct.lastEquity, acct.pendingOutcome);
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    function _freshPrice() internal view returns (uint64 price) {
        uint64 publishTime;
        (price, publishTime) = oracle.latestPrice();
        if (price == 0) revert InvalidPrice();
        if (publishTime + maxPriceAge < block.timestamp) revert StalePrice();
    }

    /// @dev equity = cash +/- size * |price - entry| / entry, computed on encrypted values.
    ///      The price move is public, so it is computed in clear; direction and size stay encrypted.
    function _equityAt(Account storage acct, uint64 price) internal returns (euint64) {
        uint64 entry = acct.entryPrice;
        if (price == entry) return acct.cash;

        bool priceUp = price > entry;
        uint256 delta = priceUp ? uint256(price - entry) : uint256(entry - price);
        uint256 movePpm = (delta * PPM) / entry;
        if (movePpm > MAX_MOVE_PPM) movePpm = MAX_MOVE_PPM;
        if (movePpm == 0) return acct.cash;

        euint64 pnl = FHE.div(FHE.mul(acct.size, uint64(movePpm)), PPM);

        // A long gains when the price rises; a short gains when it falls.
        ebool gains = priceUp ? acct.isLong : FHE.not(acct.isLong);

        euint64 ifGain = FHE.add(acct.cash, pnl);
        euint64 ifLoss = FHE.select(FHE.ge(acct.cash, pnl), FHE.sub(acct.cash, pnl), FHE.asEuint64(0));
        return FHE.select(gains, ifGain, ifLoss);
    }

    function _grantTrader(Account storage acct, address trader) internal {
        FHE.allowThis(acct.cash);
        FHE.allowThis(acct.isLong);
        FHE.allowThis(acct.size);
        FHE.allowThis(acct.lastEquity);
        FHE.allow(acct.cash, trader);
        FHE.allow(acct.isLong, trader);
        FHE.allow(acct.size, trader);
        FHE.allow(acct.lastEquity, trader);
    }
}
