import { useState } from 'react';

import { DESKS, type DeskConfig, type DeskId, EXPLORER, GITHUB } from './config';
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
    <Sealed width={width} />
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
      <div className="desk-switch" role="radiogroup" aria-label="Choose a desk">
        {(Object.keys(DESKS) as DeskId[]).map((id) => (
          <button
            key={id}
            role="radio"
            aria-checked={props.deskId === id}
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
        <button className="btn btn--ink" onClick={props.onConnect} disabled={props.connecting}>
          {props.connecting ? 'Connecting…' : 'Connect wallet'}
        </button>
      )}
    </header>
  );
}

export function DemoNotice({ cfg }: { cfg: DeskConfig }) {
  if (!cfg.simulatedPrice) return null;
  return (
    <p className="notice">
      You're on the demo desk. Its BTC price is simulated so you can see a pass or a breach in seconds. Switch to the
      live desk for Chainlink prices nobody can set.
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
  ];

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
          <p className="view__note">Decrypted in your browser with a permit only your wallet can sign.</p>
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
                <Sealed width={row.width} />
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
        <p className="view__note">The firm's contract checks your rules on encrypted data. This one line is all it learns.</p>
      </div>
    </section>
  );
}

export function AccountTicket({ d, cfg }: { d: Desk; cfg: DeskConfig }) {
  const t = d.tier;
  const a = d.account;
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
          <dd className={`state state--${a?.status ?? 'None'}`}>{!d.me ? 'Wallet not connected' : a?.status === 'None' ? 'Not started' : a?.status}</dd>
        </div>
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
      {d.me && a && a.status !== 'Active' && (
        <button className="btn btn--seal" onClick={d.actions.openChallenge} disabled={d.busy !== null}>
          {a.status === 'None' ? 'Open a $10,000 challenge' : 'Start a new challenge'}
        </button>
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

export function OrderTicket({ d }: { d: Desk }) {
  const [side, setSide] = useState<'long' | 'short'>('long');
  const [size, setSize] = useState('20000');
  const active = d.account?.status === 'Active';
  const units = toUsdUnits(size);
  const cap = d.tier?.maxPositionSize;
  const valid = units !== null && units > 0n;

  return (
    <section className="ticket ticket--order" aria-labelledby="order-h">
      <h2 id="order-h">Sealed order</h2>
      <p className="ticket__lede">
        Direction and size are encrypted on your device before they leave it. The chain only records that you updated
        your position.
      </p>
      <div className="side" role="radiogroup" aria-label="Direction">
        <button role="radio" aria-checked={side === 'long'} className={side === 'long' ? 'is-on' : ''} onClick={() => setSide('long')}>
          Long
        </button>
        <button role="radio" aria-checked={side === 'short'} className={side === 'short' ? 'is-on' : ''} onClick={() => setSide('short')}>
          Short
        </button>
      </div>
      <label className="field">
        <span>Size in USD</span>
        <input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} aria-invalid={!valid} />
        {cap !== undefined && <small>Orders above {formatUsd(cap, 0)} are capped privately.</small>}
      </label>
      <button
        className="btn btn--seal btn--wide"
        disabled={!active || !valid || d.busy !== null}
        onClick={() => units && d.actions.placeOrder(side === 'long', units, 'order')}
      >
        Seal and send order
      </button>
      <div className="order__minor">
        <button className="btn btn--line" disabled={!active || d.busy !== null} onClick={() => d.actions.placeOrder(true, 0n, 'order')}>
          Close position
        </button>
        <button
          className="btn btn--line"
          disabled={!active || d.busy !== null}
          title="Keeps your current position and sends an update that looks exactly like a real one"
          onClick={() => d.actions.placeOrder(Math.random() < 0.5, 0n, 'decoy')}
        >
          Send a decoy
        </button>
      </div>
      <p className="hint">
        Closing and decoys both send size 0, so nobody can tell them from a real trade. A decoy closes any open position
        too, so use it when you're flat.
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
        Your equity is compared with the pass and breach levels while still encrypted. Zama's network decrypts only the
        result, and the contract checks its proof before your status changes.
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
    <div className={`progress ${d.error ? 'progress--bad' : ''}`} role="status" aria-live="polite">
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
          <p>Account size, pass level, breach level and position cap are public and fixed once published.</p>
        </li>
        <li>
          <h3>You trade sealed</h3>
          <p>Every order is encrypted in your browser with Zama FHE. Profit and loss are computed without decrypting it.</p>
        </li>
        <li>
          <h3>Anyone can call a check</h3>
          <p>The contract evaluates your rules on encrypted equity and makes one number public: active, passed or breached.</p>
        </li>
        <li>
          <h3>The result is proven</h3>
          <p>Zama's network decrypts that number with a proof, and the contract rejects any result that doesn't match it.</p>
        </li>
      </ol>
      <p className="how__limits">
        What stays public: the rules, the price, when you update your position, and each check's result. Rules are checked
        when someone asks, not continuously, so a loss that recovers between checks can go unseen.
      </p>
    </section>
  );
}

export function Footer({ cfg }: { cfg: DeskConfig }) {
  return (
    <footer className="foot">
      <p>Built on BNB Smart Chain testnet with the Zama Protocol for the BNB Chain Privacy Hackathon.</p>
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
