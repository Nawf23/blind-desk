// Thin wrapper around Zama's SDK for live networks (the Hardhat plugin only supports local networks).
// The website uses the same SDK calls.
import { bscTestnet, sepolia as fhevmSepolia } from '@fhevm/sdk/chains';
import { createFhevmClient, hasFhevmRuntimeConfig, initFhevmRuntime, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { type Address, type Hex, type PublicClient, type WalletClient, createPublicClient, http } from 'viem';
import { sepolia as viemSepolia } from 'viem/chains';

// BSC testnet uses Zama's shared testnet network, whose key registry lives on Ethereum Sepolia.
// The SDK reads it there to verify the encryption key it downloads is genuine.
const SEPOLIA_RPC_URL = process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';

export async function createZamaClient(publicClient: PublicClient) {
  if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
  await initFhevmRuntime();
  const sepoliaClient = createPublicClient({ chain: viemSepolia, transport: http(SEPOLIA_RPC_URL) });
  return createFhevmClient({
    publicClient,
    chain: bscTestnet,
    options: { keyVerification: { chain: fhevmSepolia, client: sepoliaClient } },
  });
}

export type ZamaClient = Awaited<ReturnType<typeof createZamaClient>>;

/** Retry network-heavy steps (the first encryption downloads Zama's large public key). */
export async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      const wait = 3000 * i;
      console.log(`\n  ${label} failed (${(err as Error).message}); retrying in ${wait / 1000}s [${i}/${attempts - 1}]`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** Decrypt a value only `wallet` is allowed to read. The wallet signs a short-lived permit. */
export async function userDecrypt(
  client: ZamaClient,
  wallet: WalletClient,
  contractAddress: Address,
  handle: Hex,
): Promise<unknown> {
  if (!wallet.account) throw new Error('wallet client has no account');
  const transportKeyPair = await client.generateTransportKeyPair();
  const signedPermit = await client.signLegacyDecryptionPermit({
    contractAddresses: [contractAddress],
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 24 * 60 * 60,
    signerAddress: wallet.account.address,
    signer: wallet,
    transportKeyPair,
  });
  const values = await client.decryptValues({
    encryptedValues: [handle],
    contractAddress,
    transportKeyPair,
    signedPermit,
  });
  return values[0]?.value;
}
