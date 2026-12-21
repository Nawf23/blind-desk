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
const FEE = usd(100);
const SHARE_BPS = 8000n; // 80% of profit
const BTC = px(100_000);

const STATUS = { None: 0, Active: 1, Passed: 2, Failed: 3 } as const;

void describe('BlindDesk', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const [firm, trader, outsider, broke] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  // A decryption permit must have started both on the chain's clock and on this computer's clock.
  // Tests move the chain clock, so we start the permit a minute before the earlier of the two.
  async function permit() {
    const block = await publicClient.getBlock();
    const wallClock = BigInt(Math.floor(Date.now() / 1000));
    const earliest = block.timestamp < wallClock ? block.timestamp : wallClock;
    return { validity: { startTimestamp: earliest - 60n, durationDays: 1 } };
  }

  async function deploy(fee = FEE) {
    const oracle = await viem.deployContract('MockPriceOracle', [BTC]);
    const token = await viem.deployContract('TestConfidentialDollar', [usd(1_000_000)]);
    const desk = await viem.deployContract('BlindDesk', [oracle.address, token.address, Number(SHARE_BPS), 300n, 3600n]);
    await desk.write.createTier([START, TARGET, MAX_LOSS, MAX_POSITION, fee]);

    // The firm funds the payout vault with 10,000 test dollars (an encrypted transfer).
    const funding = await fhevm.helpers.encryptUint64({
      value: usd(10_000),
      contractAddress: token.address,
      userAddress: firm.account.address,
    });
    await token.write.confidentialTransfer([desk.address, funding.externalEuint64, funding.inputProof]);
    return { oracle, token, desk };
  }

  type Deployed = Awaited<ReturnType<typeof deploy>>;
  type Desk = Deployed['desk'];

  async function as(contract: { address: `0x${string}` }, name: 'BlindDesk' | 'TestConfidentialDollar', wallet = trader) {
    return await viem.getContractAt(name as 'BlindDesk', contract.address, { client: { wallet } });
  }

  /** Trader claims test dollars, lets the desk pull the fee, and opens a challenge. */
  async function open({ token, desk }: Deployed, wallet = trader, fund = true) {
    const t = await viem.getContractAt('TestConfidentialDollar', token.address, { client: { wallet } });
    if (fund) await t.write.faucet();
    const until = (await publicClient.getBlock()).timestamp + 86_400n;
    await t.write.setOperator([desk.address, Number(until)]);
    const d = await viem.getContractAt('BlindDesk', desk.address, { client: { wallet } });
    await d.write.openChallenge([0]);
  }

  async function setPosition(desk: Desk, isLong: boolean, sizeUsd: number, keep = false, wallet = trader) {
    const input = await fhevm.client.encryptValues({
      values: [
        { type: 'ebool', value: isLong },
        { type: 'euint64', value: usd(sizeUsd) },
        { type: 'ebool', value: keep },
      ],
      contractAddress: desk.address,
      userAddress: wallet.account.address,
    });
    const [isLongHandle, sizeHandle, keepHandle] = input.encryptedValues;
    const d = await as(desk, 'BlindDesk', wallet);
    await d.write.setPosition([isLongHandle, sizeHandle, keepHandle, input.inputProof]);
  }

  async function decrypt64(contract: `0x${string}`, handle: `0x${string}`, wallet = trader) {
    return await fhevm.helpers.decryptUint64({
      euint64: handle,
      contractAddress: contract,
      userAddress: wallet.account.address,
      options: await permit(),
    });
  }

  async function checkAndSettle(desk: Desk, requester = trader, subject = trader) {
    const d = await viem.getContractAt('BlindDesk', desk.address, { client: { wallet: requester } });
    await d.write.requestCheck([subject.account.address]);
    const [, , , , pendingOutcome] = await desk.read.getEncryptedState([subject.account.address]);
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint8WithSignatures({
      euint8: pendingOutcome,
    });
    await desk.write.settleCheck([
      subject.account.address,
      checkSignaturesArgs.abiEncodedCleartexts,
      checkSignaturesArgs.decryptionProof,
    ]);
    const [status] = await desk.read.getAccount([subject.account.address]);
    return { outcome: clearValue, status };
  }

  async function markAndReadEquity(desk: Desk, wallet = trader) {
    await (await as(desk, 'BlindDesk', wallet)).write.markEquity();
    const [, , , lastEquity] = await desk.read.getEncryptedState([wallet.account.address]);
    return await decrypt64(desk.address, lastEquity, wallet);
  }

  async function decryptFunded(desk: Desk, wallet = trader) {
    const handle = await desk.read.getFunded([wallet.account.address]);
    return await fhevm.helpers.decryptBool({
      ebool: handle,
      contractAddress: desk.address,
      userAddress: wallet.account.address,
      options: await permit(),
    });
  }

  void it('opening a challenge pulls the fee privately and starts an encrypted balance', async function () {
    const deployed = await deploy();
    await open(deployed);

    const [status, tierId, , entryPrice] = await deployed.desk.read.getAccount([trader.account.address]);
    assert.equal(status, STATUS.Active);
    assert.equal(tierId, 0);
    assert.equal(entryPrice, BTC);

    const [cash] = await deployed.desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await decrypt64(deployed.desk.address, cash), START);
    assert.equal(await decryptFunded(deployed.desk), true);

    // 1,000 from the faucet minus the 100 fee.
    const wallet = await deployed.token.read.confidentialBalanceOf([trader.account.address]);
    assert.equal(await decrypt64(deployed.token.address, wallet), usd(900));
  });

  void it('a trader who cannot pay the fee cannot trade or pass, and looks like any idle account', async function () {
    const deployed = await deploy();
    const { desk, oracle } = deployed;
    await open(deployed, broke, false); // no faucet: zero balance, the fee transfer silently moves 0

    const [status] = await desk.read.getAccount([broke.account.address]);
    assert.equal(status, STATUS.Active); // looks like any other challenge on-chain
    assert.equal(await decryptFunded(desk, broke), false); // only the trader can read why

    // Even a max-size long on a +20% move does nothing: the position stays at 0.
    await setPosition(desk, true, 50_000, false, broke);
    const [, , size] = await desk.read.getEncryptedState([broke.account.address]);
    assert.equal(await decrypt64(desk.address, size, broke), 0n);
    await oracle.write.setPrice([px(120_000)]);
    assert.equal(await markAndReadEquity(desk, broke), START);

    // An outsider's check reads "still active", the same as for a funded trader who hasn't traded.
    const { outcome, status: after } = await checkAndSettle(desk, outsider, broke);
    assert.equal(outcome, 0);
    assert.equal(after, STATUS.Active);

    // The trader can end it and start again once they have test dollars.
    const d = await as(desk, 'BlindDesk', broke);
    await d.write.endChallenge();
    const [ended] = await desk.read.getAccount([broke.account.address]);
    assert.equal(ended, STATUS.Failed);
    await open(deployed, broke, true);
    assert.equal(await decryptFunded(desk, broke), true);
  });

  void it('opening without letting the desk collect the fee is refused', async function () {
    const { desk, token } = await deploy();
    const t = await viem.getContractAt('TestConfidentialDollar', token.address, { client: { wallet: trader } });
    await t.write.faucet();
    await assert.rejects((await as(desk, 'BlindDesk')).write.openChallenge([0]), /NotOperator/);
  });

  void it('free tiers need no token approval', async function () {
    const { desk } = await deploy(0n);
    await (await as(desk, 'BlindDesk')).write.openChallenge([0]);
    const [cash] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await decrypt64(desk.address, cash), START);
  });

  void it('the firm cannot decrypt the trader balance', async function () {
    const deployed = await deploy();
    await open(deployed);
    const [cash] = await deployed.desk.read.getEncryptedState([trader.account.address]);
    await assert.rejects(decrypt64(deployed.desk.address, cash, firm));
  });

  void it('passing pays back the fee plus 80% of profit as an encrypted amount only the trader can read', async function () {
    const deployed = await deploy();
    const { oracle, desk, token } = deployed;
    await open(deployed);

    await setPosition(desk, true, 20_000); // long 20k
    await oracle.write.setPrice([px(105_000)]); // +5% => +1,000
    assert.equal(await markAndReadEquity(desk), usd(11_000));

    const { outcome, status } = await checkAndSettle(desk);
    assert.equal(outcome, 1);
    assert.equal(status, STATUS.Passed);

    const payout = await desk.read.getPayout([trader.account.address]);
    assert.equal(await decrypt64(desk.address, payout), usd(100 + 800)); // fee + 80% of 1,000
    await assert.rejects(decrypt64(desk.address, payout, firm));

    const wallet = await token.read.confidentialBalanceOf([trader.account.address]);
    assert.equal(await decrypt64(token.address, wallet), usd(900 + 900));
  });

  void it('a short position loses when the price rises and breaches the max loss (no payout)', async function () {
    const deployed = await deploy();
    await open(deployed);

    await setPosition(deployed.desk, false, 20_000); // short 20k
    await deployed.oracle.write.setPrice([px(106_000)]); // +6% => -1,200

    const { outcome, status } = await checkAndSettle(deployed.desk);
    assert.equal(outcome, 2);
    assert.equal(status, STATUS.Failed);
    assert.equal(BigInt(await deployed.desk.read.getPayout([trader.account.address])), 0n);
  });

  void it('a short position gains when the price falls', async function () {
    const deployed = await deploy();
    await open(deployed);

    await setPosition(deployed.desk, false, 10_000); // short 10k
    await deployed.oracle.write.setPrice([px(98_000)]); // -2% => +200
    assert.equal(await markAndReadEquity(deployed.desk), usd(10_200));

    const { outcome, status } = await checkAndSettle(deployed.desk);
    assert.equal(outcome, 0);
    assert.equal(status, STATUS.Active);
  });

  void it('a decoy keeps the same BTC position, so the result matches never having updated', async function () {
    const deployed = await deploy();
    const { desk, oracle } = deployed;
    await open(deployed);

    await setPosition(desk, true, 20_000); // long 20k at 100k = 0.2 BTC
    await oracle.write.setPrice([px(102_000)]); // +2% => +400
    await setPosition(desk, false, 0, true); // decoy: inputs ignored, position kept

    const [, isLong, size] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(
      await fhevm.helpers.decryptBool({ ebool: isLong, contractAddress: desk.address, userAddress: trader.account.address, options: await permit() }),
      true,
    );
    // Still 0.2 BTC, now worth 20,400.
    assert.equal(await decrypt64(desk.address, size), usd(20_400));

    // Without any update, 100k -> 104k on a 20k long is +800. With the decoy in between it is the same,
    // up to ppm rounding (a few cents at most).
    await oracle.write.setPrice([px(104_000)]);
    const equity = await markAndReadEquity(desk);
    assert.ok(equity <= usd(10_800) && usd(10_800) - equity < usd(0.05), `equity ${equity}`);

    const [, , , , updates] = await desk.read.getAccount([trader.account.address]);
    assert.equal(updates, 2n);
  });

  void it('realises PnL when the position is replaced', async function () {
    const deployed = await deploy();
    const { desk, oracle } = deployed;
    await open(deployed);

    await setPosition(desk, true, 10_000);
    await oracle.write.setPrice([px(103_000)]); // +3% => +300
    await setPosition(desk, true, 0); // close

    const [cash] = await desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await decrypt64(desk.address, cash), usd(10_300));

    await oracle.write.setPrice([px(90_000)]); // flat: price moves don't matter
    assert.equal(await markAndReadEquity(desk), usd(10_300));
  });

  void it('clamps oversized positions to the tier cap without revealing it', async function () {
    const deployed = await deploy();
    await open(deployed);

    await setPosition(deployed.desk, true, 1_000_000);
    const [, , size] = await deployed.desk.read.getEncryptedState([trader.account.address]);
    assert.equal(await decrypt64(deployed.desk.address, size), MAX_POSITION);
  });

  void it('rejects stale oracle prices', async function () {
    const deployed = await deploy();
    await networkHelpers.time.increase(301);
    await assert.rejects(open(deployed), /StalePrice/);
  });

  void it('limits how often outsiders can request checks, but not the trader', async function () {
    const deployed = await deploy();
    await open(deployed);

    await checkAndSettle(deployed.desk, outsider);
    const outsiderDesk = await viem.getContractAt('BlindDesk', deployed.desk.address, { client: { wallet: outsider } });
    await assert.rejects(outsiderDesk.write.requestCheck([trader.account.address]), /CheckCooldown/);

    const { outcome } = await checkAndSettle(deployed.desk, trader);
    assert.equal(outcome, 0);
  });

  void it("a trader's own checks never delay an outsider's check", async function () {
    const deployed = await deploy();
    await open(deployed);

    await checkAndSettle(deployed.desk, trader); // the trader checks themselves while healthy
    const { outcome } = await checkAndSettle(deployed.desk, outsider); // an outsider can still check right away
    assert.equal(outcome, 0);
  });

  void it('caps the profit used for a payout at 5x the profit target', async function () {
    const deployed = await deploy();
    const { oracle, desk } = deployed;
    await open(deployed);

    await setPosition(desk, true, 50_000); // long 50k
    await oracle.write.setPrice([px(120_000)]); // +20% => +10,000 profit
    const { outcome } = await checkAndSettle(desk);
    assert.equal(outcome, 1);

    const payout = await desk.read.getPayout([trader.account.address]);
    assert.equal(await decrypt64(desk.address, payout), usd(100 + 4_000)); // fee + 80% of the 5,000 cap
  });

  void it('the simulated price refuses zero, jumps over 20% and future timestamps', async function () {
    const { oracle } = await deploy();
    await assert.rejects(oracle.write.setPrice([0n]), /InvalidPrice/);
    await assert.rejects(oracle.write.setPrice([px(125_000)]), /PriceStepTooLarge/);
    const now = (await publicClient.getBlock()).timestamp;
    await assert.rejects(oracle.write.setPriceAt([px(101_000), now + 3_600n]), /FuturePublishTime/);
    await oracle.write.setPrice([px(120_000)]); // exactly 20% is allowed
  });

  void it('a trader can end their own challenge, but not while a check is pending', async function () {
    const deployed = await deploy();
    await open(deployed);
    const d = await as(deployed.desk, 'BlindDesk');
    await d.write.requestCheck([trader.account.address]);
    await assert.rejects(d.write.endChallenge(), /CheckAlreadyPending/);
  });

  void it('rejects a forged outcome', async function () {
    const deployed = await deploy();
    await open(deployed);
    await setPosition(deployed.desk, false, 20_000);
    await deployed.oracle.write.setPrice([px(106_000)]); // breached

    await (await as(deployed.desk, 'BlindDesk')).write.requestCheck([trader.account.address]);
    const [, , , , pendingOutcome] = await deployed.desk.read.getEncryptedState([trader.account.address]);
    const { checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint8WithSignatures({ euint8: pendingOutcome });

    const forged = ('0x' + '0'.repeat(63) + '1') as `0x${string}`; // claim "passed"
    await assert.rejects(
      deployed.desk.write.settleCheck([trader.account.address, forged, checkSignaturesArgs.decryptionProof]),
    );
  });

  void it('only the firm can create tiers and tier rules are validated', async function () {
    const { desk } = await deploy();
    const d = await as(desk, 'BlindDesk');
    await assert.rejects(d.write.createTier([START, TARGET, MAX_LOSS, MAX_POSITION, FEE]), /NotFirm/);
    await assert.rejects(desk.write.createTier([START, TARGET, START, MAX_POSITION, FEE]), /InvalidTierRules/);
  });
});
