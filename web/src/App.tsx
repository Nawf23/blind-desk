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
import { connectWallet } from './lib/chain';
import { readable, useDesk } from './lib/useDesk';
import { getZama } from './lib/zama';

export default function App() {
  const [deskId, setDeskId] = useState<DeskId>(() => (new URLSearchParams(location.search).get('desk') === 'demo' ? 'demo' : 'live'));
  const [wallet, setWallet] = useState<WalletClient | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [zamaState, setZamaState] = useState<'loading' | 'ready' | 'failed'>('loading');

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
    setConnecting(true);
    setConnectError(null);
    try {
      setWallet(await connectWallet());
    } catch (e) {
      setConnectError(readable(e));
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className="page">
      <Header deskId={deskId} onDesk={setDeskId} address={d.me} onConnect={onConnect} connecting={connecting} />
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
