"use strict";

/**
 * @file test/rebalance-success-alert.test.js
 * @description The Telegram alert for a successful rebalance names the
 *   mint's transaction.
 *
 *   A rebalance's result lists its transactions in the order they were
 *   sent, the mint last. The alert read the list as if it were an object
 *   with a `mint` field, found nothing there, and so never wrote its
 *   "TX:" line. The rebalance cycle (`_executeAndRecord`,
 *   src/bot/bot-cycle.js) is driven here with the rebalance itself and the
 *   recorder's writes stood in for, and the alert it sends is captured.
 *
 *   The same cycle stores the rebalance's Activity Log figure the moment
 *   it succeeds, before the rebalance log is written, and hands it on to
 *   the bot's own record of the event and to the pool's event cache; the
 *   records it writes are captured too.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const REBALANCER = require.resolve("../src/bot/rebalancer");
const RECORDER = require.resolve("../src/bot/bot-recorder");
const LOG = require.resolve("../src/bot/rebalance-log");
const TELEGRAM = require.resolve("../src/lib/telegram-notifications/telegram");
const PNL = require.resolve("../src/bot/bot-pnl-updater");
const CYCLE = require.resolve("../src/bot/bot-cycle");

/**
 * Load the cycle with chosen exports of its dependencies replaced, then
 * put the real exports back, as test/spent-gas.test.js does.
 */
function loadCycleWith(stand) {
  const saved = {};
  for (const [p, over] of Object.entries(stand)) {
    const real = require(p);
    saved[p] = require.cache[p].exports;
    require.cache[p].exports = { ...real, ...over };
  }
  delete require.cache[CYCLE];
  try {
    return require(CYCLE);
  } finally {
    for (const p of Object.keys(saved)) require.cache[p].exports = saved[p];
    delete require.cache[CYCLE];
  }
}

/**
 * The cycle's view of one position, with its saved settings.
 * @param {object} [settings]  The position's settings, by key.
 */
function cycleDeps(settings = {}) {
  return {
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
    throttle: {
      recordRebalance() {},
      getState: () => ({ dailyCount: 1 }),
    },
    _botState: {},
    _getConfig: (key) => settings[key],
    updateBotState: () => {},
  };
}

describe("the rebalance-succeeded alert", () => {
  it("names the mint's transaction, the last of the rebalance's", async () => {
    const alerts = [];
    const { _executeAndRecord } = loadCycleWith({
      [REBALANCER]: {
        executeRebalance: async () => ({
          success: true,
          newTokenId: 43n,
          oldTokenId: 42n,
          txHashes: ["0xdrain", "0xswap", "0xmint"],
          gasCostWei: 0n,
        }),
        enrichResultUsd: async () => {},
      },
      [LOG]: { appendLog: () => {} },
      [RECORDER]: {
        _closePnlEpoch: async () => {},
        _recordResidual: () => {},
        _applyRebalanceResult: () => {},
      },
      [PNL]: { fetchTokenPrices: async () => ({ price0: 1, price1: 1 }) },
      [TELEGRAM]: {
        notify: (type, details) => alerts.push({ type, details }),
      },
    });
    const out = await _executeAndRecord(cycleDeps(), {});
    assert.equal(out.rebalanced, true);
    const success = alerts.filter((a) => a.type === "rebalanceSuccess");
    assert.equal(success.length, 1);
    assert.equal(success[0].details.txHash, "0xmint");
  });
});

describe("the Activity Log figures of a successful rebalance", () => {
  /*-
   *  What the rebalance read of the wallet: before the drain, after it,
   *  and before the mint. It goes into the rebalance log. The entry's
   *  figures come from the position's ledger, at the scan that follows.
   */
  const READINGS = Object.freeze({
    beforeDrain: { amount0: 100, amount1: 50 },
    afterDrain: { amount0: 1100, amount1: 50 },
    beforeMint: { amount0: 600, amount1: 545 },
  });

  it("are left for the scan that follows: the record is marked before the rebalance log is written, and handed on", async () => {
    const logged = [];
    const applied = [];
    const { _executeAndRecord } = loadCycleWith({
      [REBALANCER]: {
        executeRebalance: async () => ({
          success: true,
          newTokenId: 43n,
          oldTokenId: 42n,
          txHashes: ["0xdrain", "0xmint"],
          blockNumber: 1000,
          gasCostWei: 0n,
          walletReadings: READINGS,
        }),
        enrichResultUsd: async (result) => {
          result.token0UsdPrice = 1;
          result.token1UsdPrice = 1;
        },
      },
      [LOG]: { appendLog: (result) => logged.push(structuredClone(result)) },
      [RECORDER]: {
        _closePnlEpoch: async () => {},
        _recordResidual: () => {},
        _applyRebalanceResult: (_deps, result) => applied.push(result),
      },
      [PNL]: { fetchTokenPrices: async () => ({ price0: 1, price1: 1 }) },
      [TELEGRAM]: { notify: () => {} },
    });
    const out = await _executeAndRecord(cycleDeps(), {});
    assert.equal(out.rebalanced, true);
    // The log entry, the bot's event, and the event cache's entry.
    for (const record of [logged[0], applied[0], out]) {
      assert.equal(record.figuresDue, true);
      assert.equal("historical" in record, false);
    }
    // The log keeps what the rebalance read of the wallet, and its prices.
    assert.deepEqual(logged[0].walletReadings, READINGS);
    assert.equal(logged[0].token0UsdPrice, 1);
    // The answer the event records are made from carries no readings.
    assert.equal("walletReadings" in out, false);
  });
});
