// Zama's SDK in the browser. Encryption happens on the user's device; decryption of private values
// needs a short-lived permit the user signs with their wallet.
import { bscTestnet as fhevmBscTestnet, sepolia as fhevmSepolia } from '@fhevm/sdk/chains';
import { createFhevmClient, hasFhevmRuntimeConfig, initFhevmRuntime, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { type Address, type Hex, type WalletClient, createPublicClient, http } from 'viem';
import { sepolia as viemSepolia } from 'viem/chains';

import { SEPOLIA_RPC_URL } from '../config';
import { publicClient } from './chain';

async function create() {
  if (!hasFhevmRuntimeConfig()) {
    // Embedded, single-threaded WASM: no special server headers needed, works on static hosting.
    setFhevmRuntimeConfig({ singleThread: true, wasmAssetLoadMode: 'embedded-base64' });
  }
  await initFhevmRuntime();
  // BSC testnet uses Zama's shared testnet; its key registry lives on Ethereum Sepolia.
  const sepoliaClient = createPublicClient({ chain: viemSepolia, transport: http(SEPOLIA_RPC_URL) });
  const client = createFhevmClient({
    publicClient,
    chain: fhevmBscTestnet,
    options: { keyVerification: { chain: fhevmSepolia, client: sepoliaClient } },
  });
  // Download and cache Zama's public key (~5 MB) now, so the first order isn't slow.
  await client.fetchFheEncryptionKeyBytes();
  return client;
}

export type ZamaClient = Awaited<ReturnType<typeof create>>;

let pending: Promise<ZamaClient> | undefined;

/** Starts (once) and returns the Zama client. Call early to warm it up. */
export function getZama(): Promise<ZamaClient> {
  if (!pending) {
    pending = create().catch((err) => {
      pending = undefined; // allow a retry
      throw err;
    });
  }
  return pending;
}

/** Encrypts an order on this device: direction, size and the "keep my position" decoy flag, with one proof. */
export async function encryptOrder(contract: Address, user: Address, isLong: boolean, sizeUnits: bigint, keep: boolean) {
  const zama = await getZama();
  const res = await zama.encryptValues({
    values: [
      { type: 'ebool', value: isLong },
      { type: 'euint64', value: sizeUnits },
      { type: 'ebool', value: keep },
    ],
    contractAddress: contract,
    userAddress: user,
  });
  const [isLongHandle, sizeHandle, keepHandle] = res.encryptedValues;
  return {
    isLongHandle: isLongHandle as Hex,
    sizeHandle: sizeHandle as Hex,
    keepHandle: keepHandle as Hex,
    inputProof: res.inputProof as Hex,
  };
}

const ZERO = /^0x0+$/;

/**
 * Zama's network can take a few seconds to see a value that was just written on-chain, and testnet
 * requests sometimes time out. Retry a few times with a growing pause before giving up.
 */
async function withRetry<T>(fn: () => Promise<T>, tries = 5, firstPauseMs = 2000): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (/User rejected|denied/i.test(String((err as Error)?.message ?? err))) throw err;
      await new Promise((r) => setTimeout(r, firstPauseMs * (i + 1)));
    }
  }
  throw last;
}

/**
 * Decrypts private values from one or more contracts with a single wallet signature.
 * Uninitialised handles are skipped.
 */
export async function decryptPrivate(
  wallet: WalletClient,
  items: { handle: Hex; contract: Address }[],
): Promise<Map<Hex, bigint | boolean>> {
  if (!wallet.account) throw new Error('Connect a wallet first.');
  const wanted = items.filter((i) => !ZERO.test(i.handle));
  const out = new Map<Hex, bigint | boolean>();
  if (wanted.length === 0) return out;

  const zama = await getZama();
  const contracts = [...new Set(wanted.map((i) => i.contract))];
  const transportKeyPair = await zama.generateTransportKeyPair();
  const signedPermit = await zama.signLegacyDecryptionPermit({
    contractAddresses: contracts,
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 24 * 60 * 60,
    signerAddress: wallet.account.address,
    signer: wallet,
    transportKeyPair,
  });
  const values = await withRetry(() =>
    zama.decryptValuesFromPairs({
      pairs: wanted.map((i) => ({ encryptedValue: i.handle, contractAddress: i.contract })),
      transportKeyPair,
      signedPermit,
    }),
  );
  wanted.forEach((item, i) => {
    const v = values[i]?.value;
    if (typeof v === 'boolean') out.set(item.handle, v);
    else if (typeof v === 'bigint') out.set(item.handle, v);
    else if (typeof v === 'number') out.set(item.handle, BigInt(v));
  });
  return out;
}

/** Asks the Zama network to decrypt a value the contract made public, with a proof the contract verifies. */
export async function decryptPublicWithProof(handle: Hex) {
  const zama = await getZama();
  const res = await withRetry(() => zama.decryptPublicValuesWithSignatures({ encryptedValues: [handle] }));
  return {
    value: Number(res.clearValues[0]?.value),
    abiEncodedCleartexts: res.checkSignaturesArgs.abiEncodedCleartexts as Hex,
    decryptionProof: res.checkSignaturesArgs.decryptionProof as Hex,
  };
}
