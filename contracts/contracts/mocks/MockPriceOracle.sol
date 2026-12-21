// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPriceOracle} from "../interfaces/IPriceOracle.sol";

/// @title MockPriceOracle
/// @notice Simulated price for the demo desk and tests. Anyone can move it, but only in sane steps:
///         never to 0, never more than 20% per update, and never with a future timestamp, so nobody can
///         freeze the demo for everyone else. Never use in production.
contract MockPriceOracle is IPriceOracle {
    uint64 public constant MAX_STEP_BPS = 2_000; // 20%

    uint64 private _price;
    uint64 private _publishTime;

    error InvalidPrice();
    error PriceStepTooLarge();
    error FuturePublishTime();

    constructor(uint64 initialPrice) {
        if (initialPrice == 0) revert InvalidPrice();
        _price = initialPrice;
        _publishTime = uint64(block.timestamp);
    }

    function setPrice(uint64 newPrice) external {
        _set(newPrice, uint64(block.timestamp));
    }

    /// @notice Sets a price with an earlier publish time (tests use it to simulate a stale feed).
    function setPriceAt(uint64 newPrice, uint64 publishTime) external {
        if (publishTime > block.timestamp) revert FuturePublishTime();
        _set(newPrice, publishTime);
    }

    function latestPrice() external view returns (uint64 price, uint64 publishTime) {
        return (_price, _publishTime);
    }

    function _set(uint64 newPrice, uint64 publishTime) internal {
        if (newPrice == 0) revert InvalidPrice();
        uint64 current = _price;
        uint256 diff = newPrice > current ? newPrice - current : current - newPrice;
        if (diff * 10_000 > uint256(current) * MAX_STEP_BPS) revert PriceStepTooLarge();
        _price = newPrice;
        _publishTime = publishTime;
    }
}
