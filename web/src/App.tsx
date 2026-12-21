import { useEffect, useState } from 'react';
import type { EIP1193Provider, WalletClient } from 'viem';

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
  WalletPicker,
} from './components';
import { DESKS, type DeskId } from './config';
import { type WalletOption, connectWallet, discoverWallets, walletFor, watchAccounts } from './lib/chain';
import { readable, useDesk } from './lib/useDesk';
import { warmZama } from './lib/zamaLazy';

export default function App() {
  const [deskId, setDeskId] = useState<DeskId>(() => (new URLSearchParams(location.search).get('desk') === 'demo' ? 'demo' : 'live'));
  const [wallet, setWallet] = useState<WalletClient | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [zamaState, setZamaState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [walletChoices, setWalletChoices] = useState<WalletOption[] | null>(null);
  const [walletName, setWalletName] = useState<string | null>(null);
  const [provider, setProvider] = useState<EIP1193Provider | null>(null);

  const cfg = DESKS[deskId];
  const d = useDesk(cfg, wallet);

  // Start Zama's encryption engine and key download once the page has drawn.
  useEffect(() => {
    warmZama()
      .then(() => setZamaState('ready'))
      .catch(() => setZamaState('failed'));
  }, []);

  // Follow account switches in the wallet, so the page never shows one account while signing with another.
  useEffect(() => {
    if (!provider) return;
    return watchAccounts(provider, (next) => {
      if (next) {
        setWallet(walletFor(provider, next));
      } else {
        setWallet(null);
        setWalletName(null);
        setProvider(null);
      }
    });
  }, [provider]);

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
      setProvider(option.provider);
    } catch (e) {
      setConnectError(`${option.name}: ${readable(e)}`);
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className="page">
      <a className="skip" href="#trade">
        Skip to trading
      </a>
      <Header deskId={deskId} onDesk={setDeskId} address={d.me} walletName={walletName} onConnect={onConnect} connecting={connecting} />
      {walletChoices && <WalletPicker options={walletChoices} onPick={useWallet} onClose={() => setWalletChoices(null)} />}
      <DemoNotice cfg={cfg} onDemo={() => setDeskId('demo')} />
      {connectError && (
        <p className="notice notice--bad" role="alert">
          {connectError}
        </p>
      )}

      <main>
        <section className="hero">
          <h1>The prop firm that can't see your trades.</h1>
          <p>
            Take a funded-trader challenge on BNB Chain. Your positions, balance, profit and payout are encrypted with Zama.
            The firm's contract still checks your rules and pays you, and learns one thing: pass or fail.
          </p>
        </section>

        <TwoViews d={d} />

        <Progress d={d} />

        <div className="desk" id="trade" tabIndex={-1}>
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
