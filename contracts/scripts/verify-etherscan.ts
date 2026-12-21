// Verifies the live v3 contracts on BscScan (testnet) by sending Etherscan the exact compiler input
// Ignition recorded at deploy time, so the bytecode always matches.
// Run: npx hardhat run scripts/verify-etherscan.ts   (asks for the keystore password once)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import hre from 'hardhat';
import { type Abi, encodeAbiParameters } from 'viem';

const CHAIN_ID = 97;
const API = `https://api.etherscan.io/v2/api?chainid=${CHAIN_ID}`;
// File names contain '#', so build plain paths rather than URLs.
const dir = fileURLToPath(new URL('../ignition/deployments/chain-97/', import.meta.url));

const TOKEN = '0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5';
const CHAINLINK_ADAPTER = '0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273';
const DEMO_ORACLE = '0x5f3d0797440606D2a24781d7d4647551eC2C7C16';

const targets = [
  { key: 'BlindDeskV3Module#DemoDesk', address: '0x5b2aCaA1AC4d6e78a7EEeE238663661aa0E34F73', args: [DEMO_ORACLE, TOKEN, 8000, 600n, 3600n] },
  { key: 'BlindDeskV3Module#LiveDesk', address: '0x7F4bDD6c3D4c913f4b058f75f72b4280BDE121A1', args: [CHAINLINK_ADAPTER, TOKEN, 8000, 10_800n, 3600n] },
  { key: 'BlindDeskV3Module#MockPriceOracle', address: DEMO_ORACLE, args: [10_000_000_000_000n] },
  { key: 'BlindDeskV3Module#TestConfidentialDollar', address: TOKEN, args: [1_000_000_000_000n] },
  { key: 'BlindDeskV3Module#ChainlinkPriceOracle', address: CHAINLINK_ADAPTER, args: ['0x5741306c21795FdCBb9b265Ea0255F499DFe515C'] },
];

const configured = (hre.config as { verify?: { etherscan?: { apiKey?: { get: () => Promise<string> } } } }).verify?.etherscan
  ?.apiKey;
const apiKey = process.env.ETHERSCAN_API_KEY ?? (configured ? await configured.get() : undefined);
if (!apiKey) throw new Error('No ETHERSCAN_API_KEY: run `npx hardhat keystore set ETHERSCAN_API_KEY` first.');

const read = (path: string) => JSON.parse(readFileSync(join(dir, path), 'utf8'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (const t of targets) {
  const artifact = read(`artifacts/${t.key}.json`);
  const buildInfo = read(`build-info/${artifact.buildInfoId}.json`);
  const ctor = (artifact.abi as Abi).find((x) => x.type === 'constructor') as { inputs: readonly { type: string }[] } | undefined;
  const encodedArgs = ctor ? encodeAbiParameters(ctor.inputs as never, t.args as never).slice(2) : '';

  const body = new URLSearchParams({
    apikey: apiKey,
    module: 'contract',
    action: 'verifysourcecode',
    codeformat: 'solidity-standard-json-input',
    sourceCode: JSON.stringify(buildInfo.input),
    contractaddress: t.address,
    contractname: `${artifact.inputSourceName}:${artifact.contractName}`,
    compilerversion: `v${buildInfo.solcLongVersion}`,
    constructorArguements: encodedArgs,
  });
  const submit = (await (await fetch(API, { method: 'POST', body })).json()) as { status: string; result: string };
  if (submit.status !== '1') {
    console.log(`${artifact.contractName} ${t.address}: ${submit.result}`);
    continue;
  }
  console.log(`${artifact.contractName} ${t.address}: submitted (guid ${submit.result})`);
  let last = '';
  for (let i = 0; i < 40; i++) {
    await sleep(6000);
    const status = (await (
      await fetch(`${API}&module=contract&action=checkverifystatus&guid=${submit.result}&apikey=${apiKey}`)
    ).json()) as { status: string; message: string; result: string };
    const line = `${status.status} ${status.message}: ${status.result}`;
    if (line !== last) console.log(`  ${line}`);
    last = line;
    if (!/Pending/i.test(status.result)) break;
  }
}
console.log('\nDone. Check https://testnet.bscscan.com/address/<address>#code');
