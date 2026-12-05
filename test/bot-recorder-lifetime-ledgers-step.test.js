/**
 * @file test/bot-recorder-lifetime-ledgers-step.test.js
 * @description The Lifetime scan's first step: the build of the wallet's
 *   LP Position Accounting Ledgers (`_scanLifetimePoolData`,
 *   src/bot/bot-recorder-lifetime.js). The scan takes its deposits, the
 *   payer of an addition and a compound's swaps from the ledgers, so:
 *
 *   - the build runs first, in every pass whose rebalance history was
 *     read, also when every figure is already saved;
 *   - while the ledgers are not up to date, the scan works out no figure,
 *     and the Sync badge stays on Syncing for the next scan to try again;
 *   - figures already saved are kept, and recorded as ready, whatever
 *     the build answered.
 *
 *   The build is a stand-in that notes when it ran; the scan's other
 *   steps are the shared mocks (test/helpers/bot-recorder-lifetime-mocks.js).
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const util = require("node:util");
const { _setSinkForTests } = require("../src/lib/log");
const {
  state,
  resetState,
  installMocks,
  restoreMocks,
  makePosition,
  makeBotState,
} = require("./helpers/bot-recorder-lifetime-mocks");

describe("the Lifetime scan's first step, the ledgers' build", () => {
  let _scanLifetimePoolData;
  let order;
  let lines;
  let restoreLog;

  beforeEach(() => {
    resetState();
    installMocks();
    ({ _scanLifetimePoolData } = require("../src/bot/bot-recorder-lifetime"));
    order = [];
    lines = [];
    state.duringRead = () => order.push("chain read");
    restoreLog = _setSinkForTests({
      log: (...a) => lines.push(util.format(...a)),
      warn: (...a) => lines.push(util.format(...a)),
    });
  });

  afterEach(() => {
    restoreLog();
    restoreMocks();
  });

  /** A build that notes it ran, and answers whether it brought them up to date. */
  const buildThat = (upToDate) => async () => {
    order.push("ledgers");
    return upToDate;
  };

  /** One run of the scan for this bot state, with this build. */
  function scan(botState, buildLedgers, chainFound = true) {
    return _scanLifetimePoolData(
      makePosition(),
      botState,
      (patch) => Object.assign(botState, patch),
      [],
      "0xW",
      null,
      "epoch-key",
      null,
      chainFound,
      buildLedgers,
    );
  }

  /** A position with every figure saved, so the scan has none to work out. */
  function everythingSaved() {
    const botState = makeBotState({
      compoundedAmount0: 148.38,
      totalLifetimeDepositUsd: 1704,
    });
    botState.totalLifetimeDepositUsd = 1704;
    return botState;
  }

  it("builds the ledgers first, then reads the chain and works out the figures, once they are up to date", async () => {
    // No Lifetime results saved, so the scan works them out.
    state.cachedHodl = null;
    const botState = makeBotState({});
    await scan(botState, buildThat(true));
    assert.deepEqual(order, ["ledgers", "chain read"]);
    assert.equal(state.classifyCalled, true);
    assert.equal(state.hodlComputed, true);
    assert.equal(state.depositCalled, true);
  });

  it("works out no figure while the ledgers are not up to date, and leaves the Sync badge on Syncing with every request standing", async () => {
    state.cachedHodl = null;
    const botState = makeBotState({});
    botState._needsFullRescan = true;
    botState.totalLifetimeDepositUsd = 1704;
    await scan(botState, buildThat(false));
    assert.deepEqual(order, ["ledgers"]);
    assert.equal(state.scanCalled, false, "no chain read");
    assert.equal(state.classifyCalled, false);
    assert.equal(state.hodlComputed, false);
    assert.equal(state.depositCalled, false);
    // Neither marked ready nor the request answered: the next scan tries.
    assert.notEqual(botState.lifetimeScanComplete, true);
    assert.equal(botState._needsFullRescan, true);
    assert.ok(
      lines.some((l) =>
        l.includes(
          "The Lifetime figures wait for the wallet's LP Position Accounting Ledgers",
        ),
      ),
      lines.join("\n"),
    );
  });

  it("builds the ledgers also when every figure is already saved, and keeps the figures, ready, whatever the build answers", async () => {
    for (const upToDate of [true, false]) {
      order = [];
      const botState = everythingSaved();
      await scan(botState, buildThat(upToDate));
      assert.deepEqual(order, ["ledgers"], String(upToDate));
      assert.equal(state.scanCalled, false);
      assert.equal(botState.lifetimeScanComplete, true, String(upToDate));
    }
  });

  it("builds nothing when the pass did not read the rebalance history", async () => {
    const botState = makeBotState({});
    await scan(botState, buildThat(true), false);
    assert.deepEqual(order, []);
    assert.equal(state.scanCalled, false);
  });
});
