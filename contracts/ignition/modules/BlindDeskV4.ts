import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Blind Desk v4:
//  - drawdown can't hide between checks: every price the desk sees for a trader (their updates, decoys, reveals,
//    rule checks, and a public `touch` anyone can call) lowers an encrypted low-water mark, and the breach rule
//    uses it
//  - the demo desk prices each tester with their own simulated price, so nobody can move anyone else's market
// Reuses the Test Confidential Dollar and the Chainlink adapter from v3 (unchanged), so balances carry over.
// Creates both tiers up front (tier 0: $100 private fee, tier 1: free), so add-free-tier.ts isn't needed.
// After deploying, run scripts/fund-vaults.ts to move test dollars into each desk's payout vault.
const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const px = (n: number) => BigInt(Math.round(n * 100_000_000));

export default buildModule('BlindDeskV4Module', (m) => {
  const token = m.contractAt(
    'TestConfidentialDollar',
    m.getParameter('token', '0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5'),
  );
  const liveOracle = m.contractAt(
    'ChainlinkPriceOracle',
    m.getParameter('liveOracle', '0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273'),
  );
  // Every tester starts at $100,000 and moves only their own price.
  const demoOracle = m.contract('MockPriceOracle', [px(100_000)]);

  // Payout = fee back + 80% of profit. Live accepts prices up to 3 h old (testnet feeds are slow); demo 10 min.
  // Last argument: perTraderPrice. Live = false (everyone shares Chainlink), demo = true (each tester's own price).
  const liveDesk = m.contract('BlindDesk', [liveOracle, token, 8000, 10_800n, 3600n, false], { id: 'LiveDesk' });
  const demoDesk = m.contract('BlindDesk', [demoOracle, token, 8000, 600n, 3600n, true], { id: 'DemoDesk' });

  // Both tiers: $10,000 account, pass at +$1,000, breach at -$1,000, positions up to $50,000.
  // Tier 0 charges a $100 fee in confidential test dollars; tier 1 is free (the website opens tier 1).
  const paid = [usd(10_000), usd(1_000), usd(1_000), usd(50_000), usd(100)];
  const free = [usd(10_000), usd(1_000), usd(1_000), usd(50_000), 0n];
  const liveTier0 = m.call(liveDesk, 'createTier', paid, { id: 'liveTier0' });
  m.call(liveDesk, 'createTier', free, { id: 'liveTier1', after: [liveTier0] });
  const demoTier0 = m.call(demoDesk, 'createTier', paid, { id: 'demoTier0' });
  m.call(demoDesk, 'createTier', free, { id: 'demoTier1', after: [demoTier0] });

  return { liveOracle, demoOracle, liveDesk, demoDesk };
});
