import {
  type Address,
  type EIP1193Provider,
  type Hash,
  type WalletClient,
  createPublicClient,
  createWalletClient,
  custom,
  http,
} from 'viem';
import { bscTestnet } from 'viem/chains';

import { CHAIN_ID, RPC_URL } from '../config';

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export const publicClient = createPublicClient({ chain: bscTestnet, transport: http(RPC_URL) });

export function hasInjectedWallet(): boolean {
  return typeof window !== 'undefined' && window.ethereum !== undefined;
}

export async function connectWallet(): Promise<WalletClient> {
  const provider = window.ethereum;
  if (!provider) throw new Error('No browser wallet found. Install MetaMask or Rabby, then reload this page.');

  const [account] = (await provider.request({ method: 'eth_requestAccounts' })) as Address[];
  if (!account) throw new Error('The wallet did not share an account.');

  await ensureBscTestnet(provider);
  return createWalletClient({ account, chain: bscTestnet, transport: custom(provider) });
}

async function ensureBscTestnet(provider: EIP1193Provider) {
  const hexId = `0x${CHAIN_ID.toString(16)}` as const;
  const current = (await provider.request({ method: 'eth_chainId' })) as string;
  if (current?.toLowerCase() === hexId) return;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] });
  } catch (err) {
    // 4902: the wallet doesn't know the chain yet.
    if ((err as { code?: number }).code !== 4902) throw err;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: hexId,
          chainName: 'BNB Smart Chain Testnet',
          nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
          rpcUrls: [RPC_URL],
          blockExplorerUrls: ['https://testnet.bscscan.com'],
        },
      ],
    });
  }
}

export async function waitFor(hash: Hash) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('The transaction was reverted on-chain.');
  return receipt;
}
