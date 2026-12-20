import { useEffect, useState } from 'react';
import type { WalletClient } from 'viem';

import {
  AccountTicket,
  ActivityLog,
  DemoNotice,
  Footer,
  Header,
  HowItWorks,
  OrderTicket,
  Progress,
  RuleCheck,
  TwoViews,
} from './components';
import { DESKS, type DeskId } from './config';
import { type WalletOption, connectWallet, discoverWallets } from './lib/chain';
import { readable, useDesk } from './lib/useDesk';
import { getZama } from './lib/zama';

export default function App() {
  const [deskId, setDeskId] = useState<DeskId>(() => (new URLSearchParams(location.search).get('desk') === 'demo' ? 'demo' : 'live'));
  const [wallet, setWallet] = useState<WalletClient | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [zamaState, setZamaState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [walletChoices, setWalletChoices] = useState<WalletOption[] | null>(null);
  const [walletName, setWalletName] = useState<string | null>(null);

  const cfg = DESKS[deskId];
  const d = useDesk(cfg, wallet);

  // Start Zama's encryption engine and key download as soon as the page opens.
  useEffect(() => {
    getZama()
      .then(() => setZamaState('ready'))
      .catch(() => setZamaState('failed'));
  }, []);

  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set('desk', deskId);
    history.replaceState(null, '', url);
  }, [deskId]);

  async function onConnect() {
    setConnectError(null);
    const options = await discoverWallets();
    if (options.length === 0) {
      setConnectError('No browser wallet found. On a computer, install MetaMask or Rabby and reload. On a phone, open this page in your wallet app\'s built-in browser.');
      return;
    }
    if (options.length === 1) await useWallet(options[0]);
    else setWalletChoices(options);
  }

  async function useWallet(option: WalletOption) {
    setWalletChoices(null);
    setConnecting(true);
    try {
      setWallet(await connectWallet(option.provider));
      setWalletName(option.name);
    } catch (e) {
      setConnectError(`${option.name}: ${readable(e)}`);
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className="page">
      <Header deskId={deskId} onDesk={setDeskId} address={d.me} walletName={walletName} onConnect={onConnect} connecting={connecting} />
      {walletChoices && (
        <div className="picker" role="dialog" aria-modal="true" aria-labelledby="picker-h">
          <div className="picker__box">
            <h2 id="picker-h">Choose a wallet</h2>
            <p>Use the wallet that holds your BNB Smart Chain testnet account. Some wallets don't support testnets.</p>
            <ul>
              {walletChoices.map((w) => (
                <li key={w.id}>
                  <button className="picker__option" onClick={() => useWallet(w)}>
                    {w.icon && <img src={w.icon} alt="" width={28} height={28} />}
                    <span>{w.name}</span>
                  </button>
                </li>
              ))}
            </ul>
            <button className="btn btn--line" onClick={() => setWalletChoices(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <DemoNotice cfg={cfg} />
      {connectError && <p className="notice notice--bad">{connectError}</p>}

      <main>
        <section className="hero">
          <h1>The prop firm that can't see your trades.</h1>
          <p>
            Take a funded-trader challenge on BNB Chain. Your positions, balance and profit are encrypted with Zama. The
            firm's contract still checks your rules, and learns one thing: pass or fail.
          </p>
        </section>

        <TwoViews d={d} />

        <Progress d={d} />

        <div className="desk">
          <AccountTicket d={d} cfg={cfg} />
          <div className="desk__right">
            <OrderTicket d={d} />
            <RuleCheck d={d} />
          </div>
        </div>

        <p className={`engine engine--${zamaState}`}>
          {zamaState === 'loading' && 'Loading Zama encryption on this device…'}
          {zamaState === 'ready' && 'Encryption ready on this device.'}
          {zamaState === 'failed' && "Zama encryption didn't load. Check your connection and reload the page."}
        </p>

        <ActivityLog d={d} />
        <HowItWorks />
      </main>

      <Footer cfg={cfg} />
    </div>
  );
}
