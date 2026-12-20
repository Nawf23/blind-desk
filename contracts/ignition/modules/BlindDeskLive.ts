import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Live deployment: Blind Desk priced by Chainlink's BTC/USD feed. Nobody, including the firm, can set the price.
// BSC testnet feed: 0x5741306c21795FdCBb9b265Ea0255F499DFe515C (updates roughly hourly on testnet).
const usd = (n: number) => BigInt(Math.round(n * 1_000_000));

export default buildModule('BlindDeskLiveModule', (m) => {
  const feed = m.getParameter('chainlinkFeed', '0x5741306c21795FdCBb9b265Ea0255F499DFe515C');
  const oracle = m.contract('ChainlinkPriceOracle', [feed]);

  // Testnet feeds update slowly, so accept prices up to 3 hours old. On mainnet this would be minutes.
  const desk = m.contract('BlindDesk', [oracle, 10_800n, 3600n]);

  // Tier 0: $10,000 account, pass at +$1,000 (10%), breach at -$1,000 (10%), positions up to $50,000 (5x).
  m.call(desk, 'createTier', [usd(10_000), usd(1_000), usd(1_000), usd(50_000)], { id: 'createTier0' });

  return { oracle, desk };
});
