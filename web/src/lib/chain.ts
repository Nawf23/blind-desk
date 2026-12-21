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

let activeProvider: EIP1193Provider | null = null;

export async function connectWallet(provider: EIP1193Provider): Promise<WalletClient> {
  const [account] = (await provider.request({ method: 'eth_requestAccounts' })) as Address[];
  if (!account) throw new Error('The wallet did not share an account.');

  await ensureBscTestnet(provider);
  activeProvider = provider;
  return walletFor(provider, account);
}

export function walletFor(provider: EIP1193Provider, account: Address): WalletClient {
  return createWalletClient({ account, chain: bscTestnet, transport: custom(provider) });
}

/** Calls back when the user switches or disconnects accounts in their wallet. Returns an unsubscribe function. */
export function watchAccounts(provider: EIP1193Provider, onChange: (account: Address | null) => void) {
  const handler = (accounts: unknown) => {
    const [next] = (accounts as Address[] | undefined) ?? [];
    onChange(next ?? null);
  };
  provider.on?.('accountsChanged', handler as never);
  return () => provider.removeListener?.('accountsChanged', handler as never);
}

/**
 * Makes sure the wallet still lets this site use `account` on BSC testnet before a transaction.
 * Some wallets (recent MetaMask) grant permission per site AND per network; if it's missing they
 * reject with code 4100, so we ask again.
 */
export async function ensureWalletReady(account: Address) {
  const provider = activeProvider;
  if (!provider) throw new Error('Connect a wallet first.');

  let accounts = ((await provider.request({ method: 'eth_accounts' })) as string[]).map((a) => a.toLowerCase());
  if (!accounts.includes(account.toLowerCase())) {
    try {
      await provider.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    } catch (err) {
      if ((err as { code?: number }).code !== -32601) throw err; // method not supported: fall through
    }
    accounts = ((await provider.request({ method: 'eth_requestAccounts' })) as string[]).map((a) => a.toLowerCase());
    if (!accounts.includes(account.toLowerCase())) {
      throw new Error(`Your wallet switched to another account. Switch back to ${account} or reconnect.`);
    }
  }
  await ensureBscTestnet(provider);
}

async function ensureBscTestnet(provider: EIP1193Provider) {
  const hexId = `0x${CHAIN_ID.toString(16)}` as const;
  const current = (await provider.request({ method: 'eth_chainId' })) as string;
  if (current?.toLowerCase() === hexId) return;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] });
  } catch (err) {
    if (!isUnknownChain(err)) throw err;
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

// The wallet doesn't know the chain yet. MetaMask says so with code 4902; Rabby and some
// others wrap it (-32603 with data.originalError.code 4902) or only say it in the message.
function isUnknownChain(err: unknown): boolean {
  const e = err as { code?: number; message?: string; data?: { originalError?: { code?: number } } };
  if (e?.code === 4902 || e?.data?.originalError?.code === 4902) return true;
  return /unrecognized chain|unknown chain|chain .*not (been )?added|try adding the chain/i.test(e?.message ?? '');
}

export async function waitFor(hash: Hash) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('The transaction was reverted on-chain.');
  return receipt;
}
