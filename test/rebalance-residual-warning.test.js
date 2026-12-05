/**
 * @file test/rebalance-residual-warning.test.js
 * @description The "Residual Above Threshold" dialog after a rebalance
 *   whose corrective swaps could not get under the dust threshold. The
 *   rebalance leaves the warning due on the position's state
 *   (`_applyRebalanceResult`, src/bot/bot-recorder.js, through
 *   src/bot/bot-recorder-patch.js); the end of the scan pass that follows
 *   publishes it once the position's LP Position Accounting Ledger is
 *   built to the rebalance's mint, with the position's Wallet Residual
 *   through that block (`publishDueResidualWarning`,
 *   src/bot/residual-warning.js).
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const config = require("../src/lib/config");
const { compositeKey } = require("../src/lib/bot-config-v2");
const { _setSinkForTests } = require("../src/lib/log");
const { _applyRebalanceResult } = require("../src/bot/bot-recorder");
const {
  emptyLedger,
  writeLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const { publishDueResidualWarning } = require("../src/bot/residual-warning");

const WALLET = "0x1111111111111111111111111111111111111111";
const POOL = "0x3333333333333333333333333333333333333333";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const TX = "0x" + "ab".repeat(32);
const TOKEN_ID = "2";
const KEY = compositeKey(
  config.CHAIN_NAME,
  WALLET,
  config.POSITION_MANAGER,
  TOKEN_ID,
);
const MINT_BLOCK = 900;
const POSITION = { tokenId: TOKEN_ID, token0: WPLS, token1: HEX };

/** What the corrective swaps reported, as the rebalance carries it. */
const REPORTED = { iterations: 3, imbalanceUsd: 31.8, thresholdUsd: 0.99 };

/** The recorder's deps, collecting each state patch. */
function recorderDeps(patches) {
  return {
    position: { tokenId: "1" },
    _rebalanceEvents: [],
    _botState: {},
    throttle: { getState: () => ({}) },
    updateBotState: (p) => patches.push(p),
  };
}

/** A successful rebalance's result, with or without the warning. */
function rebalanceResult(warning) {
  return {
    newTokenId: 2n,
    newTickLower: 0,
    newTickUpper: 0,
    amount0Minted: 0n,
    amount1Minted: 0n,
    blockNumber: MINT_BLOCK,
    decimals0: 0,
    decimals1: 0,
    token0UsdPrice: 2,
    token1UsdPrice: 3,
    ...(warning ? { residualWarning: warning } : {}),
  };
}

describe("a rebalance leaves the Residual Above Threshold warning due", () => {
  it("with what its figure needs later, and publishes no warning yet", () => {
    const patches = [];
    _applyRebalanceResult(recorderDeps(patches), rebalanceResult(REPORTED));
    assert.equal(
      patches.some((p) => p.residualWarning),
      false,
      "nothing shown before the ledger reaches the mint",
    );
    const due = patches.find((p) => p._residualWarningDue)._residualWarningDue;
    assert.equal(due.iterations, 3);
    assert.equal(due.imbalanceUsd, 31.8);
    assert.equal(due.thresholdUsd, 0.99);
    assert.ok(due.at, "an `at` for the dashboard to show it once by");
    assert.equal(due.mintBlock, MINT_BLOCK);
    assert.equal(due.price0, 2);
    assert.equal(due.price1, 3);
  });

  it("sets none when the rebalance reported nothing above the threshold, so an older one never outlives it", () => {
    const patches = [];
    _applyRebalanceResult(recorderDeps(patches), rebalanceResult(null));
    const patch = patches.find((p) => "_residualWarningDue" in p);
    assert.equal(patch._residualWarningDue, null);
    assert.equal(
      patches.some((p) => p.residualWarning),
      false,
    );
  });
});

describe("the end of the scan pass publishes the warning", () => {
  let dir;
  let restoreSink;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "residual-warning-"));
    // TEST-ONLY: the module's log lines are kept off the test's output.
    restoreSink = _setSinkForTests({
      log: () => {},
      warn: () => {},
      error: () => {},
    });
  });
  afterEach(() => {
    restoreSink();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /*- The position took 100 WPLS and 10 HEX that were no position's into
   *  its mint at block 900 and holds 4 WPLS and 2 HEX of them after it; a
   *  fee collected at block 950, after the mint, is not counted. */
  const entry = (kind, coin, amount, block, more = {}) => ({
    kind,
    block,
    txHash: TX,
    coin,
    amount: String(amount),
    ...more,
  });
  const ENTRIES = [
    entry("foundInWallet", WPLS, 100, MINT_BLOCK, { usd: 200 }),
    entry("foundInWallet", HEX, 10, MINT_BLOCK, { usd: 30 }),
    entry("intoPosition", WPLS, 96, MINT_BLOCK, { tokenId: TOKEN_ID }),
    entry("intoPosition", HEX, 8, MINT_BLOCK, { tokenId: TOKEN_ID }),
    entry("fromPosition", WPLS, 7, 950, { tokenId: TOKEN_ID }),
  ];

  /** Write the position's ledger, built to a block. */
  function writeLedgerTo(lastBlock) {
    const ledger = emptyLedger(lastBlock, {
      address: POOL,
      token0: WPLS,
      token1: HEX,
      fee: 10000,
    });
    ledger.entries = ENTRIES.filter((e) => e.block <= lastBlock);
    assert.equal(writeLedger(KEY, ledger, dir), true);
  }

  /** The position's state with the warning due, and the patches sent. */
  function withDue() {
    const patches = [];
    const botState = {
      _residualWarningDue: {
        ...REPORTED,
        at: "2026-12-05T10:00:00.000Z",
        mintBlock: MINT_BLOCK,
        decimals0: 0,
        decimals1: 0,
        price0: 2,
        price1: 3,
      },
    };
    const updateState = (p) => {
      patches.push(p);
      Object.assign(botState, p);
    };
    return { botState, updateState, patches };
  }

  const publish = (s) =>
    publishDueResidualWarning({
      botState: s.botState,
      updateState: s.updateState,
      address: WALLET,
      position: POSITION,
      dir,
    });

  it("waits while the ledger is not built to the rebalance's mint, and keeps it due", () => {
    writeLedgerTo(MINT_BLOCK - 1);
    const s = withDue();
    assert.equal(publish(s), false);
    assert.deepEqual(s.patches, []);
    assert.ok(s.botState._residualWarningDue, "still due");
  });

  it("waits while the position has no ledger yet", () => {
    const s = withDue();
    assert.equal(publish(s), false);
    assert.deepEqual(s.patches, []);
  });

  it("publishes once the ledger holds the mint, with the Wallet Residual through that block, and takes it off due", () => {
    writeLedgerTo(1000);
    const s = withDue();
    assert.equal(publish(s), true);
    assert.equal(s.botState._residualWarningDue, null);
    // 4 WPLS × $2 + 2 HEX × $3: the fee collected after the mint is not counted.
    assert.deepEqual(s.botState.residualWarning, {
      ...REPORTED,
      at: "2026-12-05T10:00:00.000Z",
      walletResidualUsd: 14,
    });
  });

  it("publishes nothing when nothing is due", () => {
    writeLedgerTo(1000);
    const patches = [];
    assert.equal(
      publishDueResidualWarning({
        botState: {},
        updateState: (p) => patches.push(p),
        address: WALLET,
        position: POSITION,
        dir,
      }),
      false,
    );
    assert.deepEqual(patches, []);
  });
});
