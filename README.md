# Blind Desk

**The prop firm that can't see your trades.**

Blind Desk is a funded-trader challenge on BNB Smart Chain where your trades, balance, profit and payout are encrypted with the Zama Protocol (FHE). The firm's contract still checks your rules and pays you — and learns exactly one thing: whether you passed.

- **Live app:** https://blinddesk.victornawf.xyz (BNB Smart Chain testnet; mirror: https://blind-desk.pages.dev)
- **Track:** Zama — Confidential Onchain Finance, BNB Chain Privacy Hackathon

## The problem

Retail prop firms sell trading challenges: pay a fee, trade a simulated account, hit a profit target without breaching a loss limit, get funded. Two things make traders distrust them:

1. **The firm controls the referee.** It owns the price feed, the rules engine and the pass/fail decision. Traders can't verify any of it.
2. **The firm sees every trade.** A profitable strategy can be copied, or traded against.

Putting the challenge on a public blockchain fixes the first problem and makes the second one worse: now *everyone* can see your trades.

## What Blind Desk does

| | Traditional prop firm | Public onchain challenge | **Blind Desk** |
| --- | --- | --- | --- |
| Rules verifiable | No | Yes | **Yes** |
| Price feed the firm can't touch | No | Depends | **Yes (Chainlink)** |
| Trades hidden from the firm | No | No | **Yes** |
| Trades hidden from the public | Yes | No | **Yes** |
| Payout amount private | No | No | **Yes** |

1. The firm publishes a **tier**: account size, pass level, breach level, position cap, fee. Tiers are public and can never be edited.
2. You pay the **fee in a confidential dollar** (ERC-7984-style token: balances and amounts are encrypted). If the payment fails, the challenge still opens and looks the same on-chain, but an encrypted `funded` flag stays false: it can't open positions, so it reads like any idle account and can never pass. The trader can end it and start again.
3. You **trade sealed**. Direction and size are encrypted in your browser. Every update realises the old position's PnL at the oracle price and opens the new one — all on encrypted values.
4. **Decoys**: an encrypted "keep my position" flag lets you send updates that look identical to real trades (same operations, same gas), so the timing of real trades is hidden too. A decoy keeps the same BTC amount, so it changes nothing about your account.
5. **Drawdown can't hide between checks.** Every price the desk sees for you (your trades, decoys, reveals, rule checks, and a public `touch` that anyone can call at any time) lowers an **encrypted low-water mark** of your equity. The breach rule uses that mark, so a loss that recovers before the next check still counts. Touching reveals nothing, so it needs no rate limit: a keeper can touch every account on every new price.
6. **Anyone can request a rule check.** The contract computes your equity and the rules on encrypted data and makes **one encrypted number** public: `0` active, `1` passed, `2` breached.
7. **Zama's network decrypts that number with a proof**, and the contract verifies the proof (`FHE.checkSignatures`) before your status changes. A forged result is rejected.
8. **If you pass, you're paid** the fee back plus 80% of your profit (profit counted up to 5× the target) — as an **encrypted transfer**. Only you can decrypt the amount.

## Threat model

### What is private, and from whom

| Data | Trader | Firm | Public | How |
| --- | --- | --- | --- | --- |
| Position direction & size | ✓ | ✗ | ✗ | `ebool` / `euint64`, ACL grants only the trader |
| Balance, equity, PnL | ✓ | ✗ | ✗ | Computed on ciphertexts in `_equityAt` |
| Lowest equity recorded | ✓ | ✗ | ✗ | `FHE.min` on every price touch, ACL grants only the trader |
| Whether a real trade or a decoy was sent | ✓ | ✗ | ✗ | Encrypted `keep` flag in `setPosition` |
| Whether the fee was actually paid | ✓ | ✗ | ✗* | Encrypted `funded` flag; an unpaid account can't trade, so its checks read "active" like any idle account |
| Payout amount | ✓ | ✗ | ✗ | Encrypted ERC-7984 transfer; ACL grants only the trader |
| Wallet balance (test dollars) | ✓ | ✗ | ✗* | Confidential token balance |
| Oversized orders being capped | ✓ | ✗ | ✗ | `FHE.min` against the public cap |

\* The test-dollar faucet mints a fixed, public amount and its claim times are public, so someone watching a wallet that only ever used the faucet can estimate its balance, and so guess whether it could pay the fee. With a real confidential stablecoin and normal transfers this inference goes away.

### What is public, by design

- Tier rules, the oracle price, and the payout share.
- **That** a trader opened a challenge, updated a position, was touched (equity recorded at a public price), or was paid — but never the amounts.
- The number of position updates (real and decoy look the same).
- Each rule check's outcome: active, passed or breached.

### Known limitations (and why they're acceptable for v1)

- **Drawdown is tracked at every price the desk sees, not between them.** The breach rule uses the lowest equity recorded at any price the desk saw for the trader. A dip that starts and ends between two recorded prices can't be seen, so anyone may `touch` an account as often as they like; on the live desk a keeper touching each account on every Chainlink round closes the gap down to the feed itself. Revealing outcomes stays rate-limited: outsiders can request a check once an hour among themselves, so checks can't be used to binary-search a trader's equity; the trader can check anytime, and their own checks never delay an outsider's.
- **Each check reveals one outcome.** Repeated checks leak a little over time ("still active"). The cooldown bounds this.
- **Update timing is public.** Decoys make real trades indistinguishable from noise, but a determined observer still sees activity.
- **Entry price is the oracle price at each update**, which is public. Without direction and size it reveals nothing about the position.
- **Single market (BTC/USD) and one position per trader.** Multi-market support is an extension of the same pattern.
- **The demo desk's simulated price is per tester.** Each wallet has its own simulated BTC price that only it can move, so nobody can move the market under someone else. It refuses 0, steps over 20% and future timestamps. Because testers set their own price, the demo shows the mechanics, not trading skill; the 5× payout cap bounds what the demo vault can pay. The live desk uses Chainlink and nobody can move it.
- **Payout cap.** The profit used for a payout is capped at 5× the tier's profit target, like a real firm's maximum payout. This also bounds what a manipulated demo price could drain.
- **Payout solvency.** If the vault is underfunded, the confidential transfer moves 0 rather than reverting (ERC-7984 semantics). The firm funds the vault; a production version would reserve funds per challenge.
- **Testnet price freshness.** The live desk accepts Chainlink prices up to 3 hours old because testnet feeds update slowly. On mainnet this would be minutes. The demo desk uses a clearly labelled simulated price so the full flow can be shown in seconds.

### Who you have to trust

- **Zama's protocol** (coprocessors, KMS and gateway) for FHE computation and threshold decryption.
- **Chainlink** for the BTC/USD price on the live desk.
- **Not the firm.** The firm can create and close tiers, but cannot change a running challenge's rules, the price source, or see any private value.

## How it's built

```
contracts/   Solidity (Hardhat 3, Zama FHEVM v0.14, BSC testnet chain 97)
  BlindDesk.sol              challenge logic on encrypted data
  TestConfidentialDollar.sol ERC-7984-style confidential test dollar with a faucet
  oracles/ChainlinkPriceOracle.sol  Chainlink adapter (8 decimals)
  mocks/                     simulated price feed (demo desk), test aggregator
  test/                      34 tests: fee, unpaid fees, payout and its cap, decoys, rules, drawdown low-water mark, touch, same encrypted ops for real and decoy, per-tester demo price, cooldowns, forged results, ACL, oracles
web/         Vite + React + viem + Zama SDK, deployed on Cloudflare Pages
```

Key design choices:

- **One revealed value per check.** Breach and pass are folded into a single `euint8` with `FHE.select`, then `FHE.makePubliclyDecryptable`. Settlement verifies the KMS proof with `FHE.checkSignatures`.
- **Public price, private exposure.** The price move is public, so the percentage move is computed in clear; only size and direction are encrypted. This keeps the encrypted maths cheap (≈2M HCU for the heaviest transaction, well within per-transaction limits).
- **No reverts on private conditions.** Failed fee payments, oversized orders and insufficient vault funds are all handled with `FHE.select` so that nothing about a trader's private state leaks through a failed transaction. Real orders, decoys and closes run the exact same encrypted operations, so gas doesn't give them away either. Example from the previous version (v3), Dec 21, 2026: a decoy ([0xba93f0c7…](https://testnet.bscscan.com/tx/0xba93f0c7d01044b82c3f9e4883ffbec34a4927df19834c1d3e7bcbb203f52561)) and a real close ([0xb0bcd276…](https://testnet.bscscan.com/tx/0xb0bcd276fb749b0440bfdb4205075a2c9731d8b3b79d99f3c19853719fceab86)) are both 484 bytes, with gas limits of 1,222,419 and 1,222,437. (Updates sent before the public price has moved cost less, whether real or decoy.)
- **Browser-side encryption.** Orders are encrypted on the trader's device with Zama's SDK; one wallet signature decrypts the trader's values across the desk and token contracts.

## Tiers on the live contracts

Each desk has two tiers: **tier 0** charges a $100 fee in confidential test dollars, paid privately (whether it was paid stays encrypted; see the threat model), and **tier 1** is free. The website opens tier 1, so trying it never asks for a token approval; tier 0 and its private fee are covered by the contract tests and `npm run smoke:desk:bscTestnet`.

## Contracts (BNB Smart Chain testnet, v4)

| Contract | Address |
| --- | --- |
| Live desk (Chainlink BTC/USD) | [0x8c063a57cae398A0497FD80abDF61ec7bec89938](https://testnet.bscscan.com/address/0x8c063a57cae398A0497FD80abDF61ec7bec89938) |
| Demo desk (simulated price) | [0x07361dDF1d1e2340F59b12A194003Aa8767C6615](https://testnet.bscscan.com/address/0x07361dDF1d1e2340F59b12A194003Aa8767C6615) |
| Test Confidential Dollar (tcUSD) | [0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5](https://testnet.bscscan.com/address/0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5) |
| Chainlink price adapter | [0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273](https://testnet.bscscan.com/address/0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273) |
| Simulated price feed (demo only) | [0x3D3A487f29a1b940e8CA596150B3933BF25b1179](https://testnet.bscscan.com/address/0x3D3A487f29a1b940e8CA596150B3933BF25b1179) |

## Review

Before submission the contracts and app went through a separate AI review pass that hadn't seen them being written (it isn't a professional audit). It found that an unpaid challenge could still pass, that an early check could reveal whether the fee was paid, that decoys slightly re-sized a position, that a trader's own check delayed outsiders' checks, and that the demo price could be frozen. All are fixed in v3 and covered by tests.

## Run it yourself

```bash
# contracts
cd contracts
npm install
npx hardhat test                      # 34 tests on a local FHEVM

# deploy to BSC testnet (keys stay in Hardhat's encrypted keystore)
npx hardhat keystore set BSC_TESTNET_RPC_URL
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
npm run deploy:v4:bscTestnet
npm run fund:vaults:bscTestnet
npm run smoke:desk:bscTestnet         # full end-to-end run on the real chain

# website
cd ../web
npm install
npm run dev
```

## Try it

About 5 minutes and ~8 wallet confirmations, all on BNB Smart Chain testnet with test money. The website opens the free tier, so it never asks for a token approval.

1. Open https://blinddesk.victornawf.xyz/?desk=demo in a browser with Rabby or MetaMask (on a phone, inside the MetaMask app's browser). You need a little tBNB for gas (0.01 covers a full run): get it free from the [BNB Chain testnet faucet](https://www.bnbchain.org/en/testnet-faucet).
   > **Wallet warning:** the domain is new, and MetaMask's automated scanner currently labels it as possible phishing. The label comes from Blockaid, MetaMask's scanner; a false-positive report is open with them and with MetaMask ([issue](https://github.com/MetaMask/eth-phishing-detect/issues/325058)). Rabby connects without a malicious-site warning. The app is open source, testnet-only, never asks for a recovery phrase or private key, and only touches the test contracts listed above.
2. **Connect wallet** and approve switching to BNB Smart Chain Testnet.
3. **Open a $10,000 challenge** (free).
4. **Seal and send order** — e.g. Long $30,000. Optionally **Send a decoy**: it looks like a trade on-chain but changes nothing.
5. **+5%** to move your own simulated price (nobody else's moves).
6. **Reveal my numbers** — your balance, position and equity decrypt for you only; the firm's side stays black.
7. **Check my rules** — pass at +$1,000. Zama decrypts only the outcome, with a proof the contract verifies.
8. **Reveal** again to see your private payout: 80% of the profit (counted up to $5,000), sent as encrypted test dollars.

The live desk works the same way, priced by Chainlink's BNB testnet feed, so passing there needs a real market move.
