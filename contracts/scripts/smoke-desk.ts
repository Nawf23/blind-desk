// End-to-end check of Blind Desk on a live network (BSC testnet) using Zama's real relayer.
// Run: npx hardhat run --network bscTestnet scripts/smoke-desk.ts
import { readFileSync } from 'node:fs';

import { network } from 'hardhat';
import { type Address, getAddress } from 'viem';

import { createZamaClient, userDecrypt, withRetry } from './lib/zama.js';

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const px = (n: number) => BigInt(Math.round(n * 100_000_000));
const fmtUsd = (v: bigint) => `$${(Number(v) / 1_000_000).toLocaleString('en-US')}`;
const STATUS = ['None', 'Active', 'Passed', 'Failed'];
const OUTCOME = ['active', 'PASSED', 'BREACHED'];

const connection = await network.create();
const { viem } = connection;
const [wallet] = await viem.getWalletClients();
const publicClient = await viem.getPublicClient();
const chainId = await publicClient.getChainId();

const deployed = JSON.parse(
  readFileSync(new URL(`../ignition/deployments/chain-${chainId}/deployed_addresses.json`, import.meta.url), 'utf8'),
) as Record<string, string>;
const deskAddress = getAddress(deployed['BlindDeskDemoModule#BlindDesk']) as Address;
const oracleAddress = getAddress(deployed['BlindDeskDemoModule#MockPriceOracle']) as Address;

const desk = await viem.getContractAt('BlindDesk', deskAddress);
const oracle = await viem.getContractAt('MockPriceOracle', oracleAddress);
const me = wallet.account.address;

process.stdout.write('Loading Zama encryption runtime ... ');
const zama = await createZamaClient(publicClient);
console.log('ok');

async function send(label: string, hash: `0x${string}`) {
  process.stdout.write(`  ${label} ... `);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${label} failed: ${hash}`);
  console.log(`ok (gas ${receipt.gasUsed}) https://testnet.bscscan.com/tx/${hash}`);
  return receipt;
}

async function settlePendingCheck() {
  const [, , , , pendingOutcome] = await desk.read.getEncryptedState([me]);
  process.stdout.write('  Zama network decrypting the outcome ... ');
  const { clearValues, checkSignaturesArgs } = await withRetry('public decryption', () =>
    zama.decryptPublicValuesWithSignatures({ encryptedValues: [pendingOutcome] }),
  );
  const clearValue = Number(clearValues[0]?.value);
  console.log(`outcome = ${OUTCOME[clearValue] ?? clearValue}`);
  await send(
    'settleCheck (proof verified on-chain)',
    await desk.write.settleCheck([me, checkSignaturesArgs.abiEncodedCleartexts, checkSignaturesArgs.decryptionProof]),
  );
}

console.log(`Blind Desk ${deskAddress} on chain ${chainId}, trader ${me}\n`);

console.log('1. Fresh oracle price: BTC = $100,000');
await send('setPrice', await oracle.write.setPrice([px(100_000)]));

let [status, , , , , , checkPending] = await desk.read.getAccount([me]);
if (checkPending) {
  console.log('   (a check from an earlier run is pending, settling it first)');
  await settlePendingCheck();
  [status] = await desk.read.getAccount([me]);
}
if (STATUS[status] !== 'Active') {
  console.log('2. Open a $10,000 challenge (tier 0)');
  await send('openChallenge', await desk.write.openChallenge([0]));
} else {
  console.log('2. Challenge already active, reusing it');
}

console.log('3. Encrypted position: LONG $20,000 (nobody but you can see this)');
process.stdout.write('  encrypting locally (first run downloads Zama\'s public key, ~1 min) ... ');
const t0 = Date.now();
const input = await withRetry('encryption', () => zama.encryptValues({
  values: [
    { type: 'ebool', value: true },
    { type: 'euint64', value: usd(20_000) },
  ],
  contractAddress: deskAddress,
  userAddress: me,
}));
console.log(`ok (${Math.round((Date.now() - t0) / 1000)}s)`);
await send(
  'setPosition',
  await desk.write.setPosition([input.encryptedValues[0], input.encryptedValues[1], input.inputProof]),
);

console.log('4. Price moves +5%: BTC = $105,000');
await send('setPrice', await oracle.write.setPrice([px(105_000)]));

console.log('5. Mark equity and decrypt it privately (only your wallet can do this)');
await send('markEquity', await desk.write.markEquity());
const [, , , lastEquity] = await desk.read.getEncryptedState([me]);
const equity = BigInt(String(await withRetry('private decryption', () => userDecrypt(zama, wallet, deskAddress, lastEquity))));
console.log(`  your equity: ${fmtUsd(equity)}`);

console.log('6. Rule check: only one encrypted number (0/1/2) is made public');
await send('requestCheck', await desk.write.requestCheck([me]));
await settlePendingCheck();

[status] = await desk.read.getAccount([me]);
console.log(`\nChallenge status: ${STATUS[status]}`);
