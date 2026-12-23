// Moves test dollars from the firm (deployer) into each desk's payout vault (newest deployment), as encrypted transfers.
// Run: npx hardhat run --network bscTestnet scripts/fund-vaults.ts
import { network } from 'hardhat';
import { parseEventLogs } from 'viem';

import { TOKEN_ADDRESS, deployedAddress } from './lib/deployment.js';
import { createZamaClient, userDecrypt, withRetry } from './lib/zama.js';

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
  live: deployedAddress(chainId, 'BlindDeskV4Module#LiveDesk'),
  demo: deployedAddress(chainId, 'BlindDeskV4Module#DemoDesk'),
};
const token = await viem.getContractAt('TestConfidentialDollar', tokenAddress);

process.stdout.write('Loading Zama encryption ... ');
const zama = await createZamaClient(publicClient);
console.log('ok');

const privately = async (handle: `0x${string}`) =>
  BigInt(String(await withRetry('private decryption', () => userDecrypt(zama, wallet, tokenAddress, handle))));
const fmt = (v: bigint) => (v / 1_000_000n).toLocaleString('en-US');

// The token moves 0 instead of failing when the sender can't pay, so check the balance first and the moved amount after.
const needed = PER_DESK * BigInt(Object.keys(desks).length);
const balance = await privately(await token.read.confidentialBalanceOf([me]));
console.log(`Your balance (private): ${fmt(balance)} tcUSD, needed: ${fmt(needed)}`);
if (balance < needed) throw new Error(`Not enough test dollars to fund both desks. Nothing was sent.`);

for (const [name, desk] of Object.entries(desks)) {
  process.stdout.write(`Encrypting ${(PER_DESK / 1_000_000n).toLocaleString('en-US')} tcUSD for the ${name} desk vault ... `);
  const enc = await withRetry('encryption', () =>
    zama.encryptValues({ values: [{ type: 'euint64', value: PER_DESK }], contractAddress: tokenAddress, userAddress: me }),
  );
  console.log('ok');
  const hash = await token.write.confidentialTransfer([desk, enc.encryptedValues[0], enc.inputProof]);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Funding the ${name} desk failed: ${hash}`);
  const [event] = parseEventLogs({ abi: token.abi, eventName: 'ConfidentialTransfer', logs: receipt.logs });
  const moved = await privately(event.args.amount);
  if (moved !== PER_DESK) throw new Error(`The ${name} desk received ${fmt(moved)} tcUSD instead of ${fmt(PER_DESK)}: ${hash}`);
  console.log(`  funded ${name} desk ${desk} with ${fmt(moved)} tcUSD: https://testnet.bscscan.com/tx/${hash}`);
}
console.log('\nVaults funded. The amounts are encrypted on-chain; only the desks can spend them.');

// Zama's encryption workers keep Node running, so exit explicitly once everything is done.
process.exit(0);
