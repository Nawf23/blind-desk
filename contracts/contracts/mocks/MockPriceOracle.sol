// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPriceOracle} from "../interfaces/IPriceOracle.sol";

/// @title MockPriceOracle
/// @notice Test-only price source. Anyone can set the price; never use in production.
contract MockPriceOracle is IPriceOracle {
    uint64 private _price;
    uint64 private _publishTime;

    constructor(uint64 initialPrice) {
        _price = initialPrice;
        _publishTime = uint64(block.timestamp);
    }

    function setPrice(uint64 newPrice) external {
        _price = newPrice;
        _publishTime = uint64(block.timestamp);
    }

    function setPriceAt(uint64 newPrice, uint64 publishTime) external {
        _price = newPrice;
        _publishTime = publishTime;
    }

    function latestPrice() external view returns (uint64 price, uint64 publishTime) {
        return (_price, _publishTime);
    }
}
