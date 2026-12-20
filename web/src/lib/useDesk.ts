import { useCallback, useEffect, useState } from 'react';
import type { Address, Hash, Hex, WalletClient } from 'viem';

import { blindDeskAbi, mockOracleAbi, priceOracleAbi } from '../abi';
import type { DeskConfig } from '../config';
import { ensureWalletReady, publicClient, waitFor } from './chain';
import { decryptPrivate, decryptPublicWithProof, encryptOrder } from './zamaLazy';

export const STATUS = ['None', 'Active', 'Passed', 'Failed'] as const;
export type Status = (typeof STATUS)[number];
export const OUTCOME = ['Still active', 'Passed', 'Breached'] as const;

export type Tier = {
  startBalance: bigint;
  profitTarget: bigint;
  maxLoss: bigint;
  maxPositionSize: bigint;
};

export type AccountView = {
  status: Status;
  tierId: number;
  startedAt: bigint;
  entryPrice: bigint;
  positionUpdates: bigint;
  lastCheckAt: bigint;
  checkPending: boolean;
};

export type Handles = { cash: Hex; isLong: Hex; size: Hex; lastEquity: Hex; pendingOutcome: Hex };

export type Revealed = {
  /** Handles the values were decrypted from; a value is stale once its handle changes. */
  from: Handles;
  cash?: bigint;
  isLong?: boolean;
  size?: bigint;
  equity?: bigint;
};

const ACTION_NAMES: Record<string, string> = {
  openChallenge: 'open challenge',
  setPosition: 'sealed order',
  markEquity: 'update equity',
  requestCheck: 'request rule check',
  settleCheck: 'record verified result',
  setPrice: 'set simulated price',
};

export type Activity = { label: string; hash?: Hash; at: number; tone: 'info' | 'good' | 'bad' };

export function useDesk(cfg: DeskConfig, wallet: WalletClient | null) {
  const me = wallet?.account?.address as Address | undefined;
  const [tier, setTier] = useState<Tier | null>(null);
  const [price, setPrice] = useState<{ price: bigint; publishTime: bigint } | null>(null);
  const [account, setAccount] = useState<AccountView | null>(null);
  const [handles, setHandles] = useState<Handles | null>(null);
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  const [lastOutcome, setLastOutcome] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);

  const log = useCallback((a: Omit<Activity, 'at'>) => setActivity((xs) => [{ ...a, at: Date.now() }, ...xs].slice(0, 12)), []);

  const refresh = useCallback(async () => {
    const [p, publishTime] = await publicClient.readContract({ address: cfg.oracle, abi: priceOracleAbi, functionName: 'latestPrice' });
    setPrice({ price: p, publishTime });

    let tierId = 0;
    if (me) {
      const a = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getAccount', args: [me] });
      const view: AccountView = {
        status: STATUS[a[0]] ?? 'None',
        tierId: a[1],
        startedAt: a[2],
        entryPrice: a[3],
        positionUpdates: a[4],
        lastCheckAt: a[5],
        checkPending: a[6],
      };
      setAccount(view);
      tierId = view.status === 'None' ? 0 : view.tierId;
      const h = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getEncryptedState', args: [me] });
      setHandles({ cash: h[0], isLong: h[1], size: h[2], lastEquity: h[3], pendingOutcome: h[4] });
    } else {
      setAccount(null);
      setHandles(null);
    }
    const t = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getTier', args: [tierId] });
    setTier({ startBalance: t.startBalance, profitTarget: t.profitTarget, maxLoss: t.maxLoss, maxPositionSize: t.maxPositionSize });
  }, [cfg, me]);

  useEffect(() => {
    setRevealed(null);
    setLastOutcome(null);
    setActivity([]);
    setError(null);
    refresh().catch((e) => setError(readable(e)));
    // Poll for price/status changes, but not while the tab is in the background (saves phone battery).
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') refresh().catch(() => {});
    }, 20_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  /** Runs one user action with a busy label and readable errors. */
  const run = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setBusy(label);
      setError(null);
      try {
        await fn();
        await refresh();
      } catch (e) {
        const msg = readable(e);
        setError(msg);
        log({ label: `${label} failed: ${msg}`, tone: 'bad' });
      } finally {
        setBusy(null);
      }
    },
    [refresh, log],
  );

  const write = useCallback(
    async (functionName: string, args: readonly unknown[], label: string, address: Address = cfg.desk, abi: unknown = blindDeskAbi) => {
      if (!wallet?.account) throw new Error('Connect a wallet first.');
      await ensureWalletReady(wallet.account.address);
      const call = {
        address,
        abi: abi as typeof blindDeskAbi,
        functionName: functionName as never,
        args: args as never,
        account: wallet.account,
      };
      // Dry-run first: if the contract would refuse, show its reason instead of a wallet gas error.
      await publicClient.simulateContract(call);
      const estimate = await publicClient.estimateContractGas(call);
      setBusy(`Confirm in your wallet: ${ACTION_NAMES[functionName] ?? functionName}`);
      const hash = await wallet.writeContract({ ...call, chain: wallet.chain, gas: (estimate * 13n) / 10n + 50_000n });
      setBusy(`Waiting for BNB Chain to confirm: ${ACTION_NAMES[functionName] ?? functionName}`);
      await waitFor(hash);
      log({ label, hash, tone: 'info' });
      return hash;
    },
    [wallet, cfg.desk, log],
  );

  /** On the demo desk the simulated price goes stale after 10 minutes; refresh it before acting. */
  const freshenDemoPrice = useCallback(async () => {
    if (!cfg.simulatedPrice) return;
    const [current, publishTime] = await publicClient.readContract({ address: cfg.oracle, abi: priceOracleAbi, functionName: 'latestPrice' });
    const maxAge = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'maxPriceAge' });
    const block = await publicClient.getBlock();
    if (publishTime + maxAge > block.timestamp + 60n) return;
    setBusy('Refreshing the simulated price first');
    await write('setPrice', [current], 'Simulated price refreshed', cfg.oracle, mockOracleAbi);
  }, [cfg, write]);

  const openChallenge = () => run('Opening challenge', async () => {
    await freshenDemoPrice();
    await write('openChallenge', [0], 'Challenge opened');
    setLastOutcome(null);
    setRevealed(null);
  });

  const placeOrder = (isLong: boolean, sizeUnits: bigint, label: string) =>
    run(label === 'decoy' ? 'Sending decoy' : 'Sealing order', async () => {
      if (!me) throw new Error('Connect a wallet first.');
      await freshenDemoPrice();
      setBusy('Encrypting on your device');
      const enc = await encryptOrder(cfg.desk, me, isLong, sizeUnits);
      setBusy('Waiting for your wallet');
      await write('setPosition', [enc.isLongHandle, enc.sizeHandle, enc.inputProof], label === 'decoy' ? 'Sealed update sent' : 'Sealed order sent');
    });

  const reveal = () => run('Revealing your numbers', async () => {
    if (!wallet || !handles) throw new Error('Connect a wallet first.');
    if (account?.status === 'Active') {
      await freshenDemoPrice();
      setBusy('Updating equity at the current price');
      await write('markEquity', [], 'Equity marked');
    }
    const h = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getEncryptedState', args: [me!] });
    const fresh: Handles = { cash: h[0], isLong: h[1], size: h[2], lastEquity: h[3], pendingOutcome: h[4] };
    setBusy('Sign the permit in your wallet');
    const values = await decryptPrivate(wallet, cfg.desk, [fresh.cash, fresh.isLong, fresh.size, fresh.lastEquity]);
    setRevealed({
      from: fresh,
      cash: values.get(fresh.cash) as bigint | undefined,
      isLong: values.get(fresh.isLong) as boolean | undefined,
      size: values.get(fresh.size) as bigint | undefined,
      equity: values.get(fresh.lastEquity) as bigint | undefined,
    });
    log({ label: 'Revealed to you only', tone: 'good' });
  });

  const settle = async () => {
    const h = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getEncryptedState', args: [me!] });
    setBusy('Zama network decrypting the outcome');
    const res = await decryptPublicWithProof(h[4]);
    setBusy('Verifying the proof on-chain');
    await write('settleCheck', [me!, res.abiEncodedCleartexts, res.decryptionProof], `Outcome verified: ${OUTCOME[res.value] ?? res.value}`);
    setLastOutcome(res.value);
    log({ label: `Rule check: ${OUTCOME[res.value] ?? res.value}`, tone: res.value === 2 ? 'bad' : res.value === 1 ? 'good' : 'info' });
  };

  const checkRules = () => run('Checking rules', async () => {
    if (!me) throw new Error('Connect a wallet first.');
    if (!account?.checkPending) {
      await freshenDemoPrice();
      await write('requestCheck', [me], 'Rule check requested');
    }
    await settle();
  });

  const movePrice = (bps: number) => run('Moving the simulated price', async () => {
    if (!price) return;
    const next = (price.price * BigInt(10_000 + bps)) / 10_000n;
    await write('setPrice', [next], `Simulated price ${bps > 0 ? '+' : ''}${bps / 100}%`, cfg.oracle, mockOracleAbi);
  });

  const refreshPrice = () => run('Refreshing the simulated price', async () => {
    if (!price) return;
    await write('setPrice', [price.price], 'Simulated price refreshed', cfg.oracle, mockOracleAbi);
  });

  const revealedIsCurrent =
    revealed !== null && handles !== null && revealed.from.cash === handles.cash && revealed.from.lastEquity === handles.lastEquity;

  return {
    me,
    tier,
    price,
    account,
    handles,
    revealed: revealedIsCurrent ? revealed : null,
    lastOutcome,
    busy,
    error,
    activity,
    actions: { openChallenge, placeOrder, reveal, checkRules, movePrice, refreshPrice, refresh: () => run('Refreshing', async () => {}) },
  };
}

export function readable(e: unknown): string {
  console.error('[Blind Desk]', e);
  const err = e as { shortMessage?: string; message?: string; code?: number; cause?: unknown };
  const full = collectText(e);
  const code = err?.code ?? (err?.cause as { code?: number } | undefined)?.code;

  if (code === 4100 || /not been authorized/i.test(full)) {
    return "Your wallet blocked this request: this site isn't allowed to use that account on BNB Smart Chain Testnet. Open your wallet, check this site is connected with BNB Smart Chain Testnet allowed, then try again.";
  }
  if (/User rejected|denied transaction|user denied/i.test(full)) return 'You cancelled the request in your wallet.';
  if (/StalePrice/.test(full)) return 'The price feed is older than this desk accepts. On the live desk, wait for the next Chainlink update; on the demo desk, press Refresh.';
  if (/ChallengeNotActive/.test(full)) return 'That needs an active challenge. Start a new one first.';
  if (/ChallengeAlreadyActive/.test(full)) return 'You already have an active challenge on this desk.';
  if (/CheckCooldown/.test(full)) return 'Someone checked this account recently. Only the trader can check again within the hour.';
  if (/CheckAlreadyPending/.test(full)) return 'A rule check is already waiting to be settled. Press "Finish pending check".';
  if (/TierInactive/.test(full)) return 'This challenge tier is closed to new traders.';
  if (/insufficient funds/i.test(full)) return 'Your wallet needs a little tBNB for gas. Get some from the BNB testnet faucet.';
  return (err?.shortMessage ?? err?.message ?? String(e)).split('\n')[0];
}

function collectText(e: unknown, depth = 0): string {
  if (!e || depth > 6) return '';
  if (typeof e === 'string') return e;
  const o = e as { message?: string; shortMessage?: string; details?: string; data?: { errorName?: string }; cause?: unknown };
  return [o.message, o.shortMessage, o.details, o.data?.errorName, collectText(o.cause, depth + 1)].filter(Boolean).join(' ');
}
