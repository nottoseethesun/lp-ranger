/**
 * @file test/residual-cleanup-poll.test.js
 * @description Through a whole check (`pollCycle`, src/bot/bot-cycle.js):
 * an armed Automatic Residual Cleanup reads the wallet again once its
 * rebalance holds the lock, because `_decideRebalance` hands
 * `confirmResidualCleanup` (src/bot/bot-cycle-residual.js) to
 * `_executeAndRecord`. The wallet holds none of the pool's coins here, so
 * no rebalance is sent, and the cleanup comes down.
 *
 * The NFT reads as someone else's, so a rebalance that started would stop
 * at its first step, reading who owns it: no such read is the proof none
 * started.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

// Before anything that reads a price loads: prices come from a fixed table.
require("./helpers/price-stand-ins");
const { ADDR, _poll } = require("./_bot-loop-helpers");

describe("an armed cleanup, through a whole check", () => {
  it("reads the wallet again and sends no rebalance when the coins are gone", async () => {
    let ownerReads = 0;
    // As `checkResidualCleanup` leaves a position it armed.
    const botState = {
      rebalanceOutOfRangeThresholdPercent: 0,
      forceRebalance: true,
      residualCleanupInProgress: true,
    };
    const { r } = await _poll(600, {
      botState,
      getConfig: (k) =>
        ({ slippagePct: 0.5, rebalanceOutOfRangeThresholdPercent: 0 })[k],
      setupDeps: (d) => {
        d.dispatch[ADDR.pm].ownerOf = async () => {
          ownerReads += 1;
          return "0x4444444444444444444444444444444444444444";
        };
      },
    });
    assert.equal(ownerReads, 0, "no rebalance started");
    assert.equal(r.rebalanced, false);
    assert.equal(r.cleanupSkipped, true);
    assert.equal(botState.residualCleanupInProgress, false);
    assert.notEqual(botState.residualCleanupUsed, true, "not counted as used");
  });
});
