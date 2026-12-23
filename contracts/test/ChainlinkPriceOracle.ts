import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';

void describe('ChainlinkPriceOracle', async function () {
  const { viem } = await network.create();

  void it('passes through an 8-decimal feed', async function () {
    const feed = await viem.deployContract('MockAggregator', [8, 6_543_210_000_000n]); // $65,432.10
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address]);
    const [price] = await oracle.read.latestPrice();
    assert.equal(price, 6_543_210_000_000n);
  });

  void it('scales an 18-decimal feed down to 8 decimals', async function () {
    const feed = await viem.deployContract('MockAggregator', [18, 65_432_100_000_000_000_000_000n]);
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address]);
    const [price] = await oracle.read.latestPrice();
    assert.equal(price, 6_543_210_000_000n);
  });

  void it('rejects a non-positive answer', async function () {
    const feed = await viem.deployContract('MockAggregator', [8, 0n]);
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address]);
    await assert.rejects(oracle.read.latestPrice(), /InvalidAnswer/);
  });

  void it('works as Blind Desk price source', async function () {
    const feed = await viem.deployContract('MockAggregator', [8, 10_000_000_000_000n]);
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address]);
    const token = await viem.deployContract('TestConfidentialDollar', [0n]);
    const desk = await viem.deployContract('BlindDesk', [oracle.address, token.address, 8000, 3600n, 3600n, false]);
    await desk.write.createTier([10_000_000_000n, 1_000_000_000n, 1_000_000_000n, 50_000_000_000n, 0n]);
    await desk.write.openChallenge([0]);
    const [, , , entryPrice] = await desk.read.getAccount([(await viem.getWalletClients())[0].account.address]);
    assert.equal(entryPrice, 10_000_000_000_000n);
  });
});
