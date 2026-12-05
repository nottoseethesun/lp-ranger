/**
 * @file test/stale-ledger-holds-no-move.test.js
 * @description A check that finds the position's LP Position Accounting
 * Ledger behind still makes its rebalance. It marks the scan pass that
 * builds the ledger as waiting (`_scanWaiting`, set by `ledgerFigures` in
 * src/bot/bot-pnl-updater.js), and the bot loop starts that pass when the
 * check ends. A pass started during the check would be running when the
 * check decides its move, and `checkStateGates`
 * (src/bot/bot-cycle-gates.js) would hold the rebalance back. After a
 * pass that ended without the Lifetime figures ready, a check asks for no
 * pass at all: the 30-minute retry does, so passes that cannot build the
 * ledger do not follow one another.
 *
 * The NFT reads as someone else's, so the rebalance stops at its first
 * step, reading who owns it: that read is the proof it started.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

// Before anything that reads a price loads: prices come from a fixed table.
require("./helpers/price-stand-ins");
const { ADDR, _poll } = require("./_bot-loop-helpers");
const { claimScanStart } = require("../src/bot/scan-state");
const { createPnlTracker } = require("../src/bot/pnl-tracker");

/**
 * One whole check of an out-of-range position whose ledger is behind,
 * with its P&L, as every check the bot runs reads the ledger with it.
 *
 * @param {object} [state]  Laid on the position's bot state.
 * @returns {Promise<{r: object, botState: object, started: string[],
 *   ownerReads: number}>}  The check's answer, the state it left, the
 *   passes started during it, and the reads of who owns the NFT, one
 *   for each rebalance begun.
 */
async function checkWith(state = {}) {
  let ownerReads = 0;
  const started = [];
  const botState = { rebalanceOutOfRangeThresholdPercent: 0, ...state };
  /*- As the bot loop's: claiming the pass marks the scan running, the
   *  state the move's gate refuses. */
  botState._triggerScan = async () => {
    if (claimScanStart(botState)) started.push("pass");
  };
  const tracker = createPnlTracker({ initialDeposit: 100 });
  tracker.openEpoch({
    entryValue: 100,
    entryPrice: 1,
    lowerPrice: 0.8,
    upperPrice: 1.2,
    token0UsdPrice: 0.001,
    token1UsdPrice: 0.0005,
  });
  const { r } = await _poll(600, {
    botState,
    tracker,
    getConfig: (k) =>
      ({ slippagePct: 0.5, rebalanceOutOfRangeThresholdPercent: 0 })[k],
    setupDeps: (d) => {
      d.dispatch[ADDR.pm].ownerOf = async () => {
        ownerReads += 1;
        return "0x4444444444444444444444444444444444444444";
      };
    },
  });
  return { r, botState, started, ownerReads };
}

describe("a check that finds the position's ledger behind", () => {
  it("still starts its rebalance, and leaves the scan pass to start when the check ends", async () => {
    const { r, botState, started, ownerReads } = await checkWith();
    assert.equal(
      botState._scanWaiting,
      true,
      "the pass waits for the end of the check",
    );
    assert.deepEqual(started, [], "no pass started during the check");
    assert.notEqual(r.scanRunning, true, "no scan held the rebalance back");
    assert.equal(ownerReads, 1, "the rebalance started");
  });

  it("asks for no pass after one that ended without the Lifetime figures ready, and still starts its rebalance", async () => {
    /*- As on a first start, while the ledgers wait for a position not yet
     *  started: the 30-minute retry asks, not every check. */
    const { botState, started, ownerReads } = await checkWith({
      lifetimeScanComplete: false,
    });
    assert.notEqual(botState._scanWaiting, true, "no pass waits");
    assert.deepEqual(started, []);
    assert.equal(ownerReads, 1, "the rebalance started");
  });
});
