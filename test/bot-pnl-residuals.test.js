/**
 * @file test/bot-pnl-residuals.test.js
 * @description Behaviour test for the Wallet Residual in
 * `overridePnlWithRealValues`. The position's own coins in the wallet,
 * from its LP Position Accounting Ledger, are credited to the LP side of
 * the lifetime HODL IL comparison (gross credit:
 * `IL = (lpValue + residualValueUsd) − hodlValue`), measured against the
 * coins put in less those taken out, from the same read. The current
 * figure, which the Impermanent Loss Guard measures with, counts no coin
 * in the wallet, so the comparison is even. While the ledger is not
 * current, the snapshot holds no Wallet Residual, no lifetime figure and
 * no Total Lifetime Deposit.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("assert");
const { overridePnlWithRealValues } = require("../src/bot/bot-pnl-updater");
const { _resetForTest } = require("../src/bot/gecko-rate-limit");

let _originalFetch;
beforeEach(() => {
  _originalFetch = globalThis.fetch;
  _resetForTest();
  globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });
});
afterEach(() => {
  globalThis.fetch = _originalFetch;
});

/** The ledger's figures: `residual` its holdings, 25/125 coins put in. */
const ledgerWith = (residual, depositUsd = 500) => ({
  current: true,
  residual,
  held: { amount0: 25, amount1: 125 },
  depositUsd,
  usedFallback: false,
});

const NO_RESIDUAL = { amount0: 0, amount1: 0, usd0: 0, usd1: 0, usd: 0 };

describe("bot-pnl-updater: the Wallet Residual credits the LP side of IL", () => {
  const pos = { liquidity: 1000n, tickLower: -600, tickUpper: 600 };
  const pool = { tick: 0, decimals0: 18, decimals1: 18 };
  const baseline = {
    entryValue: 500,
    hodlAmount0: 25,
    hodlAmount1: 125,
    token0UsdPrice: 10,
    token1UsdPrice: 2,
  };
  const mkSnap = () => ({
    liveEpoch: { entryValue: 500 },
    closedEpochs: [{ hodlAmount0: 25, hodlAmount1: 125 }],
    initialDeposit: 500,
    totalGas: 0,
  });

  it("lifetimeIL increases by residualValueUsd, totalIL does not; currentValue stays LP-only", async () => {
    const deps = { _botState: { hodlBaseline: baseline } };
    const snap0 = mkSnap();
    const snap1 = mkSnap();
    await overridePnlWithRealValues(
      snap0,
      deps,
      pos,
      pool,
      10,
      2,
      0,
      ledgerWith(NO_RESIDUAL),
    );
    await overridePnlWithRealValues(
      snap1,
      deps,
      pos,
      pool,
      10,
      2,
      0,
      ledgerWith({
        usd: 63.41,
        usd0: 40,
        usd1: 23.41,
        amount0: 4,
        amount1: 11.705,
      }),
    );
    assert.strictEqual(snap1.residualValueUsd, 63.41);
    assert.strictEqual(snap1.residualAmount1, 11.705);
    /*- IL goes UP by exactly the residual USD value — the LP side carries
     *  credit for the position's coins in the wallet. */
    assert.ok(
      Math.abs(snap1.lifetimeIL - snap0.lifetimeIL - 63.41) < 1e-6,
      `lifetimeIL must rise by residualValueUsd ($63.41); ` +
        `snap0=${snap0.lifetimeIL} snap1=${snap1.lifetimeIL}`,
    );
    assert.ok(
      Math.abs(snap1.totalIL - snap0.totalIL) < 1e-6,
      `totalIL must not move with residualValueUsd; ` +
        `snap0=${snap0.totalIL} snap1=${snap1.totalIL}`,
    );
    /*- currentValue stays LP-only — the residual is its own line item. */
    assert.strictEqual(snap1.currentValue, snap0.currentValue);
    assert.strictEqual(snap1.totalLifetimeDeposit, 500);
  });

  it("residualValueUsd is exposed on snap.ilInputs for the IL/G modal", async () => {
    const deps = { _botState: { hodlBaseline: baseline } };
    const snap = mkSnap();
    await overridePnlWithRealValues(
      snap,
      deps,
      pos,
      pool,
      10,
      2,
      0,
      ledgerWith({
        usd: 9.85,
        usd0: 5,
        usd1: 4.85,
        amount0: 0.5,
        amount1: 2.425,
      }),
    );
    assert.strictEqual(snap.ilInputs?.residualValueUsd, 9.85);
  });

  it("holds no Wallet Residual, lifetime figure or Total Lifetime Deposit while the ledger is not current", async () => {
    const deps = { _botState: { hodlBaseline: baseline } };
    const snap = mkSnap();
    await overridePnlWithRealValues(snap, deps, pos, pool, 10, 2, 0, {
      current: false,
    });
    for (const k of [
      "residualValueUsd",
      "residualUsd0",
      "residualUsd1",
      "residualAmount0",
      "residualAmount1",
      "totalLifetimeDeposit",
    ])
      assert.strictEqual(snap[k], null, k);
    assert.strictEqual(snap.lifetimeIL, undefined);
    assert.notStrictEqual(snap.totalIL, undefined, "the Current IL/G stands");
  });

  it("holds no Total Lifetime Deposit while one of its entries has no price", async () => {
    const deps = { _botState: { hodlBaseline: baseline } };
    const snap = mkSnap();
    await overridePnlWithRealValues(
      snap,
      deps,
      pos,
      pool,
      10,
      2,
      0,
      ledgerWith(NO_RESIDUAL, null),
    );
    assert.strictEqual(snap.totalLifetimeDeposit, null);
    assert.notStrictEqual(snap.lifetimeIL, undefined, "the coins are known");
  });
});
