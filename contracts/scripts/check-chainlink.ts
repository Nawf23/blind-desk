// Reads a Chainlink feed on the selected network and reports how fresh it is.
// Run: npx hardhat run --network bscTestnet scripts/check-chainlink.ts
// Optional: FEED=0x... to check another address.
import { network } from 'hardhat';
import { getAddress, parseAbi } from 'viem';

const FEED = getAddress(process.env.FEED ?? '0x5741306c21795FdCBb9b265Ea0255F499DFe515C');
const abi = parseAbi([
  'function decimals() view returns (uint8)',
  'function description() view returns (string)',
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
]);

const { viem } = await network.create();
const client = await viem.getPublicClient();

const code = await client.getCode({ address: FEED });
if (!code || code === '0x') {
  console.log(`No contract at ${FEED} on this network.`);
  process.exit(1);
}
const [decimals, description, round] = await Promise.all([
  client.readContract({ address: FEED, abi, functionName: 'decimals' }),
  client.readContract({ address: FEED, abi, functionName: 'description' }),
  client.readContract({ address: FEED, abi, functionName: 'latestRoundData' }),
]);
const answer = Number(round[1]) / 10 ** decimals;
const ageSec = Math.floor(Date.now() / 1000) - Number(round[3]);
console.log(`Feed:        ${FEED}`);
console.log(`Description: ${description}`);
console.log(`Price:       $${answer.toLocaleString('en-US')}`);
console.log(`Updated:     ${new Date(Number(round[3]) * 1000).toISOString()} (${Math.round(ageSec / 60)} min ago)`);
