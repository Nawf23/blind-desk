// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @notice The subset of ERC-7984 (confidential fungible token) that Blind Desk uses.
/// Amounts and balances are encrypted; a failed transfer moves 0 instead of reverting,
/// so nobody can learn a balance by watching which transfers fail.
interface IConfidentialToken {
    function confidentialBalanceOf(address account) external view returns (euint64);

    function setOperator(address operator, uint48 until) external;

    function isOperator(address holder, address spender) external view returns (bool);

    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred);

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64 transferred);
}
