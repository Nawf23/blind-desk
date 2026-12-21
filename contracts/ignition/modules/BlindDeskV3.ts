import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Blind Desk v3, after an independent review:
//  - an unpaid fee sets an encrypted `funded` flag that blocks trading and passing (it used to start the
//    account at $0, which could still pass with a large position and was detectable by an early check)
//  - decoys keep the same BTC amount, so they change nothing at all
//  - a trader's own checks no longer delay outsiders' checks
//  - payout profit capped at 5x the target; traders can end their own challenge
//  - the demo price can't be set to 0, moved more than 20% at once, or dated in the future
// Reuses the v2 Test Confidential Dollar and Chainlink adapter (unchanged), so balances carry over.
// After deploying, run scripts/fund-vaults.ts to move test dollars into each desk's payout vault.
const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const px = (n: number) => BigInt(Math.round(n * 100_000_000));

export default buildModule('BlindDeskV3Module', (m) => {
  const token = m.contractAt(
    'TestConfidentialDollar',
    m.getParameter('token', '0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5'),
  );
  const liveOracle = m.contractAt(
    'ChainlinkPriceOracle',
    m.getParameter('liveOracle', '0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273'),
  );
  const demoOracle = m.contract('MockPriceOracle', [px(100_000)]);

  // Payout = fee back + 80% of profit. Live accepts prices up to 3 h old (testnet feeds are slow); demo 10 min.
  const liveDesk = m.contract('BlindDesk', [liveOracle, token, 8000, 10_800n, 3600n], { id: 'LiveDesk' });
  const demoDesk = m.contract('BlindDesk', [demoOracle, token, 8000, 600n, 3600n], { id: 'DemoDesk' });

  // Tier 0 on both: $10,000 account, pass at +$1,000, breach at -$1,000, positions up to $50,000, fee $100.
  const tier = [usd(10_000), usd(1_000), usd(1_000), usd(50_000), usd(100)];
  m.call(liveDesk, 'createTier', tier, { id: 'liveTier0' });
  m.call(demoDesk, 'createTier', tier, { id: 'demoTier0' });

  return { liveOracle, demoOracle, liveDesk, demoDesk };
});
