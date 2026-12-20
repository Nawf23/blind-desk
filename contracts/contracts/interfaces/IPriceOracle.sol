// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IPriceOracle
/// @notice Minimal price source Blind Desk reads from. The firm cannot change it after deployment.
/// @dev Prices use 8 decimals (e.g. 65_000 USD = 6_500_000_000_000).
interface IPriceOracle {
    /// @return price The latest price, 8 decimals.
    /// @return publishTime Unix time (seconds) the price was published.
    function latestPrice() external view returns (uint64 price, uint64 publishTime);
}
