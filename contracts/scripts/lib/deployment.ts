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

/** The address recorded under the first key that exists (lets scripts follow the newest deployment). */
export function firstDeployed(chainId: number, keys: string[]): Address {
  for (const key of keys) {
    try {
      return deployedAddress(chainId, key);
    } catch {
      // try the next one
    }
  }
  throw new Error(`None of ${keys.join(', ')} is deployed on chain ${chainId}. Deploy first.`);
}

export const TOKEN_ADDRESS = '0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5' as const;
