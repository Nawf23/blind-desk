import { useCallback, useEffect, useRef, useState } from 'react';
import { type Address, type Hash, type Hex, parseEventLogs, type WalletClient, zeroAddress } from 'viem';

import { blindDeskAbi, mockOracleAbi, tokenAbi } from '../abi';
import { type DeskConfig, TIER_ID, TOKEN } from '../config';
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
  fee: bigint;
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

export type Handles = {
  cash: Hex;
  isLong: Hex;
  size: Hex;
  lastEquity: Hex;
  lowEquity: Hex;
  pendingOutcome: Hex;
  payout: Hex;
  walletBalance: Hex;
};

export type TokenView = { isOperator: boolean; lastFaucetAt: bigint };

export type Revealed = {
  /** Handles the values were decrypted from; a value is stale once its handle changes. */
  from: Handles;
  /** Whether this challenge's fee was paid (private to the trader). */
  funded?: boolean;
  /** Set when equity could not be re-marked, so the numbers shown are from the last mark. */
  note?: string;
  cash?: bigint;
  isLong?: boolean;
  size?: bigint;
  equity?: bigint;
  /** Lowest equity the desk has recorded; the breach rule uses it. */
  lowEquity?: bigint;
  payout?: bigint;
  walletBalance?: bigint;
};

const ACTION_NAMES: Record<string, string> = {
  openChallenge: 'open challenge',
  setPosition: 'sealed order',
  markEquity: 'update equity',
  requestCheck: 'request rule check',
  settleCheck: 'record verified result',
  setPrice: 'set simulated price',
  setOperator: 'allow the desk to collect the fee',
  faucet: 'get 1,000 test dollars',
  endChallenge: 'end challenge',
};

export type OrderKind = 'order' | 'close' | 'decoy';

export type Activity = { label: string; hash?: Hash; at: number; tone: 'info' | 'good' | 'bad' };

export function useDesk(cfg: DeskConfig, wallet: WalletClient | null) {
  const me = wallet?.account?.address as Address | undefined;
  const [tier, setTier] = useState<Tier | null>(null);
  const [price, setPrice] = useState<{ price: bigint; publishTime: bigint } | null>(null);
  const [account, setAccount] = useState<AccountView | null>(null);
  const [handles, setHandles] = useState<Handles | null>(null);
  const [tokenView, setTokenView] = useState<TokenView | null>(null);
  /** Native tBNB balance, to warn a new wallet that it can't pay gas yet. */
  const [gasBalance, setGasBalance] = useState<bigint | null>(null);
  const [maxPriceAge, setMaxPriceAge] = useState<bigint | null>(null);
  // Polls can overlap with a refresh after a transaction; only the newest one may write state.
  const refreshSeq = useRef(0);
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  const [lastOutcome, setLastOutcome] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);

  const log = useCallback((a: Omit<Activity, 'at'>) => setActivity((xs) => [{ ...a, at: Date.now() }, ...xs].slice(0, 12)), []);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    const stale = () => seq !== refreshSeq.current;
    // The desk tells us the price it uses for this wallet. On the demo desk every tester has their own simulated
    // price (a wallet that hasn't connected sees the starting price); on the live desk everyone shares Chainlink's.
    const [[p, publishTime], age] = await Promise.all([
      publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'priceFor', args: [me ?? zeroAddress] }),
      publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'maxPriceAge' }),
    ]);
    if (stale()) return;
    setPrice({ price: p, publishTime });
    setMaxPriceAge(age);

    let tierId = TIER_ID;
    if (me) {
      const [a, h, [isOperator, lastFaucetAt, bnb]] = await Promise.all([
        publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getAccount', args: [me] }),
        readHandles(cfg, me),
        Promise.all([
          publicClient.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'isOperator', args: [me, cfg.desk] }),
          publicClient.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'lastFaucetAt', args: [me] }),
          publicClient.getBalance({ address: me }),
        ]),
      ]);
      if (stale()) return;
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
      // A running challenge keeps its own tier's rules; otherwise show the tier the site opens.
      tierId = view.status === 'Active' ? view.tierId : TIER_ID;
      setHandles(h);
      setTokenView({ isOperator, lastFaucetAt });
      setGasBalance(bnb);
    } else {
      setAccount(null);
      setHandles(null);
      setTokenView(null);
      setGasBalance(null);
    }
    const t = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getTier', args: [tierId] });
    if (stale()) return;
    setTier({
      startBalance: t.startBalance,
      profitTarget: t.profitTarget,
      maxLoss: t.maxLoss,
      maxPositionSize: t.maxPositionSize,
      fee: t.fee,
    });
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
      try {
        await waitFor(hash);
      } catch (err) {
        // Reverted after mining: re-run the call now to surface the contract's reason (e.g. a stale price).
        await publicClient.simulateContract(call);
        throw err;
      }
      log({ label, hash, tone: 'info' });
      return hash;
    },
    [wallet, cfg.desk, log],
  );

  /** On the demo desk your own simulated price goes stale after 10 minutes; refresh it before acting. */
  const freshenDemoPrice = useCallback(async () => {
    if (!cfg.simulatedPrice || !me) return;
    const [current, publishTime] = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'priceFor', args: [me] });
    const maxAge = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'maxPriceAge' });
    const block = await publicClient.getBlock();
    // Keep at least 5 minutes of freshness: a wallet confirmation can take a while, and the price must
    // still be fresh when the transaction is mined, not just when the button was clicked.
    if (publishTime + maxAge > block.timestamp + 300n) return;
    setBusy('Refreshing the simulated price first');
    await write('setPrice', [current], 'Your simulated price refreshed', cfg.oracle, mockOracleAbi);
  }, [cfg, me, write]);

  const claimTestDollars = () => run('Getting test dollars', async () => {
    await write('faucet', [], 'Received 1,000 test dollars (amount encrypted)', TOKEN, tokenAbi);
  });

  const openChallenge = () => run('Opening challenge', async () => {
    if (!me) throw new Error('Connect a wallet first.');
    await freshenDemoPrice();
    if (tier && tier.fee > 0n && !tokenView?.isOperator) {
      // Lets this desk collect the fee from your confidential balance for the next 30 days.
      const until = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
      await write('setOperator', [cfg.desk, until], 'Desk allowed to collect the fee', TOKEN, tokenAbi);
    }
    await write('openChallenge', [TIER_ID], tier && tier.fee > 0n ? 'Challenge opened, fee paid privately' : 'Challenge opened');
    setLastOutcome(null);
    setRevealed(null);
  });

  const placeOrder = (isLong: boolean, sizeUnits: bigint, kind: OrderKind) =>
    run(kind === 'decoy' ? 'Sending decoy' : 'Sealing order', async () => {
      if (!me) throw new Error('Connect a wallet first.');
      await freshenDemoPrice();
      setBusy('Encrypting on your device');
      // A decoy encrypts keep = true: the contract keeps your position, and on-chain it looks like any order.
      const enc = await encryptOrder(cfg.desk, me, isLong, sizeUnits, kind === 'decoy');
      await write(
        'setPosition',
        [enc.isLongHandle, enc.sizeHandle, enc.keepHandle, enc.inputProof],
        kind === 'decoy' ? 'Sealed update sent' : 'Sealed order sent',
      );
    });

  const reveal = () => run('Revealing your numbers', async () => {
    if (!wallet || !handles) throw new Error('Connect a wallet first.');
    let note: string | undefined;
    if (account?.status === 'Active') {
      try {
        await freshenDemoPrice();
        setBusy('Updating equity at the current price');
        await write('markEquity', [], 'Equity marked');
      } catch (e) {
        // Still show what can be shown (balance, position, last marked equity), and say why equity is older.
        if (/User rejected|denied/i.test(collectText(e))) throw e;
        note = `Equity is from your last update, not the current price: ${readable(e)}`;
      }
    }
    const fresh = await readHandles(cfg, me!);
    const fundedHandle = await publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getFunded', args: [me!] });
    setBusy('Sign the decryption request in your wallet');
    const values = await decryptPrivate(wallet, [
      { handle: fundedHandle, contract: cfg.desk },
      { handle: fresh.cash, contract: cfg.desk },
      { handle: fresh.isLong, contract: cfg.desk },
      { handle: fresh.size, contract: cfg.desk },
      { handle: fresh.lastEquity, contract: cfg.desk },
      { handle: fresh.lowEquity, contract: cfg.desk },
      { handle: fresh.payout, contract: cfg.desk },
      { handle: fresh.walletBalance, contract: TOKEN },
    ]);
    setRevealed({
      from: fresh,
      funded: values.get(fundedHandle) as boolean | undefined,
      note,
      cash: values.get(fresh.cash) as bigint | undefined,
      isLong: values.get(fresh.isLong) as boolean | undefined,
      size: values.get(fresh.size) as bigint | undefined,
      equity: values.get(fresh.lastEquity) as bigint | undefined,
      lowEquity: values.get(fresh.lowEquity) as bigint | undefined,
      payout: values.get(fresh.payout) as bigint | undefined,
      walletBalance: values.get(fresh.walletBalance) as bigint | undefined,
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
      const hash = await write('requestCheck', [me], 'Rule check requested');
      await rememberCheckPrice(cfg.desk, me, hash);
    }
    await settle();
  });

  const endChallenge = () => run('Ending challenge', async () => {
    await write('endChallenge', [], 'Challenge ended');
    setRevealed(null);
    setLastOutcome(null);
  });

  // On the demo desk these move only your own simulated price. Nobody else's market changes.
  const movePrice = (bps: number) => run('Moving your simulated price', async () => {
    if (!price) return;
    const next = (price.price * BigInt(10_000 + bps)) / 10_000n;
    await write('setPrice', [next], `Your simulated price ${bps > 0 ? '+' : ''}${bps / 100}%`, cfg.oracle, mockOracleAbi);
  });

  const refreshPrice = () => run('Refreshing your simulated price', async () => {
    if (!price) return;
    await write('setPrice', [price.price], 'Your simulated price refreshed', cfg.oracle, mockOracleAbi);
  });

  const revealedIsCurrent =
    revealed !== null &&
    handles !== null &&
    revealed.from.cash === handles.cash &&
    revealed.from.size === handles.size &&
    revealed.from.isLong === handles.isLong &&
    revealed.from.lastEquity === handles.lastEquity &&
    revealed.from.lowEquity === handles.lowEquity &&
    revealed.from.payout === handles.payout &&
    revealed.from.walletBalance === handles.walletBalance;

  const shown = revealedIsCurrent ? withEquityNow(cfg.desk, me, account, revealed, price?.price ?? null) : null;

  return {
    me,
    tier,
    price,
    account,
    handles,
    tokenView,
    gasBalance,
    maxPriceAge,
    revealed: shown,
    lastOutcome,
    busy,
    error,
    activity,
    actions: {
      claimTestDollars,
      openChallenge,
      placeOrder,
      reveal,
      endChallenge,
      checkRules,
      movePrice,
      refreshPrice,
      refresh: () => run('Refreshing', async () => {}),
    },
  };
}

const MAX_MOVE_PPM = 10_000_000n;
const PPM = 1_000_000n;

/** Same integer maths as the contract's _equityAt, on the trader's own decrypted numbers. */
export function equityAt(cash: bigint, size: bigint, isLong: boolean, entry: bigint, price: bigint): bigint {
  if (entry === 0n || price === entry) return cash;
  const up = price > entry;
  let move = ((up ? price - entry : entry - price) * PPM) / entry;
  if (move > MAX_MOVE_PPM) move = MAX_MOVE_PPM;
  const pnl = (size * move) / PPM;
  if (up === isLong) return cash + pnl;
  return cash >= pnl ? cash - pnl : 0n;
}

const checkKey = (desk: Address, me: Address, checkedAt: bigint) => `blind-desk:check:${desk}:${me}:${checkedAt}`.toLowerCase();
const checkPrices = new Map<string, string>();

/** Keeps the public price a rule check used, so equity at that check can be shown after the challenge ends. */
async function rememberCheckPrice(desk: Address, me: Address, hash: Hash) {
  try {
    const receipt = await publicClient.getTransactionReceipt({ hash });
    const [ev] = parseEventLogs({ abi: blindDeskAbi, eventName: 'CheckRequested', logs: receipt.logs });
    const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
    if (!ev) return;
    const key = checkKey(desk, me, block.timestamp);
    checkPrices.set(key, ev.args.price.toString());
    localStorage.setItem(key, ev.args.price.toString());
  } catch {
    // Display only: without it the page says the equity shown is from the last update.
  }
}

function checkPriceFor(desk: Address, me: Address, checkedAt: bigint): bigint | null {
  const key = checkKey(desk, me, checkedAt);
  try {
    const v = checkPrices.get(key) ?? localStorage.getItem(key);
    return v ? BigInt(v) : null;
  } catch {
    return null;
  }
}

/**
 * The contract stores a trader-readable equity only on position updates and "Reveal". The price is public, so once
 * the trader has decrypted their balance and position, work equity out here instead of showing that older figure:
 * at the current price while the challenge runs, and at the price of the deciding rule check once it has ended.
 */
function withEquityNow(
  desk: Address,
  me: Address | undefined,
  account: AccountView | null,
  r: Revealed | null,
  currentPrice: bigint | null,
): Revealed | null {
  if (!r || !me || !account || account.status === 'None') return r;
  if (r.cash === undefined || r.size === undefined || r.isLong === undefined) return r;

  if (account.status === 'Active') {
    if (currentPrice === null) return r;
    const equity = equityAt(r.cash, r.size, r.isLong, account.entryPrice, currentPrice);
    const unrecordedDip = r.lowEquity !== undefined && equity < r.lowEquity;
    return {
      ...r,
      equity,
      note: unrecordedDip
        ? 'Equity follows the current price. This dip counts towards the breach rule once the desk records it: at your next update or check, or when anyone records it.'
        : 'Equity follows the current price.',
    };
  }

  const price = r.size === 0n ? account.entryPrice : checkPriceFor(desk, me, account.lastCheckAt);
  if (price === null) return { ...r, note: 'Equity is from your last position update, not from the rule check that ended this challenge.' };
  const equity = equityAt(r.cash, r.size, r.isLong, account.entryPrice, price);
  const breachedEarlier = account.status === 'Failed' && r.lowEquity !== undefined && r.lowEquity < equity;
  return {
    ...r,
    equity,
    note: breachedEarlier
      ? 'Equity is at the price the final rule check used. The breach comes from your lowest equity, recorded earlier.'
      : r.size === 0n
        ? undefined
        : 'Equity is at the price the final rule check used.',
  };
}

async function readHandles(cfg: DeskConfig, me: Address): Promise<Handles> {
  const [h, lowEquity, payout, walletBalance] = await Promise.all([
    publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getEncryptedState', args: [me] }),
    publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getLowEquity', args: [me] }),
    publicClient.readContract({ address: cfg.desk, abi: blindDeskAbi, functionName: 'getPayout', args: [me] }),
    publicClient.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'confidentialBalanceOf', args: [me] }),
  ]);
  return { cash: h[0], isLong: h[1], size: h[2], lastEquity: h[3], lowEquity, pendingOutcome: h[4], payout, walletBalance };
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
  if (/StalePrice/.test(full)) return 'The price got too old before your transaction confirmed. On the demo desk, try again (the price refreshes first); on the live desk, wait for the next Chainlink update.';
  if (/ChallengeNotActive/.test(full)) return 'That needs an active challenge. Start a new one first.';
  if (/ChallengeAlreadyActive/.test(full)) return 'You already have an active challenge on this desk.';
  if (/CheckCooldown/.test(full)) return 'Someone checked this account recently. Only the trader can check again within the hour.';
  if (/CheckAlreadyPending/.test(full)) return 'A rule check is already waiting to be settled. Press "Finish pending check".';
  if (/TierInactive/.test(full)) return 'This challenge tier is closed to new traders.';
  if (/NotOperator/.test(full)) return 'The desk needs your permission to collect the fee. Press the button again and approve "allow the desk to collect the fee".';
  if (/FaucetCooldown/.test(full)) return 'You already got test dollars in the last hour. Try again later.';
  if (/NoPendingCheck/.test(full)) return 'That rule check was already settled. The page will catch up in a moment.';
  if (/PriceStepTooLarge/.test(full)) return 'Your simulated price can move at most 20% at a time.';
  if (/InvalidPrice/.test(full)) return 'The price source returned no valid price. Try again shortly.';
  if (/relayer|gateway|kms|fetch failed|Failed to fetch|timed? ?out|ETIMEDOUT|503|502/i.test(full))
    return "Zama's network didn't answer in time. Wait a minute and try again; nothing was lost.";
  if (/insufficient funds/i.test(full)) return 'Your wallet needs a little tBNB for gas. Get it free at bnbchain.org/en/testnet-faucet, then try again.';
  return (err?.shortMessage ?? err?.message ?? String(e)).split('\n')[0];
}

export function collectText(e: unknown, depth = 0): string {
  if (!e || depth > 6) return '';
  if (typeof e === 'string') return e;
  const o = e as { message?: string; shortMessage?: string; details?: string; data?: { errorName?: string }; cause?: unknown };
  return [o.message, o.shortMessage, o.details, o.data?.errorName, collectText(o.cause, depth + 1)].filter(Boolean).join(' ');
}
