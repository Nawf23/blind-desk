import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Demo deployment: a mock BTC/USD price source + Blind Desk + one challenge tier.
// The mock oracle is temporary for smoke-testing; the production deployment will use Pyth.
const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const px = (n: number) => BigInt(Math.round(n * 100_000_000));

export default buildModule('BlindDeskDemoModule', (m) => {
  const oracle = m.contract('MockPriceOracle', [px(100_000)]);

  // Prices older than 10 minutes are rejected; outsiders may request a check once per hour.
  const desk = m.contract('BlindDesk', [oracle, 600n, 3600n]);

  // Tier 0: $10,000 account, pass at +$1,000 (10%), breach at -$1,000 (10%), positions up to $50,000 (5x).
  m.call(desk, 'createTier', [usd(10_000), usd(1_000), usd(1_000), usd(50_000)], { id: 'createTier0' });

  return { oracle, desk };
});
