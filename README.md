# Blind Desk

The prop firm that can't cheat you and can't copy you.

Blind Desk is a prop-trading challenge on BNB Smart Chain where your trades are encrypted with Zama FHE. The contract checks your profit target and drawdown rules on encrypted data, using a public oracle price. The firm only ever learns pass or fail. It never sees a trade.

Built for the BNB Chain Privacy Hackathon (Zama: Confidential Onchain Finance track).

**Live app:** https://blind-desk.pages.dev (BNB Smart Chain testnet)

> Work in progress.

## Layout

- `contracts/` – Solidity contracts (Hardhat 3 + Zama FHEVM, BSC testnet chain 97)
- `web/` – the website (Vite + React + viem + Zama SDK), deployed on Cloudflare Pages
