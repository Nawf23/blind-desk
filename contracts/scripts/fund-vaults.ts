// Moves test dollars from the firm (deployer) into each v2 desk's payout vault, as encrypted transfers.
// Run: npx hardhat run --network bscTestnet scripts/fund-vaults.ts
import { network } from 'hardhat';

import { deployedAddress } from './lib/deployment.js';
import { createZamaClient, withRetry } from './lib/zama.js';

const PER_DESK = 200_000_000_000n; // 200,000 tcUSD each

const { viem } = await network.create();
const [wallet] = await viem.getWalletClients();
const publicClient = await viem.getPublicClient();
const chainId = await publicClient.getChainId();
const me = wallet.account.address;

const tokenAddress = deployedAddress(chainId, 'BlindDeskV2Module#TestConfidentialDollar');
const desks = {
  live: deployedAddress(chainId, 'BlindDeskV2Module#LiveDesk'),
  demo: deployedAddress(chainId, 'BlindDeskV2Module#DemoDesk'),
};
const token = await viem.getContractAt('TestConfidentialDollar', tokenAddress);

process.stdout.write('Loading Zama encryption ... ');
const zama = await createZamaClient(publicClient);
console.log('ok');

for (const [name, desk] of Object.entries(desks)) {
  process.stdout.write(`Encrypting 200,000 tcUSD for the ${name} desk vault ... `);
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
