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

export async function encryptOrder(contract: Address, user: Address, isLong: boolean, sizeUnits: bigint) {
  const zama = await getZama();
  const res = await zama.encryptValues({
    values: [
      { type: 'ebool', value: isLong },
      { type: 'euint64', value: sizeUnits },
    ],
    contractAddress: contract,
    userAddress: user,
  });
  const [isLongHandle, sizeHandle] = res.encryptedValues;
  return { isLongHandle: isLongHandle as Hex, sizeHandle: sizeHandle as Hex, inputProof: res.inputProof as Hex };
}

const ZERO = /^0x0+$/;

/** Decrypts several private values with one wallet signature. Uninitialised handles are skipped. */
export async function decryptPrivate(
  wallet: WalletClient,
  contract: Address,
  handles: Hex[],
): Promise<Map<Hex, bigint | boolean>> {
  if (!wallet.account) throw new Error('Connect a wallet first.');
  const wanted = handles.filter((h) => !ZERO.test(h));
  const out = new Map<Hex, bigint | boolean>();
  if (wanted.length === 0) return out;

  const zama = await getZama();
  const transportKeyPair = await zama.generateTransportKeyPair();
  const signedPermit = await zama.signLegacyDecryptionPermit({
    contractAddresses: [contract],
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 24 * 60 * 60,
    signerAddress: wallet.account.address,
    signer: wallet,
    transportKeyPair,
  });
  const values = await zama.decryptValues({ encryptedValues: wanted, contractAddress: contract, transportKeyPair, signedPermit });
  wanted.forEach((h, i) => {
    const v = values[i]?.value;
    if (typeof v === 'boolean') out.set(h, v);
    else if (typeof v === 'bigint') out.set(h, v);
    else if (typeof v === 'number') out.set(h, BigInt(v));
  });
  return out;
}

/** Asks the Zama network to decrypt a value the contract made public, with a proof the contract verifies. */
export async function decryptPublicWithProof(handle: Hex) {
  const zama = await getZama();
  const res = await zama.decryptPublicValuesWithSignatures({ encryptedValues: [handle] });
  return {
    value: Number(res.clearValues[0]?.value),
    abiEncodedCleartexts: res.checkSignaturesArgs.abiEncodedCleartexts as Hex,
    decryptionProof: res.checkSignaturesArgs.decryptionProof as Hex,
  };
}
