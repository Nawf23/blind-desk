// Shows how many transactions the deployer has confirmed vs. sent (to diagnose stuck deployments).
// Run: npx hardhat run --network bscTestnet scripts/nonce.ts
import { network } from 'hardhat';

const { viem } = await network.create();
const [wallet] = await viem.getWalletClients();
const client = await viem.getPublicClient();
const me = wallet.account.address;
const confirmed = await client.getTransactionCount({ address: me, blockTag: 'latest' });
const pending = await client.getTransactionCount({ address: me, blockTag: 'pending' });
console.log(`Wallet ${me}`);
console.log(`Confirmed transactions (next nonce): ${confirmed}`);
console.log(`Including pending:                   ${pending}`);
if (confirmed > 30) console.log('\n=> Transaction #30 WAS mined. Find its hash on BscScan and track it.');
else if (pending > 30) console.log('\n=> Transaction #30 is still pending. Wait a few minutes and run this again.');
else console.log('\n=> Transaction #30 never made it. Safe to wipe that step and redeploy.');
