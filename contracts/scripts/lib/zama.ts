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
