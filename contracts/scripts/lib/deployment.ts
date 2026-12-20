import { readFileSync } from 'node:fs';

import { type Address, getAddress } from 'viem';

/** Reads addresses Hardhat Ignition recorded for a chain. */
export function deployedAddress(chainId: number, key: string): Address {
  const file = new URL(`../../ignition/deployments/chain-${chainId}/deployed_addresses.json`, import.meta.url);
  const all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
  const value = all[key];
  if (!value) throw new Error(`No "${key}" in ${file.pathname}. Deploy first.`);
  return getAddress(value);
}
