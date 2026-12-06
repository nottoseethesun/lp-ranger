"use strict";

/**
 * @file test/residual-cleanup-confirm.test.js
 * @description An Automatic Residual Cleanup reads the wallet again once
 *   its rebalance holds the lock (`_executeAndRecord`, src/bot/bot-cycle.js,
 *   asking `confirmResidualCleanup`, src/bot/bot-cycle-residual.js). When
 *   the coins are gone meanwhile, no rebalance is sent, the cleanup comes
 *   down, and the lock is free for the next move; when they are still
 *   there, the rebalance goes ahead. Another kind of rebalance never asks.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { _setSinkForTests } = require("../src/lib/log");

const REBALANCER = require.resolve("../src/bot/rebalancer");
const CYCLE = require.resolve("../src/bot/bot-cycle");

/**
 * Load the cycle with the rebalancer's `executeRebalance` replaced by one
 * that records each call and fails, then put the real one back.
 */
function loadCycle(calls) {
  const real = require(REBALANCER);
  const saved = require.cache[REBALANCER].exports;
  require.cache[REBALANCER].exports = {
    ...real,
    executeRebalance: async () => {
      calls.push("executeRebalance");
      return { success: false, error: "stand-in" };
    },
  };
  delete require.cache[CYCLE];
  try {
    return require(CYCLE);
  } finally {
    require.cache[REBALANCER].exports = saved;
    delete require.cache[CYCLE];
  }
}

/** The rebalance lock, counting what it gave out and got back. */
function mkLock() {
  const lock = { held: 0, released: 0 };
  lock.acquire = async () => {
    lock.held++;
    return () => lock.released++;
  };
  lock.pending = () => 0;
  return lock;
}

/** The cycle's view of one running position, a cleanup armed or not. */
function mkDeps(lock, state) {
  const emitted = [];
  return {
    deps: {
      signer: { getAddress: async () => "0x" + "11".repeat(20) },
      position: {
        tokenId: "42",
        token0: "0x" + "aa".repeat(20),
        token1: "0x" + "bb".repeat(20),
        fee: 3000,
        liquidity: "5000",
        tickLower: -600,
        tickUpper: 600,
      },
      throttle: { recordRebalance() {}, getState: () => ({}) },
      _botState: { running: true, ...state },
      _getConfig: () => undefined,
      _rebalanceLock: lock,
      updateBotState: (p) => emitted.push(p),
    },
    emitted,
  };
}

let _restoreSink = null;
beforeEach(() => {
  // TEST-ONLY: the cycle's log lines are kept off the test's output.
  _restoreSink = _setSinkForTests({
    log: () => {},
    warn: () => {},
    error: () => {},
  });
});
afterEach(() => _restoreSink());

describe("a cleanup reads the wallet again once it holds the lock", () => {
  it("sends no rebalance when the coins are gone, comes down, and frees the lock", async () => {
    const calls = [];
    const { _executeAndRecord } = loadCycle(calls);
    const lock = mkLock();
    const { deps, emitted } = mkDeps(lock, {
      forceRebalance: true,
      residualCleanupInProgress: true,
    });
    let asked = 0;
    const out = await _executeAndRecord(deps, {}, async () => {
      asked++;
      assert.equal(lock.held, 1, "asked while the lock is held");
      return false;
    });
    assert.equal(asked, 1);
    assert.deepEqual(calls, [], "no rebalance sent");
    assert.equal(out.rebalanced, false);
    assert.equal(out.cleanupSkipped, true);
    assert.equal(deps._botState.residualCleanupInProgress, false);
    assert.equal(deps._botState.residualCleanupUsed, undefined, "not used");
    assert.equal(deps._botState.rebalanceInProgress, false);
    assert.ok(emitted.some((p) => p.residualCleanupInProgress === false));
    assert.equal(lock.released, 1, "the lock is free again");
  });

  it("goes ahead when the coins are still there", async () => {
    const calls = [];
    const { _executeAndRecord } = loadCycle(calls);
    const { deps } = mkDeps(mkLock(), {
      forceRebalance: true,
      residualCleanupInProgress: true,
    });
    await _executeAndRecord(deps, {}, async () => true);
    assert.deepEqual(calls, ["executeRebalance"]);
  });

  it("is never asked for another kind of rebalance", async () => {
    const calls = [];
    const { _executeAndRecord } = loadCycle(calls);
    const { deps } = mkDeps(mkLock(), { forceRebalance: true });
    let asked = 0;
    await _executeAndRecord(deps, {}, async () => {
      asked++;
      return false;
    });
    assert.equal(asked, 0);
    assert.deepEqual(calls, ["executeRebalance"]);
  });
});
