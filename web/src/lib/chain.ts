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

export type WalletOption = { id: string; name: string; icon?: string; provider: EIP1193Provider };

type AnnounceEvent = CustomEvent<{
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: EIP1193Provider;
}>;

/** Lists installed browser wallets (EIP-6963), so the user picks one instead of whichever grabbed window.ethereum. */
export function discoverWallets(waitMs = 400): Promise<WalletOption[]> {
  return new Promise((resolve) => {
    const found = new Map<string, WalletOption>();
    const onAnnounce = (event: Event) => {
      const { info, provider } = (event as AnnounceEvent).detail;
      found.set(info.rdns || info.uuid, { id: info.rdns || info.uuid, name: info.name, icon: info.icon, provider });
    };
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    setTimeout(() => {
      window.removeEventListener('eip6963:announceProvider', onAnnounce);
      if (found.size === 0 && window.ethereum) {
        found.set('injected', { id: 'injected', name: 'Browser wallet', provider: window.ethereum });
      }
      resolve([...found.values()]);
    }, waitMs);
  });
}

export async function connectWallet(provider: EIP1193Provider): Promise<WalletClient> {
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
