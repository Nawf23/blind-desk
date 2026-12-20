import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';

// Units: USD amounts have 6 decimals, prices have 8 decimals.
const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const px = (n: number) => BigInt(Math.round(n * 100_000_000));

const START = usd(10_000);
const TARGET = usd(1_000); // +10% to pass
const MAX_LOSS = usd(1_000); // -10% breaches
const MAX_POSITION = usd(50_000); // 5x cap
const BTC = px(100_000);

const STATUS = { None: 0, Active: 1, Passed: 2, Failed: 3 } as const;

void describe('BlindDesk', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const [firm, trader, outsider] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  // A decryption permit must have started both on the chain's clock and on this computer's clock.
  // Tests move the chain clock, so we start the permit a minute before the earlier of the two.
  async function permit() {
    const block = await publicClient.getBlock();
    const wallClock = BigInt(Math.floor(Date.now() / 1000));
    const earliest = block.timestamp < wallClock ? block.timestamp : wallClock;
    return { validity: { startTimestamp: earliest - 60n, durationDays: 1 } };
  }

  async function deploy() {
    const oracle = await viem.deployContract('MockPriceOracle', [BTC]);
    const desk = await viem.deployContract('BlindDesk', [oracle.address, 300n, 3600n]);
    await desk.write.createTier([START, TARGET, MAX_LOSS, MAX_POSITION]);
    return { oracle, desk };
  }

  type Desk = Awaited<ReturnType<typeof deploy>>['desk'];

  async function asTrader(desk: Desk) {
    return await viem.getContractAt('BlindDesk', desk.address, { client: { wallet: trader } });
  }

  async function setPosition(desk: Desk, isLong: boolean, sizeUsd: number) {
    // Direction and size are encrypted together in the browser/test, with one proof.
    const input = await fhevm.client.encryptValues({
      values: [
        { type: 'ebool', value: isLong },
        { type: 'euint64', value: usd(sizeUsd) },
      ],
      contractAddress: desk.address,
      userAddress: trader.account.address,
    });
    const [isLongHandle, sizeHandle] = input.encryptedValues;
    const d = await asTrader(desk);
    await d.write.setPosition([isLongHandle, sizeHandle, input.inputProof]);
  }

  async function traderDecrypt64(desk: Desk, handle: `0x${string}`) {
    return await fhevm.helpers.decryptUint64({
      euint64: handle,
      contractAddress: desk.address,
      userAddress: trader.account.address,
      options: await permit(),
    });
  }

  async function checkAndSettle(desk: Desk, requester = trader) {
    const d = await viem.getContractAt('BlindDesk', desk.address, { client: { wallet: requester } });
    await d.write.requestCheck([trader.account.address]);
    const [, , , , pendingOutcome] = await desk.read.getEncryptedState([trader.account.address]);
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint8WithSignatures({
      euint8: pendingOutcome,
    });
    await desk.write.settleCheck([
      trader.account.address,
      checkSignaturesArgs.abiEncodedCleartexts,
      checkSignaturesArgs.decryptionProof,
    ]);
    const [status] = await desk.read.getAccount([trader.account.address]);
    return { outcome: clearValue, status };
  }

  void it('opens a challenge with an encrypted start balance only the trader can read', async function () {
    const { desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);

    const [status, tierId, , entryPrice] = await desk.read.getAccount([trader.account.address]);
    assert.equal(status, STATUS.Active);
    assert.equal(tierId, 0);
    assert.equal(entryPrice, BTC);

    const [cash] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await traderDecrypt64(desk, cash), START);
  });

  void it('the firm cannot decrypt the trader balance', async function () {
    const { desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);
    const [cash] = await desk.read.getEncryptedState([trader.account.address]);

    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: cash,
        contractAddress: desk.address,
        userAddress: firm.account.address,
        options: await permit(),
      }),
    );
  });

  void it('a long position gains when the price rises and passes the challenge', async function () {
    const { oracle, desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);

    await setPosition(desk, true, 20_000); // long 20k
    await oracle.write.setPrice([px(105_000)]); // +5% => +1,000

    await (await asTrader(desk)).write.markEquity();
    const [, , , lastEquity] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await traderDecrypt64(desk, lastEquity), usd(11_000));

    const { outcome, status } = await checkAndSettle(desk);
    assert.equal(outcome, 1);
    assert.equal(status, STATUS.Passed);
  });

  void it('a short position loses when the price rises and breaches the max loss', async function () {
    const { oracle, desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);

    await setPosition(desk, false, 20_000); // short 20k
    await oracle.write.setPrice([px(106_000)]); // +6% => -1,200

    const { outcome, status } = await checkAndSettle(desk);
    assert.equal(outcome, 2);
    assert.equal(status, STATUS.Failed);
  });

  void it('a short position gains when the price falls', async function () {
    const { oracle, desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);

    await setPosition(desk, false, 10_000); // short 10k
    await oracle.write.setPrice([px(98_000)]); // -2% => +200

    await (await asTrader(desk)).write.markEquity();
    const [, , , lastEquity] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await traderDecrypt64(desk, lastEquity), usd(10_200));

    const { outcome, status } = await checkAndSettle(desk);
    assert.equal(outcome, 0);
    assert.equal(status, STATUS.Active);
  });

  void it('realises PnL when the position is replaced', async function () {
    const { oracle, desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);

    await setPosition(desk, true, 10_000);
    await oracle.write.setPrice([px(103_000)]); // +3% => +300
    await setPosition(desk, true, 0); // close (looks like any other update on-chain)

    const [cash] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await traderDecrypt64(desk, cash), usd(10_300));

    await oracle.write.setPrice([px(90_000)]); // flat: price moves don't matter
    await (await asTrader(desk)).write.markEquity();
    const [, , , lastEquity] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await traderDecrypt64(desk, lastEquity), usd(10_300));
  });

  void it('clamps oversized positions to the tier cap without revealing it', async function () {
    const { desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);

    await setPosition(desk, true, 1_000_000);
    const [, , size] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await traderDecrypt64(desk, size), MAX_POSITION);
  });

  void it('rejects stale oracle prices', async function () {
    const { desk } = await deploy();
    await networkHelpers.time.increase(301);
    await assert.rejects((await asTrader(desk)).write.openChallenge([0]), /StalePrice/);
  });

  void it('limits how often outsiders can request checks, but not the trader', async function () {
    const { desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);

    await checkAndSettle(desk, outsider);
    const outsiderDesk = await viem.getContractAt('BlindDesk', desk.address, { client: { wallet: outsider } });
    await assert.rejects(outsiderDesk.write.requestCheck([trader.account.address]), /CheckCooldown/);

    // The trader can always check themselves.
    const { outcome } = await checkAndSettle(desk, trader);
    assert.equal(outcome, 0);
  });

  void it('rejects a forged outcome', async function () {
    const { oracle, desk } = await deploy();
    await (await asTrader(desk)).write.openChallenge([0]);
    await setPosition(desk, false, 20_000);
    await oracle.write.setPrice([px(106_000)]); // breached

    await (await asTrader(desk)).write.requestCheck([trader.account.address]);
    const [, , , , pendingOutcome] = await desk.read.getEncryptedState([trader.account.address]);
    const { checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint8WithSignatures({ euint8: pendingOutcome });

    // Claim "active" (0) instead of the real "breached" result, reusing the real proof.
    const forged = ('0x' + '0'.repeat(64)) as `0x${string}`;
    await assert.rejects(
      desk.write.settleCheck([trader.account.address, forged, checkSignaturesArgs.decryptionProof]),
    );
  });

  void it('only the firm can create tiers and tier rules are validated', async function () {
    const { desk } = await deploy();
    const d = await asTrader(desk);
    await assert.rejects(d.write.createTier([START, TARGET, MAX_LOSS, MAX_POSITION]), /NotFirm/);
    await assert.rejects(desk.write.createTier([START, TARGET, START, MAX_POSITION]), /InvalidTierRules/);
  });
});
