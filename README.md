# Blind Desk

The prop firm that can't cheat you and can't copy you.

Blind Desk is a prop-trading challenge on BNB Smart Chain where your trades are encrypted with Zama FHE. The contract checks your profit target and drawdown rules on encrypted data, using a public oracle price. The firm only ever learns pass or fail. It never sees a trade.

Built for the BNB Chain Privacy Hackathon (Zama: Confidential Onchain Finance track).

**Live app:** https://blind-desk.pages.dev (BNB Smart Chain testnet)

> Work in progress.

## Layout

- `contracts/` – Solidity contracts (Hardhat 3 + Zama FHEVM, BSC testnet chain 97)
- `web/` – the website (Vite + React + viem + Zama SDK), deployed on Cloudflare Pages

## Contracts (BNB Smart Chain testnet, v2)

| Contract | Address |
| --- | --- |
| Live desk (Chainlink BTC/USD) | [0x16e322cAA1d36c37217cA3F903cfA9D8d1b1547F](https://testnet.bscscan.com/address/0x16e322cAA1d36c37217cA3F903cfA9D8d1b1547F) |
| Demo desk (simulated price) | [0x4A01ef725E7a9Fc84aDCA169c4d3cc24854FCf7c](https://testnet.bscscan.com/address/0x4A01ef725E7a9Fc84aDCA169c4d3cc24854FCf7c) |
| Test Confidential Dollar (tcUSD, ERC-7984 style) | [0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5](https://testnet.bscscan.com/address/0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5) |
| Chainlink price adapter | [0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273](https://testnet.bscscan.com/address/0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273) |
| Simulated price feed (demo only) | [0xE6EE0199eE6eC5eAf9B79f9a79B457115DcF80d2](https://testnet.bscscan.com/address/0xE6EE0199eE6eC5eAf9B79f9a79B457115DcF80d2) |
