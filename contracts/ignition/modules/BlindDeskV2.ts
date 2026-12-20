import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Blind Desk v2: confidential fee and payout in Test Confidential Dollar (ERC-7984 style),
// and decoy updates that keep the position. Deploys one shared token and two desks:
//  - live desk, priced by Chainlink BTC/USD (nobody can set the price)
//  - demo desk, priced by a simulated feed, for showing a pass or breach in seconds
// After deploying, run scripts/fund-vaults.ts to move test dollars into each desk's payout vault.
const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const px = (n: number) => BigInt(Math.round(n * 100_000_000));

export default buildModule('BlindDeskV2Module', (m) => {
  const token = m.contract('TestConfidentialDollar', [usd(1_000_000)]);

  const chainlinkFeed = m.getParameter('chainlinkFeed', '0x5741306c21795FdCBb9b265Ea0255F499DFe515C');
  const liveOracle = m.contract('ChainlinkPriceOracle', [chainlinkFeed]);
  const demoOracle = m.contract('MockPriceOracle', [px(100_000)]);

  // Payout = fee back + 80% of profit. Live accepts prices up to 3 h old (testnet feeds are slow); demo 10 min.
  const liveDesk = m.contract('BlindDesk', [liveOracle, token, 8000, 10_800n, 3600n], { id: 'LiveDesk' });
  const demoDesk = m.contract('BlindDesk', [demoOracle, token, 8000, 600n, 3600n], { id: 'DemoDesk' });

  // Tier 0 on both: $10,000 account, pass at +$1,000, breach at -$1,000, positions up to $50,000, fee $100.
  const tier = [usd(10_000), usd(1_000), usd(1_000), usd(50_000), usd(100)];
  m.call(liveDesk, 'createTier', tier, { id: 'liveTier0' });
  m.call(demoDesk, 'createTier', tier, { id: 'demoTier0' });

  return { token, liveOracle, demoOracle, liveDesk, demoDesk };
});
