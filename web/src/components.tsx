import { type FormEvent, useEffect, useRef, useState } from 'react';

import { DESKS, type DeskConfig, type DeskId, EXPLORER, GITHUB } from './config';
import type { WalletOption } from './lib/chain';
import { formatPrice, formatUsd, shortAddress, timeAgo, toUsdUnits } from './lib/format';
import { OUTCOME, type useDesk } from './lib/useDesk';

type Desk = ReturnType<typeof useDesk>;

/** A redaction bar: how every private number looks to anyone but its owner. */
export function Sealed({ width = '8ch', label = 'Hidden' }: { width?: string; label?: string }) {
  return <span className="sealed" style={{ width }} role="img" aria-label={label} />;
}

function Figure({ value, width, revealed, lift }: { value?: string; width: string; revealed: boolean; lift: boolean }) {
  return revealed && value !== undefined ? (
    <span className={`figure${lift ? ' figure--lift' : ''}`}>{value}</span>
  ) : (
    <Sealed width={width} label="Hidden until you reveal it" />
  );
}

export function Header(props: {
  deskId: DeskId;
  onDesk: (d: DeskId) => void;
  address?: string;
  walletName?: string | null;
  onConnect: () => void;
  connecting: boolean;
}) {
  return (
    <header className="masthead">
      <a className="wordmark" href="/">
        Blind Desk
      </a>
      <div className="desk-switch" role="group" aria-label="Choose a desk">
        {(Object.keys(DESKS) as DeskId[]).map((id) => (
          <button
            key={id}
            aria-pressed={props.deskId === id}
            className={props.deskId === id ? 'is-on' : ''}
            onClick={() => props.onDesk(id)}
          >
            {DESKS[id].name}
          </button>
        ))}
      </div>
      {props.address ? (
        <button className="wallet" onClick={props.onConnect} title="Switch wallet">
          {props.walletName ? `${props.walletName}: ` : ''}
          {shortAddress(props.address)}
        </button>
      ) : (
        <button className="btn btn--ink connect" onClick={props.onConnect} disabled={props.connecting}>
          {props.connecting ? (
            'Connecting…'
          ) : (
            <>
              Connect<span className="connect__more"> wallet</span>
            </>
          )}
        </button>
      )}
    </header>
  );
}

export function DemoNotice({ cfg, onDemo }: { cfg: DeskConfig; onDemo?: () => void }) {
  if (!cfg.simulatedPrice) {
    return (
      <p className="notice">
        You're on the live desk: BTC is priced by Chainlink's BNB testnet feed, so passing takes a real market move.
        To see a pass or a breach in a couple of minutes,{' '}
        <button type="button" className="linklike" onClick={onDemo}>
          switch to the demo desk
        </button>
        .
      </p>
    );
  }
  return (
    <p className="notice">
      You're on the demo desk. Its BTC price is simulated so you can see a pass or a breach in seconds, and the
      price is yours alone: only you can move it, and nobody else trying the demo can move it under you. Switch to
      the live desk for Chainlink prices nobody can set.
    </p>
  );
}

/** The pitch: the same account, seen by the trader and by the firm. */
export function TwoViews({ d }: { d: Desk }) {
  const r = d.revealed;
  const connected = Boolean(d.me && d.account && d.account.status !== 'None');
  const example = !connected;
  const open = example || r !== null;
  const status = d.account?.status ?? 'Active';
  const outcome = d.lastOutcome;

  const rows: { label: string; you?: string; width: string }[] = [
    { label: 'Balance', you: example ? '$10,000.00' : r?.cash !== undefined ? formatUsd(r.cash) : undefined, width: '9ch' },
    {
      label: 'Position',
      you: example
        ? 'Long $20,000'
        : r?.size !== undefined
          ? r.size === 0n
            ? 'Flat'
            : `${r.isLong ? 'Long' : 'Short'} ${formatUsd(r.size, 0)}`
          : undefined,
      width: '11ch',
    },
    { label: 'Equity', you: example ? '$11,000.00' : r?.equity !== undefined ? formatUsd(r.equity) : undefined, width: '9ch' },
    {
      label: 'Lowest equity',
      you: example ? '$9,700.00' : r?.lowEquity !== undefined ? formatUsd(r.lowEquity) : undefined,
      width: '9ch',
    },
  ];
  if (example || status === 'Passed') {
    rows.push({
      label: 'Payout',
      you: example ? '$800.00' : r?.payout !== undefined ? formatUsd(r.payout) : undefined,
      width: '8ch',
    });
  }

  return (
    <section className="views" aria-label="What you see compared with what the firm sees">
      <div className="view view--you">
        <h2>What you see</h2>
        <dl>
          {rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>
                <Figure value={row.you} width={row.width} revealed={open} lift={!example} />
              </dd>
            </div>
          ))}
        </dl>
        {example ? (
          <p className="view__note">Example account. Connect a wallet and open a challenge to see your own.</p>
        ) : r ? (
          <>
            <p className="view__note">Decrypted in your browser after you sign a one-time decryption request. Only your wallet can do this.</p>
            {r.note && <p className="view__note">{r.note}</p>}
            {r.funded === false && status === 'Active' && (
              <div className="view__unfunded" role="alert">
                <p>
                  Your challenge fee wasn't paid, so this challenge can't open positions. Nobody else can tell. End it,
                  get test dollars, and start again.
                </p>
                <button className="btn btn--line" onClick={d.actions.endChallenge} disabled={d.busy !== null}>
                  End this challenge
                </button>
              </div>
            )}
          </>
        ) : (
          <button className="btn btn--seal" onClick={d.actions.reveal} disabled={d.busy !== null}>
            Reveal my numbers
          </button>
        )}
      </div>
      <div className="view view--firm">
        <h2>What the firm sees</h2>
        <dl>
          {rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>
                <Sealed width={row.width} label="Hidden from the firm" />
              </dd>
            </div>
          ))}
          <div className="view__result">
            <dt>Result</dt>
            <dd className={`result result--${example || outcome === 1 || status === 'Passed' ? 'good' : outcome === 2 || status === 'Failed' ? 'bad' : 'neutral'}`}>
              {example
                ? 'Passed'
                : status === 'Passed'
                  ? 'Passed'
                  : status === 'Failed'
                    ? 'Breached'
                    : outcome !== null
                      ? OUTCOME[outcome]
                      : 'Still active'}
            </dd>
          </div>
        </dl>
        <p className="view__note">
          The firm's contract checks your rules on encrypted data and pays you without seeing the amount. The result is
          all it learns.
        </p>
      </div>
    </section>
  );
}

export function AccountTicket({ d, cfg }: { d: Desk; cfg: DeskConfig }) {
  const t = d.tier;
  const a = d.account;
  // A wallet that never claimed test dollars can't pay the fee; opening first would start it at $0.
  // A revealed balance that covers the fee (e.g. test dollars received by transfer) also counts.
  const coversFee = d.revealed?.walletBalance !== undefined && t !== null && d.revealed.walletBalance >= t.fee;
  const neverClaimed = !!d.me && !!t && t.fee > 0n && d.tokenView !== null && d.tokenView.lastFaucetAt === 0n && !coversFee;
  const priceStale =
    d.price !== null && d.maxPriceAge !== null && d.price.publishTime + d.maxPriceAge < BigInt(Math.floor(Date.now() / 1000));
  return (
    <section className="ticket" aria-labelledby="account-h">
      <h2 id="account-h">Challenge</h2>
      <p className="ticket__lede">Rules are public and can't be edited after the firm publishes them.</p>
      <dl className="rules">
        <div>
          <dt>Account size</dt>
          <dd>{t ? formatUsd(t.startBalance, 0) : '…'}</dd>
        </div>
        <div>
          <dt>Pass at</dt>
          <dd>{t ? `+${formatUsd(t.profitTarget, 0)}` : '…'}</dd>
        </div>
        <div>
          <dt>Breach at</dt>
          <dd>{t ? `−${formatUsd(t.maxLoss, 0)}` : '…'}</dd>
        </div>
        <div>
          <dt>Largest position</dt>
          <dd>{t ? formatUsd(t.maxPositionSize, 0) : '…'}</dd>
        </div>
        <div>
          <dt>Fee</dt>
          <dd>{t ? (t.fee === 0n ? 'Free' : formatUsd(t.fee, 0)) : '…'}</dd>
        </div>
        <div>
          <dt>If you pass</dt>
          <dd>
            {t && t.fee > 0n ? 'Fee back + 80% of profit' : '80% of profit'}
            {t && <small>profit counted up to {formatUsd(t.profitTarget * 5n, 0)}</small>}
          </dd>
        </div>
      </dl>
      <dl className="status-list">
        <div>
          <dt>{cfg.priceSource}</dt>
          <dd>
            {d.price ? formatPrice(d.price.price) : '…'}
            {d.price && <small>updated {timeAgo(d.price.publishTime)}</small>}
          </dd>
        </div>
        <div>
          <dt>Your challenge</dt>
          <dd className={`state state--${a?.status ?? 'None'}`}>{!d.me ? 'Wallet not connected' : a?.status === 'None' ? 'Not started' : a?.status === 'Failed' ? 'Breached' : a?.status}</dd>
        </div>
        {d.me && (
          <div>
            <dt>Your test dollars</dt>
            <dd>
              {d.revealed?.walletBalance !== undefined ? (
                formatUsd(d.revealed.walletBalance)
              ) : (
                <Sealed width="7ch" label="Hidden until you reveal it" />
              )}
              {d.revealed?.walletBalance === undefined && (!a || a.status !== 'Active') ? (
                <small>
                  <button type="button" className="linklike" onClick={d.actions.reveal} disabled={d.busy !== null}>
                    Reveal balance
                  </button>
                </small>
              ) : (
                <small>encrypted balance</small>
              )}
            </dd>
          </div>
        )}
        {a && a.status !== 'None' && (
          <>
            <div>
              <dt>Position updates</dt>
              <dd>
                {a.positionUpdates.toString()}
                <small>public count, real and decoy alike</small>
              </dd>
            </div>
            <div>
              <dt>Last rule check</dt>
              <dd>{a.lastCheckAt > 0n ? timeAgo(a.lastCheckAt) : 'Not yet'}</dd>
            </div>
          </>
        )}
      </dl>
      {priceStale && !cfg.simulatedPrice && (
        <p className="notice notice--bad" role="status">
          The Chainlink price hasn't updated for a while, so trades and checks will wait for the next update. Try the
          demo desk meanwhile.
        </p>
      )}
      {d.me && d.gasBalance !== null && d.gasBalance < LOW_GAS && (
        <p className="notice notice--bad" role="alert">
          This wallet has {d.gasBalance === 0n ? 'no' : 'too little'} tBNB to pay for transactions on BNB testnet. Get some
          free from the{' '}
          <a href={TBNB_FAUCET} target="_blank" rel="noreferrer">
            BNB Chain testnet faucet
          </a>
          , then come back. This page notices within 20 seconds.
        </p>
      )}
      {d.me && (
        <div className="ticket__actions">
          {a && a.status !== 'Active' && (
            <button
              className={`btn ${neverClaimed ? 'btn--line' : 'btn--seal'}`}
              onClick={d.actions.openChallenge}
              disabled={d.busy !== null || neverClaimed}
            >
              {a.status === 'None' ? `Open a ${t ? formatUsd(t.startBalance, 0) : ''} challenge` : 'Start a new challenge'}
              {t && t.fee > 0n ? ` (${formatUsd(t.fee, 0)} fee)` : ''}
            </button>
          )}
          <button
            className={`btn ${neverClaimed ? 'btn--seal' : 'btn--line'}`}
            onClick={d.actions.claimTestDollars}
            disabled={d.busy !== null || !faucetReady(d.tokenView?.lastFaucetAt)}
          >
            Get 1,000 test dollars
          </button>
        </div>
      )}
      {d.me && !faucetReady(d.tokenView?.lastFaucetAt) && (
        <p className="hint">
          You can get test dollars once an hour; next in {faucetWaitMinutes(d.tokenView?.lastFaucetAt)} min.
        </p>
      )}
      {d.me && a?.status !== 'Active' && (
        <p className="hint">
          {t && t.fee === 0n
            ? 'Free to try: no fee and no token approval. If you pass, your payout arrives as private test dollars.'
            : neverClaimed
              ? 'Start by getting test dollars: the challenge fee is paid from them, privately. Already have some? Reveal your balance above.'
              : "The fee is paid privately from your test dollars. If it can't be paid, the challenge still opens but can't trade, and nobody can tell from the chain."}
        </p>
      )}
      {cfg.simulatedPrice && d.me && (
        <div className="sim">
          <p>Move the simulated price</p>
          <div className="sim__row">
            <button className="btn btn--line" onClick={() => d.actions.movePrice(-500)} disabled={d.busy !== null}>
              −5%
            </button>
            <button className="btn btn--line" onClick={() => d.actions.movePrice(-100)} disabled={d.busy !== null}>
              −1%
            </button>
            <button className="btn btn--line" onClick={() => d.actions.movePrice(100)} disabled={d.busy !== null}>
              +1%
            </button>
            <button className="btn btn--line" onClick={() => d.actions.movePrice(500)} disabled={d.busy !== null}>
              +5%
            </button>
            <button className="btn btn--line" onClick={d.actions.refreshPrice} disabled={d.busy !== null}>
              Refresh
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Enough tBNB for a full challenge run (about 10 transactions at 1 gwei). */
const LOW_GAS = 3_000_000_000_000_000n; // 0.003 tBNB
const TBNB_FAUCET = 'https://www.bnbchain.org/en/testnet-faucet';

function faucetWaitMinutes(lastFaucetAt?: bigint) {
  if (!lastFaucetAt) return 0;
  return Math.max(1, Math.ceil((Number(lastFaucetAt) + 3600 - Math.floor(Date.now() / 1000)) / 60));
}

function faucetReady(lastFaucetAt?: bigint) {
  return !lastFaucetAt || Number(lastFaucetAt) + 3600 <= Math.floor(Date.now() / 1000);
}

export function OrderTicket({ d }: { d: Desk }) {
  const [side, setSide] = useState<'long' | 'short'>('long');
  const [size, setSize] = useState('20000');
  const active = d.account?.status === 'Active';
  const units = toUsdUnits(size);
  const cap = d.tier?.maxPositionSize;
  // Anything up to $10 billion is sent as typed (the contract caps it privately); more would not fit in 64 bits.
  const MAX_UNITS = 10_000_000_000n * 1_000_000n;
  const valid = units !== null && units > 0n && units <= MAX_UNITS;
  const sizeProblem =
    size.trim() === ''
      ? 'Enter a size in USD, for example 20000.'
      : units === null
        ? 'Use numbers only, for example 20000 or 1500.50.'
        : units === 0n
          ? 'A size of 0 opens nothing. To close your position, use Close position.'
          : units > MAX_UNITS
            ? 'That is too large. Enter up to $10,000,000,000.'
            : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (active && valid && units && d.busy === null) d.actions.placeOrder(side === 'long', units, 'order');
  }

  return (
    <section className="ticket ticket--order" aria-labelledby="order-h">
      <h2 id="order-h">Sealed order</h2>
      <p className="ticket__lede">
        Direction and size are encrypted on your device before they leave it. The chain only records that you updated
        your position.
      </p>
      <div className="side" role="group" aria-label="Direction">
        <button type="button" aria-pressed={side === 'long'} className={side === 'long' ? 'is-on' : ''} onClick={() => setSide('long')}>
          Long
        </button>
        <button type="button" aria-pressed={side === 'short'} className={side === 'short' ? 'is-on' : ''} onClick={() => setSide('short')}>
          Short
        </button>
      </div>
      <form onSubmit={submit}>
        <label className="field">
          <span>Size in USD</span>
          <input
            inputMode="decimal"
            enterKeyHint="send"
            autoComplete="off"
            value={size}
            onChange={(e) => setSize(e.target.value)}
            aria-invalid={!valid}
            aria-describedby="size-hint"
          />
          {sizeProblem ? (
            <small id="size-hint" className="field__error">
              {sizeProblem}
            </small>
          ) : (
            cap !== undefined && <small id="size-hint">Orders above {formatUsd(cap, 0)} are capped privately.</small>
          )}
        </label>
        <button type="submit" className="btn btn--seal btn--wide" disabled={!active || !valid || d.busy !== null}>
          Seal and send order
        </button>
      </form>
      <div className="order__minor">
        <button className="btn btn--line" disabled={!active || d.busy !== null} onClick={() => d.actions.placeOrder(true, 0n, 'close')}>
          Close position
        </button>
        <button
          className="btn btn--line"
          disabled={!active || d.busy !== null}
          onClick={() => d.actions.placeOrder(Math.random() < 0.5, 0n, 'decoy')}
        >
          Send a decoy
        </button>
      </div>
      <p className="hint">
        A decoy keeps your position exactly as it is but sends an update that looks the same as a real trade on-chain, so
        nobody can tell when you actually trade.
      </p>
      {!d.me && <p className="hint">Connect a wallet to trade.</p>}
      {d.me && !active && <p className="hint">Open a challenge to start trading.</p>}
    </section>
  );
}

export function RuleCheck({ d }: { d: Desk }) {
  const active = d.account?.status === 'Active';
  return (
    <section className="ticket" aria-labelledby="check-h">
      <h2 id="check-h">Rule check</h2>
      <p className="ticket__lede">
        Your equity is compared with the pass level, and the lowest equity the desk has recorded with the breach level,
        all while still encrypted. Zama's network decrypts only the result, and the contract checks its proof before
        your status changes.
      </p>
      <button className="btn btn--ink btn--wide" onClick={d.actions.checkRules} disabled={!active || d.busy !== null}>
        {d.account?.checkPending ? 'Finish pending check' : 'Check my rules'}
      </button>
    </section>
  );
}

export function Progress({ d }: { d: Desk }) {
  if (!d.busy && !d.error) return null;
  return (
    <div className={`progress ${d.error ? 'progress--bad' : ''}`} role={d.error ? 'alert' : 'status'} aria-live={d.error ? 'assertive' : 'polite'}>
      {d.busy ? <span className="progress__dot" aria-hidden="true" /> : null}
      <span>{d.busy ?? d.error}</span>
    </div>
  );
}

export function ActivityLog({ d }: { d: Desk }) {
  if (d.activity.length === 0) return null;
  return (
    <section className="log" aria-labelledby="log-h">
      <h2 id="log-h">This session</h2>
      <ol>
        {d.activity.map((a) => (
          <li key={a.at} className={`log__item log__item--${a.tone}`}>
            <span>{a.label}</span>
            {a.hash && (
              <a href={`${EXPLORER}/tx/${a.hash}`} target="_blank" rel="noreferrer">
                View transaction
              </a>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function HowItWorks() {
  return (
    <section className="how" aria-labelledby="how-h">
      <h2 id="how-h">How a challenge runs</h2>
      <ol>
        <li>
          <h3>The firm publishes rules</h3>
          <p>Account size, pass and breach levels, position cap and fee are public and fixed once published.</p>
        </li>
        <li>
          <h3>You trade sealed</h3>
          <p>
            Every order is encrypted in your browser with Zama FHE, and profit and loss are computed without decrypting
            anything. A firm can also charge its fee in confidential dollars; this demo's challenge is free.
          </p>
        </li>
        <li>
          <h3>Anyone can call a check</h3>
          <p>
            The contract evaluates your rules on encrypted equity and makes one number public: active, passed or
            breached. Every trade, decoy, reveal and check records your lowest equity so far, still encrypted, and anyone
            can record it at any time, so a loss can't hide between checks.
          </p>
        </li>
        <li>
          <h3>The result is proven, the payout private</h3>
          <p>
            Zama's network decrypts that number with a proof the contract checks. If you passed, 80% of the profit (plus
            any fee back) is sent to you as an encrypted amount.
          </p>
        </li>
      </ol>
      <p className="how__limits">
        What stays public: the rules, the price, when you send an update (real or decoy), and each check's result. Your
        balance, positions, profit, fee payment and payout stay encrypted. The breach rule uses the lowest equity the desk
        has recorded at any price it saw, so a dip counts even if it recovers before the next check. A dip between two
        prices the desk never saw still can't be seen, which is why anyone may record equity as often as they like.
      </p>
    </section>
  );
}

export function Footer({ cfg }: { cfg: DeskConfig }) {
  return (
    <footer className="foot">
      <p>Built on BNB Smart Chain testnet with the Zama Protocol for the BNB Chain Privacy Hackathon.</p>
      <p>
        Testnet only: no real money is involved. Blind Desk will never ask for your recovery phrase or private key, and
        never asks you to approve spending of your real tokens.
      </p>
      <p>
        <a href={`${EXPLORER}/address/${cfg.desk}`} target="_blank" rel="noreferrer">
          {cfg.name} contract
        </a>
        <a href={`${EXPLORER}/address/${cfg.oracle}`} target="_blank" rel="noreferrer">
          Price source
        </a>
        <a href={GITHUB} target="_blank" rel="noreferrer">
          Source code
        </a>
      </p>
    </footer>
  );
}

/** Wallet chooser: keyboard and screen-reader friendly, scrolls when many wallets are installed. */
export function WalletPicker({
  options,
  onPick,
  onClose,
}: {
  options: WalletOption[];
  onPick: (w: WalletOption) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>('button')];
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      opener?.focus();
    };
  }, [onClose]);

  return (
    <div className="picker" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="picker__box" role="dialog" aria-modal="true" aria-labelledby="picker-h" ref={box}>
        <h2 id="picker-h">Choose a wallet</h2>
        <p>Use the wallet that holds your BNB Smart Chain testnet account. Some wallets don't support testnets.</p>
        <ul>
          {options.map((w) => (
            <li key={w.id}>
              <button className="picker__option" onClick={() => onPick(w)}>
                {w.icon && <img src={w.icon} alt="" width={28} height={28} />}
                <span>{w.name}</span>
              </button>
            </li>
          ))}
        </ul>
        <button className="btn btn--line" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
