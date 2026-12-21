// Moves test dollars from the firm (deployer) into each desk's payout vault (newest deployment), as encrypted transfers.
// Run: npx hardhat run --network bscTestnet scripts/fund-vaults.ts
import { network } from 'hardhat';

import { TOKEN_ADDRESS, deployedAddress } from './lib/deployment.js';
import { createZamaClient, withRetry } from './lib/zama.js';

// 90,000 tcUSD each by default (covers dozens of passes even at the payout cap); override with FUND_PER_DESK=<whole tcUSD>.
const PER_DESK = BigInt(process.env.FUND_PER_DESK ?? '90000') * 1_000_000n;

const { viem } = await network.create();
const [wallet] = await viem.getWalletClients();
const publicClient = await viem.getPublicClient();
const chainId = await publicClient.getChainId();
const me = wallet.account.address;

const tokenAddress = TOKEN_ADDRESS;
// Only the newest desks: funding an old deployment by mistake would waste the firm's test dollars.
const desks = {
  live: deployedAddress(chainId, 'BlindDeskV3Module#LiveDesk'),
  demo: deployedAddress(chainId, 'BlindDeskV3Module#DemoDesk'),
};
const token = await viem.getContractAt('TestConfidentialDollar', tokenAddress);

process.stdout.write('Loading Zama encryption ... ');
const zama = await createZamaClient(publicClient);
console.log('ok');

for (const [name, desk] of Object.entries(desks)) {
  process.stdout.write(`Encrypting ${(PER_DESK / 1_000_000n).toLocaleString('en-US')} tcUSD for the ${name} desk vault ... `);
  const enc = await withRetry('encryption', () =>
    zama.encryptValues({ values: [{ type: 'euint64', value: PER_DESK }], contractAddress: tokenAddress, userAddress: me }),
  );
  console.log('ok');
  const hash = await token.write.confidentialTransfer([desk, enc.encryptedValues[0], enc.inputProof]);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Funding the ${name} desk failed: ${hash}`);
  console.log(`  funded ${name} desk ${desk}: https://testnet.bscscan.com/tx/${hash}`);
}
console.log('\nVaults funded. The amounts are encrypted on-chain; only the desks can spend them.');
