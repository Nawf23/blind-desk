// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

import {IConfidentialToken} from "./interfaces/IConfidentialToken.sol";

/// @title Test Confidential Dollar (tcUSD)
/// @notice A testnet-only confidential dollar following the ERC-7984 interface: balances and transfer
///         amounts are encrypted with Zama FHE. Anyone can claim test dollars from the faucet.
///         6 decimals, like USDC/USDT.
contract TestConfidentialDollar is ZamaMultiChainConfig, IConfidentialToken {
    string public constant name = "Test Confidential Dollar";
    string public constant symbol = "tcUSD";
    uint8 public constant decimals = 6;

    uint64 public constant FAUCET_AMOUNT = 1_000_000_000; // 1,000 tcUSD
    uint64 public constant FAUCET_COOLDOWN = 1 hours;

    mapping(address account => euint64) private _balances;
    mapping(address holder => mapping(address spender => uint48 until)) private _operators;
    mapping(address account => uint64) public lastFaucetAt;

    event ConfidentialTransfer(address indexed from, address indexed to, euint64 amount);
    event OperatorSet(address indexed holder, address indexed operator, uint48 until);

    error FaucetCooldown();
    error NotOperator();
    error AmountNotAllowed();
    error ZeroAddress();

    /// @param initialSupply test dollars minted to the deployer (the firm), e.g. to fund a payout vault.
    constructor(uint64 initialSupply) {
        if (initialSupply > 0) _mint(msg.sender, initialSupply);
    }

    /// @notice Claim 1,000 test dollars (once per hour per address).
    function faucet() external {
        if (lastFaucetAt[msg.sender] != 0 && block.timestamp < lastFaucetAt[msg.sender] + FAUCET_COOLDOWN) {
            revert FaucetCooldown();
        }
        lastFaucetAt[msg.sender] = uint64(block.timestamp);
        _mint(msg.sender, FAUCET_AMOUNT);
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function setOperator(address operator, uint48 until) external {
        _operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        return holder == spender || block.timestamp <= _operators[holder][spender];
    }

    /// @notice Transfer an amount the caller encrypted in their browser.
    function confidentialTransfer(
        address to,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external returns (euint64) {
        return _transfer(msg.sender, to, FHE.fromExternal(encryptedAmount, inputProof));
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64) {
        if (!FHE.isSenderAllowed(amount)) revert AmountNotAllowed();
        return _transfer(msg.sender, to, amount);
    }

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64) {
        if (!isOperator(from, msg.sender)) revert NotOperator();
        if (!FHE.isSenderAllowed(amount)) revert AmountNotAllowed();
        return _transfer(from, to, amount);
    }

    function _mint(address to, uint64 amount) internal {
        euint64 newBalance = FHE.add(_balances[to], amount);
        _balances[to] = newBalance;
        FHE.allowThis(newBalance);
        FHE.allow(newBalance, to);
    }

    /// @dev Moves `amount` if the sender can afford it, otherwise moves 0. Never reveals which.
    function _transfer(address from, address to, euint64 amount) internal returns (euint64 transferred) {
        if (to == address(0)) revert ZeroAddress();

        ebool canPay = FHE.le(amount, _balances[from]);
        transferred = FHE.select(canPay, amount, FHE.asEuint64(0));

        euint64 fromBalance = FHE.sub(_balances[from], transferred);
        euint64 toBalance = FHE.add(_balances[to], transferred);
        _balances[from] = fromBalance;
        _balances[to] = toBalance;

        FHE.allowThis(fromBalance);
        FHE.allow(fromBalance, from);
        FHE.allowThis(toBalance);
        FHE.allow(toBalance, to);

        FHE.allowThis(transferred);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);
        FHE.allowTransient(transferred, msg.sender);

        emit ConfidentialTransfer(from, to, transferred);
    }
}
