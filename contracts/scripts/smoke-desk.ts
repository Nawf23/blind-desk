// End-to-end check of Blind Desk (newest deployment) on BSC testnet using Zama's real network (demo desk).
// Run: npx hardhat run --network bscTestnet scripts/smoke-desk.ts
import { network } from 'hardhat';

import { TOKEN_ADDRESS, firstDeployed } from './lib/deployment.js';
import { createZamaClient, userDecrypt, withRetry } from './lib/zama.js';

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const px = (n: number) => BigInt(Math.round(n * 100_000_000));
const fmtUsd = (v: bigint) => `$${(Number(v) / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const STATUS = ['None', 'Active', 'Passed', 'Failed'];
const OUTCOME = ['active', 'PASSED', 'BREACHED'];

const { viem } = await network.create();
const [wallet] = await viem.getWalletClients();
const publicClient = await viem.getPublicClient();
const chainId = await publicClient.getChainId();
const me = wallet.account.address;

const deskAddress = firstDeployed(chainId, ['BlindDeskV4Module#DemoDesk', 'BlindDeskV3Module#DemoDesk']);
const desk = await viem.getContractAt('BlindDesk', deskAddress);
const oracle = await viem.getContractAt(
  'MockPriceOracle',
  firstDeployed(chainId, ['BlindDeskV4Module#MockPriceOracle', 'BlindDeskV3Module#MockPriceOracle']),
);
const tokenAddress = TOKEN_ADDRESS;
const token = await viem.getContractAt('TestConfidentialDollar', tokenAddress);

async function send(label: string, hash: `0x${string}`) {
  process.stdout.write(`  ${label} ... `);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${label} failed: ${hash}`);
  console.log(`ok https://testnet.bscscan.com/tx/${hash}`);
}

process.stdout.write('Loading Zama encryption ... ');
const zama = await createZamaClient(publicClient);
console.log('ok');
const privately = async (contract: `0x${string}`, handle: `0x${string}`) =>
  BigInt(String(await withRetry('private decryption', () => userDecrypt(zama, wallet, contract, handle))));

console.log(`\nDemo desk ${deskAddress}, trader ${me}\n`);

console.log('1. Fresh simulated price: BTC = $100,000');
await send('setPrice', await oracle.write.setPrice([px(100_000)]));

let [status, , , , , , checkPending] = await desk.read.getAccount([me]);
if (STATUS[status] !== 'Active') {
  console.log('2. Pay the $100 fee in confidential dollars and open a challenge');
  // The firm's deployer received the initial supply; other wallets use the faucet.
  await send('allow the desk to collect the fee', await token.write.setOperator([deskAddress, 2_000_000_000]));
  await send('openChallenge', await desk.write.openChallenge([0]));
} else {
  console.log('2. Challenge already active, reusing it');
}
if (checkPending) console.log('   (a check is pending from an earlier run; it will be settled below)');

console.log('3. Sealed order: LONG $20,000 (keep = false)');
const enc = await withRetry('encryption', () =>
  zama.encryptValues({
    values: [
      { type: 'ebool', value: true },
      { type: 'euint64', value: usd(20_000) },
      { type: 'ebool', value: false },
    ],
    contractAddress: deskAddress,
    userAddress: me,
  }),
);
await send('setPosition', await desk.write.setPosition([enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof]));

console.log('4. Decoy update that keeps the position (keep = true)');
const decoy = await withRetry('encryption', () =>
  zama.encryptValues({
    values: [
      { type: 'ebool', value: false },
      { type: 'euint64', value: 0n },
      { type: 'ebool', value: true },
    ],
    contractAddress: deskAddress,
    userAddress: me,
  }),
);
await send('setPosition (decoy)', await desk.write.setPosition([decoy.encryptedValues[0], decoy.encryptedValues[1], decoy.encryptedValues[2], decoy.inputProof]));

console.log('5. Price +5.5%: BTC = $105,500');
await send('setPrice', await oracle.write.setPrice([px(105_500)]));
await send('markEquity', await desk.write.markEquity());
const [, , , lastEquity] = await desk.read.getEncryptedState([me]);
console.log(`  your equity (private): ${fmtUsd(await privately(deskAddress, lastEquity))}`);
// v4: anyone can record equity towards the drawdown rule; here the trader does it themselves.
await send('touch', await desk.write.touch([me]));
const lowEquity = await desk.read.getLowEquity([me]);
console.log(`  lowest equity recorded (private): ${fmtUsd(await privately(deskAddress, lowEquity))}`);

console.log('6. Rule check, verified decryption, encrypted payout');
[, , , , , , checkPending] = await desk.read.getAccount([me]);
if (!checkPending) await send('requestCheck', await desk.write.requestCheck([me]));
const [, , , , pendingOutcome] = await desk.read.getEncryptedState([me]);
const res = await withRetry('public decryption', () => zama.decryptPublicValuesWithSignatures({ encryptedValues: [pendingOutcome] }));
console.log(`  outcome = ${OUTCOME[Number(res.clearValues[0]?.value)]}`);
await send(
  'settleCheck',
  await desk.write.settleCheck([me, res.checkSignaturesArgs.abiEncodedCleartexts, res.checkSignaturesArgs.decryptionProof]),
);

[status] = await desk.read.getAccount([me]);
console.log(`\nChallenge status: ${STATUS[status]}`);
if (STATUS[status] === 'Passed') {
  const payout = await desk.read.getPayout([me]);
  const paid = await privately(deskAddress, payout);
  console.log(`Your payout (private, encrypted on-chain): ${fmtUsd(paid)}`);
  if (paid === 0n) throw new Error('Passed, but the payout was $0: the demo desk vault is short of test dollars.');
}

// Zama's encryption workers keep Node running, so exit explicitly once everything is done.
process.exit(0);
