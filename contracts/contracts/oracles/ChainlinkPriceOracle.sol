// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";
import {IPriceOracle} from "../interfaces/IPriceOracle.sol";

/// @title ChainlinkPriceOracle
/// @notice Reads a Chainlink price feed and returns it in Blind Desk's format (8 decimals).
///         Nobody (including the firm) can set the price: it comes from Chainlink's oracle network.
contract ChainlinkPriceOracle is IPriceOracle {
    AggregatorV3Interface public immutable feed;
    uint8 public immutable feedDecimals;

    error InvalidAnswer();

    constructor(AggregatorV3Interface feed_) {
        feed = feed_;
        feedDecimals = feed_.decimals();
    }

    function latestPrice() external view returns (uint64 price, uint64 publishTime) {
        (, int256 answer, , uint256 updatedAt, ) = feed.latestRoundData();
        if (answer <= 0) revert InvalidAnswer();

        uint256 value = uint256(answer);
        if (feedDecimals > 8) {
            value = value / (10 ** (feedDecimals - 8));
        } else if (feedDecimals < 8) {
            value = value * (10 ** (8 - feedDecimals));
        }
        if (value == 0 || value > type(uint64).max) revert InvalidAnswer();

        return (uint64(value), uint64(updatedAt));
    }
}
