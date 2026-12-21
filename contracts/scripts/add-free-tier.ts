// Adds a free tier (no fee, so no token approval) to both v3 desks. The website uses it so trying
// Blind Desk never asks for a token approval. Tier 0 (the $100 private-fee tier) stays on-chain.
// Run: npx hardhat run --network bscTestnet scripts/add-free-tier.ts
import { network } from 'hardhat';

import { deployedAddress } from './lib/deployment.js';

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));

const { viem } = await network.create();
const publicClient = await viem.getPublicClient();
const chainId = await publicClient.getChainId();

for (const key of ['BlindDeskV3Module#LiveDesk', 'BlindDeskV3Module#DemoDesk']) {
  const desk = await viem.getContractAt('BlindDesk', deployedAddress(chainId, key));
  const count = await desk.read.tierCount();
  if (count >= 2n) {
    const t = await desk.read.getTier([1]);
    console.log(`${key}: tier 1 already exists (fee ${t.fee}), skipping`);
    continue;
  }
  const hash = await desk.write.createTier([usd(10_000), usd(1_000), usd(1_000), usd(50_000), 0n]);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`createTier failed on ${key}: ${hash}`);
  console.log(`${key}: free tier 1 created https://testnet.bscscan.com/tx/${hash}`);
}
