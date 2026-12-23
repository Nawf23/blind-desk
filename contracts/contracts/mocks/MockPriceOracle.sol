// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPriceOracle} from "../interfaces/IPriceOracle.sol";
import {IPersonalPriceOracle} from "../interfaces/IPersonalPriceOracle.sol";

/// @title MockPriceOracle
/// @notice Simulated BTC price for the demo desk and tests. Every tester has their own price:
///         `setPrice` only ever moves the caller's price, so nobody can move the market under someone else.
///         A tester who has never set a price sees the starting price, always fresh.
///         Moves stay sane: never to 0, never more than 20% per update, never with a future timestamp.
///         Never use in production.
contract MockPriceOracle is IPriceOracle, IPersonalPriceOracle {
    uint64 public constant MAX_STEP_BPS = 2_000; // 20%

    /// @notice The price every tester starts from.
    uint64 public immutable startPrice;

    struct Quote {
        uint64 price; // 0 = never set, so the tester sees `startPrice`
        uint64 publishTime;
    }

    mapping(address account => Quote) private _quotes;

    event PriceSet(address indexed account, uint64 price, uint64 publishTime);

    error InvalidPrice();
    error PriceStepTooLarge();
    error FuturePublishTime();

    constructor(uint64 initialPrice) {
        if (initialPrice == 0) revert InvalidPrice();
        startPrice = initialPrice;
    }

    /// @notice Moves your own simulated price (at most 20% from your current one).
    function setPrice(uint64 newPrice) external {
        _set(msg.sender, newPrice, uint64(block.timestamp));
    }

    /// @notice Sets your own price with an earlier publish time (tests use it to simulate a stale feed).
    function setPriceAt(uint64 newPrice, uint64 publishTime) external {
        if (publishTime > block.timestamp) revert FuturePublishTime();
        _set(msg.sender, newPrice, publishTime);
    }

    /// @inheritdoc IPersonalPriceOracle
    function latestPriceFor(address account) public view returns (uint64 price, uint64 publishTime) {
        Quote memory q = _quotes[account];
        if (q.price == 0) return (startPrice, uint64(block.timestamp));
        return (q.price, q.publishTime);
    }

    /// @notice The starting price a new tester sees. The demo desk reads `latestPriceFor` instead.
    function latestPrice() external view returns (uint64 price, uint64 publishTime) {
        return (startPrice, uint64(block.timestamp));
    }

    function _set(address account, uint64 newPrice, uint64 publishTime) internal {
        if (newPrice == 0) revert InvalidPrice();
        (uint64 current, ) = latestPriceFor(account);
        uint256 diff = newPrice > current ? newPrice - current : current - newPrice;
        if (diff * 10_000 > uint256(current) * MAX_STEP_BPS) revert PriceStepTooLarge();
        _quotes[account] = Quote(newPrice, publishTime);
        emit PriceSet(account, newPrice, publishTime);
    }
}
