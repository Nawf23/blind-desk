// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint64, externalEbool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

import {IConfidentialToken} from "./interfaces/IConfidentialToken.sol";
import {IPriceOracle} from "./interfaces/IPriceOracle.sol";
import {IPersonalPriceOracle} from "./interfaces/IPersonalPriceOracle.sol";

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
/// - Every time the desk sees a price for a trader (their own updates, their equity refreshes, rule checks,
///   and `touch`, which anyone can call at any time) it records the trader's lowest equity so far, encrypted.
///   The drawdown rule uses that low-water mark, so a loss that recovers before the next rule check still counts.
/// - Anyone can ask for a rule check. The contract computes equity and the rules on encrypted data and
///   reveals a single encrypted outcome: 0 = still active, 1 = passed, 2 = breached.
/// - The outcome is decrypted by the Zama network and verified on-chain before the status changes.
///
/// Money moves in a confidential dollar (ERC-7984): the challenge fee is pulled from the trader's encrypted
/// balance, and a passing trader is paid the fee back plus a share of the profit as an encrypted amount.
/// If the fee could not be paid, the challenge still opens and looks the same on-chain, but an encrypted
/// `funded` flag stays false: it cannot open positions, so its rule checks read "still active" like any idle
/// account, and it can never pass. The trader can end it and start again.
///
/// What stays private: direction, size, balance, equity, profit and loss, fee payment success, payout amount.
/// What is public: tier rules, the oracle price, when a position was updated or touched, and each check's outcome.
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
        uint64 fee; // challenge fee in the confidential dollar, 6 decimals (0 = free)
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
        euint64 pendingEquity; // equity at the pending check, used to size the payout
        euint64 payout; // encrypted payout sent on passing, readable only by the trader
        uint64 feePaidPublic; // the tier fee at opening (public, like the tier itself)
        ebool funded; // whether the fee was paid; readable only by the trader
        uint64 lastOutsiderCheckAt; // last check requested by someone other than the trader
        euint64 lowEquity; // lowest equity the desk has seen; the drawdown rule uses it. Readable only by the trader
    }

    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------

    uint64 public constant PPM = 1_000_000;
    /// @dev Caps the price move used in one PnL calculation at 1000% to keep encrypted maths in range.
    uint64 public constant MAX_MOVE_PPM = 10_000_000;
    /// @dev size * MAX_MOVE_PPM must fit in 64 bits: 1e12 * 1e7 = 1e19 < 1.8e19.
    uint64 public constant MAX_POSITION_CAP = 1_000_000_000_000; // 1,000,000 USD
    /// @notice The profit used for a payout is capped at this many times the tier's profit target.
    uint64 public constant PAYOUT_CAP_MULTIPLE = 5;

    uint8 public constant OUTCOME_ACTIVE = 0;
    uint8 public constant OUTCOME_PASSED = 1;
    uint8 public constant OUTCOME_BREACHED = 2;

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    address public immutable firm;
    IPriceOracle public immutable oracle;
    IConfidentialToken public immutable token;
    /// @notice Share of the profit paid to a passing trader, in basis points (8000 = 80%).
    uint16 public immutable payoutShareBps;
    /// @notice Oldest price (in seconds) the contract accepts.
    uint64 public immutable maxPriceAge;
    /// @notice How often someone other than the trader may request a check for that trader.
    uint64 public immutable checkCooldown;
    /// @notice True on the demo desk: each trader is priced by their own simulated price
    ///         (`IPersonalPriceOracle.latestPriceFor`), so testers can't move each other's market.
    ///         False on the live desk: everyone shares the Chainlink price.
    bool public immutable perTraderPrice;

    Tier[] private _tiers;
    mapping(address trader => Account) private _accounts;

    // ---------------------------------------------------------------------
    // Events and errors
    // ---------------------------------------------------------------------

    event TierCreated(
        uint32 indexed tierId,
        uint64 startBalance,
        uint64 profitTarget,
        uint64 maxLoss,
        uint64 maxPositionSize,
        uint64 fee
    );
    event PayoutSent(address indexed trader, bytes32 payoutHandle);
    event TierClosed(uint32 indexed tierId);
    event ChallengeOpened(address indexed trader, uint32 indexed tierId, uint64 price);
    event PositionUpdated(address indexed trader, uint64 price, uint64 positionUpdates);
    event EquityMarked(address indexed trader, uint64 price);
    event EquityTouched(address indexed trader, address indexed caller, uint64 price);
    event CheckRequested(address indexed trader, address indexed requester, bytes32 outcomeHandle, uint64 price);
    event CheckSettled(address indexed trader, uint8 outcome, Status status);
    event ChallengeEnded(address indexed trader);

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
    error InvalidPayoutShare();
    error NotOperator();

    modifier onlyFirm() {
        if (msg.sender != firm) revert NotFirm();
        _;
    }

    constructor(
        IPriceOracle oracle_,
        IConfidentialToken token_,
        uint16 payoutShareBps_,
        uint64 maxPriceAge_,
        uint64 checkCooldown_,
        bool perTraderPrice_
    ) {
        if (payoutShareBps_ > 10_000) revert InvalidPayoutShare();
        firm = msg.sender;
        oracle = oracle_;
        token = token_;
        payoutShareBps = payoutShareBps_;
        maxPriceAge = maxPriceAge_;
        checkCooldown = checkCooldown_;
        perTraderPrice = perTraderPrice_;
    }

    // ---------------------------------------------------------------------
    // Firm: tiers (public, immutable once created)
    // ---------------------------------------------------------------------

    function createTier(
        uint64 startBalance,
        uint64 profitTarget,
        uint64 maxLoss,
        uint64 maxPositionSize,
        uint64 fee
    ) external onlyFirm returns (uint32 tierId) {
        if (
            startBalance == 0 ||
            profitTarget == 0 ||
            maxLoss == 0 ||
            maxLoss >= startBalance ||
            maxPositionSize == 0 ||
            maxPositionSize > MAX_POSITION_CAP ||
            uint256(startBalance) + profitTarget > type(uint64).max ||
            uint256(profitTarget) * PAYOUT_CAP_MULTIPLE > type(uint64).max
        ) revert InvalidTierRules();

        tierId = uint32(_tiers.length);
        _tiers.push(Tier(startBalance, profitTarget, maxLoss, maxPositionSize, fee, true));
        emit TierCreated(tierId, startBalance, profitTarget, maxLoss, maxPositionSize, fee);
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

        uint64 price = _freshPrice(msg.sender);

        acct.status = Status.Active;
        acct.tierId = tierId;
        acct.startedAt = uint64(block.timestamp);
        acct.entryPrice = price;
        acct.positionUpdates = 0;
        acct.lastCheckAt = 0;
        acct.lastOutsiderCheckAt = 0;
        acct.checkPending = false;
        acct.payout = euint64.wrap(0);

        // Pull the fee from the trader's confidential balance. A failed payment moves 0 without reverting,
        // so whether it succeeded stays private. It only sets the encrypted `funded` flag, which blocks trading
        // and passing; the account otherwise looks and behaves like an idle one.
        ebool funded = FHE.asEbool(true);
        if (tier.fee > 0) {
            if (!token.isOperator(msg.sender, address(this))) revert NotOperator();
            euint64 feeAmount = FHE.asEuint64(tier.fee);
            FHE.allowTransient(feeAmount, address(token));
            euint64 paid = token.confidentialTransferFrom(msg.sender, address(this), feeAmount);
            funded = FHE.eq(paid, tier.fee);
        }
        acct.feePaidPublic = tier.fee;
        acct.funded = funded;
        FHE.allowThis(funded);
        FHE.allow(funded, msg.sender);

        acct.cash = FHE.asEuint64(tier.startBalance);
        acct.isLong = FHE.asEbool(true);
        acct.size = FHE.asEuint64(0);
        acct.lastEquity = acct.cash;
        acct.lowEquity = acct.cash;

        _grantTrader(acct, msg.sender);
        emit ChallengeOpened(msg.sender, tierId, price);
    }

    /// @notice Replace your position. The old position's PnL is realised at the oracle price first.
    /// @param isLongInput encrypted direction (true = long)
    /// @param sizeInput encrypted USD notional (6 decimals). 0 closes the position.
    /// @param keepInput encrypted flag: true keeps the current position (a decoy update that looks identical
    ///        on-chain to a real trade). Direction and size inputs are then ignored.
    function setPosition(
        externalEbool isLongInput,
        externalEuint64 sizeInput,
        externalEbool keepInput,
        bytes calldata inputProof
    ) external {
        Account storage acct = _accounts[msg.sender];
        if (acct.status != Status.Active) revert ChallengeNotActive();

        uint64 price = _freshPrice(msg.sender);
        Tier storage tier = _tiers[acct.tierId];

        // 1. Realise the current position, and count that equity towards the drawdown rule.
        //    Real orders, decoys and closes all run this, so a decoy also records a dip.
        acct.cash = _equityAt(acct, price);
        acct.lowEquity = FHE.min(acct.lowEquity, acct.cash);

        // 2. Open the new one. Oversized requests are clamped to the tier cap, without revealing anything.
        //    An unfunded account (fee not paid) can only hold a size of 0.
        //    A decoy (keep) holds the same amount of BTC: its USD size moves with the price, exactly as if no
        //    update had happened. Both paths always run, so real orders and decoys cost the same gas.
        ebool keep = FHE.fromExternal(keepInput, inputProof);
        ebool newIsLong = FHE.select(keep, acct.isLong, FHE.fromExternal(isLongInput, inputProof));
        euint64 requested = FHE.min(FHE.fromExternal(sizeInput, inputProof), tier.maxPositionSize);
        requested = FHE.select(acct.funded, requested, FHE.asEuint64(0));
        euint64 newSize = FHE.select(keep, _heldSize(acct, price), requested);

        acct.isLong = newIsLong;
        acct.size = newSize;
        acct.entryPrice = price;
        acct.lastEquity = acct.cash;
        acct.positionUpdates += 1;

        _grantTrader(acct, msg.sender);
        emit PositionUpdated(msg.sender, price, acct.positionUpdates);
    }

    /// @notice End your own active challenge (for example to start again). It counts as failed.
    function endChallenge() external {
        Account storage acct = _accounts[msg.sender];
        if (acct.status != Status.Active) revert ChallengeNotActive();
        if (acct.checkPending) revert CheckAlreadyPending();
        acct.status = Status.Failed;
        emit ChallengeEnded(msg.sender);
    }

    /// @notice Recompute your equity at the current price so you can decrypt it in the app.
    function markEquity() external {
        Account storage acct = _accounts[msg.sender];
        if (acct.status != Status.Active) revert ChallengeNotActive();

        uint64 price = _freshPrice(msg.sender);
        acct.lastEquity = _equityAt(acct, price);
        FHE.allowThis(acct.lastEquity);
        FHE.allow(acct.lastEquity, msg.sender);
        _recordLow(acct, msg.sender, acct.lastEquity);
        emit EquityMarked(msg.sender, price);
    }

    /// @notice Record a trader's equity at the current price towards their drawdown rule. Anyone can call it,
    ///         as often as they like (for example a keeper on every new oracle price), because it reveals nothing:
    ///         it only lowers the trader's encrypted low-water mark if equity is lower now. No decryption, no
    ///         revert on any private condition, and the same encrypted operations whatever the trader holds.
    function touch(address trader) external {
        Account storage acct = _accounts[trader];
        if (acct.status != Status.Active) revert ChallengeNotActive();

        uint64 price = _freshPrice(trader);
        // At the entry price equity equals cash, which was already recorded when the position was set.
        if (price == acct.entryPrice) return;

        _recordLow(acct, trader, _equityAt(acct, price));
        emit EquityTouched(trader, msg.sender, price);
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
        // Outsiders are rate-limited among themselves; the trader's own checks never delay them.
        if (msg.sender != trader) {
            if (acct.lastOutsiderCheckAt != 0 && block.timestamp < acct.lastOutsiderCheckAt + checkCooldown) {
                revert CheckCooldown();
            }
            acct.lastOutsiderCheckAt = uint64(block.timestamp);
        }

        uint64 price = _freshPrice(trader);
        Tier storage tier = _tiers[acct.tierId];

        euint64 equity = _equityAt(acct, price);
        // Drawdown is judged on the lowest equity ever recorded, including now, not only on equity at this moment.
        _recordLow(acct, trader, equity);
        ebool breached = FHE.lt(acct.lowEquity, tier.startBalance - tier.maxLoss);
        ebool passed = FHE.and(FHE.ge(equity, tier.startBalance + tier.profitTarget), acct.funded);

        euint8 outcome = FHE.select(
            breached,
            FHE.asEuint8(OUTCOME_BREACHED),
            FHE.select(passed, FHE.asEuint8(OUTCOME_PASSED), FHE.asEuint8(OUTCOME_ACTIVE))
        );

        FHE.allowThis(outcome);
        FHE.makePubliclyDecryptable(outcome);

        acct.pendingOutcome = outcome;
        acct.pendingEquity = equity;
        FHE.allowThis(equity);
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
            _payOut(acct, trader);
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

    /// @notice Encrypted flag: whether the challenge fee was paid. Only the trader can decrypt it.
    function getFunded(address trader) external view returns (ebool) {
        return _accounts[trader].funded;
    }

    /// @notice Encrypted lowest equity the desk has recorded for this challenge. Only the trader can decrypt it.
    function getLowEquity(address trader) external view returns (euint64) {
        return _accounts[trader].lowEquity;
    }

    /// @notice The price the desk uses for `trader` right now (on the demo desk, that trader's own simulated price).
    function priceFor(address trader) external view returns (uint64 price, uint64 publishTime) {
        return _priceFor(trader);
    }

    /// @notice Encrypted payout handle (zero until the trader passes). Only the trader can decrypt it.
    function getPayout(address trader) external view returns (euint64) {
        return _accounts[trader].payout;
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    function _priceFor(address trader) internal view returns (uint64 price, uint64 publishTime) {
        if (perTraderPrice) return IPersonalPriceOracle(address(oracle)).latestPriceFor(trader);
        return oracle.latestPrice();
    }

    function _freshPrice(address trader) internal view returns (uint64 price) {
        uint64 publishTime;
        (price, publishTime) = _priceFor(trader);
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

    /// @dev USD size that keeps the same BTC amount as the open position, at the new price.
    ///      Capped so later encrypted maths stays in 64 bits.
    function _heldSize(Account storage acct, uint64 price) internal returns (euint64) {
        uint64 entry = acct.entryPrice;
        if (price == entry) return acct.size;
        uint256 ratioPpm = (uint256(price) * PPM) / entry;
        if (ratioPpm > MAX_MOVE_PPM + PPM) ratioPpm = MAX_MOVE_PPM + PPM;
        // size <= MAX_POSITION_CAP (1e12) and ratio <= 1.1e7, so the product stays below 1.8e19.
        euint64 held = FHE.div(FHE.mul(acct.size, uint64(ratioPpm)), PPM);
        return FHE.min(held, MAX_POSITION_CAP);
    }

    /// @dev Pays the fee back plus `payoutShareBps` of the profit (capped at PAYOUT_CAP_MULTIPLE x the target),
    ///      as an encrypted amount only the trader can read.
    ///      Passing means equity >= start + target, so the subtraction cannot underflow.
    function _payOut(Account storage acct, address trader) internal {
        Tier storage tier = _tiers[acct.tierId];
        euint64 profit = FHE.min(
            FHE.sub(acct.pendingEquity, tier.startBalance),
            tier.profitTarget * PAYOUT_CAP_MULTIPLE
        );
        euint64 share = FHE.div(FHE.mul(profit, uint64(payoutShareBps)), 10_000);
        euint64 amount = FHE.add(share, acct.feePaidPublic);

        FHE.allowTransient(amount, address(token));
        euint64 sent = token.confidentialTransfer(trader, amount);

        acct.payout = sent;
        FHE.allowThis(sent);
        FHE.allow(sent, trader);
        emit PayoutSent(trader, FHE.toBytes32(sent));
    }

    /// @dev Lowers the encrypted low-water mark to `equity` if it is lower. Always runs the same operations.
    function _recordLow(Account storage acct, address trader, euint64 equity) internal {
        acct.lowEquity = FHE.min(acct.lowEquity, equity);
        FHE.allowThis(acct.lowEquity);
        FHE.allow(acct.lowEquity, trader);
    }

    function _grantTrader(Account storage acct, address trader) internal {
        FHE.allowThis(acct.cash);
        FHE.allowThis(acct.isLong);
        FHE.allowThis(acct.size);
        FHE.allowThis(acct.lastEquity);
        FHE.allowThis(acct.lowEquity);
        FHE.allow(acct.cash, trader);
        FHE.allow(acct.isLong, trader);
        FHE.allow(acct.size, trader);
        FHE.allow(acct.lastEquity, trader);
        FHE.allow(acct.lowEquity, trader);
    }
}
