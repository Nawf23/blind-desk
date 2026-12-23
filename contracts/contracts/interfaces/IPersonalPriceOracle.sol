// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IPersonalPriceOracle
/// @notice A price source that can quote a different price for each account. Only the demo desk uses one, so
///         every tester gets their own simulated BTC price that nobody else can move.
/// @dev Prices use 8 decimals, like IPriceOracle.
interface IPersonalPriceOracle {
    /// @return price The latest price for `account`, 8 decimals.
    /// @return publishTime Unix time (seconds) that price was set.
    function latestPriceFor(address account) external view returns (uint64 price, uint64 publishTime);
}
