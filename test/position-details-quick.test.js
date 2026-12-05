/**
 * @file test/position-details-quick.test.js
 * @description Unit tests for pure helper functions in position-details-quick.js.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  _currentPnl,
  _applyPriceOverrides,
  _baselineSummary,
} = require("../src/bot/position-details-quick");

// ── _currentPnl ─────────────────────────────────────────────────────

describe("_currentPnl", () => {
  it("returns nulls when entryValue is 0", () => {
    const r = _currentPnl(null, 100, 0, 5, 1, 1);
    assert.strictEqual(r.priceGainLoss, null);
    assert.strictEqual(r.netPnl, null);
    assert.strictEqual(r.il, null);
  });

  it("computes priceGainLoss and netPnl when entryValue > 0", () => {
    const r = _currentPnl(null, 120, 100, 3, 1, 1);
    assert.strictEqual(r.priceGainLoss, 20);
    assert.strictEqual(r.netPnl, 23); // pgl + fees
    assert.strictEqual(r.il, null);
  });

  it("sends no Wallet Residual, and counts no Fees Left Over in Net P&L, since an unmanaged position has no ledger", () => {
    /*-
     *  Which of the wallet's coins are the position's own is in its LP
     *  Position Accounting Ledger, which only a managed position has. A
     *  compound list saved while it was managed names fees left in the
     *  wallet, but not which of them later left it, so they count for
     *  nothing here: Net P&L is the price change and the unclaimed fees.
     */
    const baseline = { hodlAmount0: 1000, hodlAmount1: 500 };
    const r = _currentPnl(baseline, 120, 100, 3, 1, 1, 0, {
      amount0: 0,
      amount1: 0,
    });
    for (const k of [
      "residualValueUsd",
      "residualUsd0",
      "residualUsd1",
      "residualAmount0",
      "residualAmount1",
    ])
      assert.strictEqual(r[k], null, k);
    assert.strictEqual(r.netPnl, 23, "the price change and the fees alone");
  });

  it("sends no Profit, since an unmanaged position can never have its records", () => {
    /*-
     *  An unmanaged position shows no Profit figure: it can never have
     *  the information. Profit needs LP Ranger's record of each compound.
     */
    const baseline = { hodlAmount0: 1000, hodlAmount1: 500 };
    const r = _currentPnl(baseline, 100, 110, 2, 0.05, 0.04);
    assert.equal(r.il, 30, "the IL/G is still sent");
    assert.equal(Object.hasOwn(r, "profit"), false);
  });

  it("computes IL from baseline when provided", () => {
    const baseline = {
      hodlAmount0: 1000,
      hodlAmount1: 500,
    };
    const r = _currentPnl(baseline, 100, 110, 2, 0.05, 0.04);
    // hodlValue = 1000*0.05 + 500*0.04 = 50 + 20 = 70
    // il = lpValue - hodlValue = 100 - 70 = 30
    assert.strictEqual(r.il, 30);
    assert.strictEqual(r.priceGainLoss, -10);
    assert.strictEqual(r.netPnl, -8); // pgl + fees = -10 + 2
  });

  it("reports no IL when the baseline carries no deposited amounts", () => {
    /*-
     *  A baseline of 0/0 is a HODL side that has not resolved, not a
     *  position that deposited nothing. Comparing against it would
     *  report the entire LP value as gain — "+$200" for a position whose
     *  deposit is simply unknown yet.
     *
     *  So the figure is withheld and the dashboard shows a dash, as on
     *  the managed path: the same guard in `_ilFor`
     *  (src/bot/bot-pnl-il.js) is the one both tiers use.
     */
    const baseline = { hodlAmount0: 0, hodlAmount1: 0 };
    const r = _currentPnl(baseline, 200, 200, 10, 1, 1);
    assert.strictEqual(r.il, null);
  });

  it("handles negative price gain with fees", () => {
    const r = _currentPnl(null, 80, 100, 5, 1, 1);
    assert.strictEqual(r.priceGainLoss, -20);
    assert.strictEqual(r.netPnl, -15); // -20 + 5
  });

  // ── Unmanaged old LPs ──────────────────────────────────────────────────
  // When a user views an unmanaged position whose mint date is too old for
  // GeckoTerminal to have OHLCV (or pre-pool-creation), the historical price
  // fetch returns 0 → entryValue = 0. But the on-chain mint amounts are still
  // available in baseline.hodlAmount0/1. The Current panel must still show
  // value, IL/G and fees (only priceGainLoss/netPnl can be null since they
  // require entryValue). If a future change collapses these to all-null,
  // unmanaged old LPs will display as solid dashes and this test will fail.
  it("returns numeric value and il when entryValue=0 but baseline has hodl amounts", () => {
    const baseline = { hodlAmount0: 1000, hodlAmount1: 500 };
    const r = _currentPnl(baseline, 100, 0, 5, 0.05, 0.04);
    // hodlValue = 1000*0.05 + 500*0.04 = 70; il = 100 - 70 = 30
    assert.strictEqual(typeof r.value, "number", "value must be a number");
    assert.strictEqual(r.value, 100);
    assert.strictEqual(typeof r.il, "number", "il must be a number");
    assert.strictEqual(r.il, 30);
    // priceGainLoss / netPnl require entryValue, so these are null
    assert.strictEqual(r.priceGainLoss, null);
    assert.strictEqual(r.netPnl, null);
  });
});

// ── _applyPriceOverrides ────────────────────────────────────────────

describe("_applyPriceOverrides", () => {
  it("applies override when fetched price is 0", () => {
    const prices = { price0: 0, price1: 0.5 };
    _applyPriceOverrides(prices, {
      priceOverride0: 1.5,
      priceOverride1: 0,
    });
    assert.strictEqual(prices.price0, 1.5);
    assert.strictEqual(prices.price1, 0.5); // override is 0 → skip
  });

  it("does not override non-zero fetched price without force", () => {
    const prices = { price0: 2, price1: 3 };
    _applyPriceOverrides(prices, {
      priceOverride0: 10,
      priceOverride1: 20,
    });
    assert.strictEqual(prices.price0, 2);
    assert.strictEqual(prices.price1, 3);
  });

  it("overrides non-zero fetched price with force", () => {
    const prices = { price0: 2, price1: 3 };
    _applyPriceOverrides(prices, {
      priceOverride0: 10,
      priceOverride1: 20,
      priceOverrideForce: true,
    });
    assert.strictEqual(prices.price0, 10);
    assert.strictEqual(prices.price1, 20);
  });

  it("skips override when override value is 0 even with force", () => {
    const prices = { price0: 2, price1: 3 };
    _applyPriceOverrides(prices, {
      priceOverride0: 0,
      priceOverride1: 0,
      priceOverrideForce: true,
    });
    assert.strictEqual(prices.price0, 2);
    assert.strictEqual(prices.price1, 3);
  });

  it("skips when body has no overrides", () => {
    const prices = { price0: 1, price1: 2 };
    _applyPriceOverrides(prices, {});
    assert.strictEqual(prices.price0, 1);
    assert.strictEqual(prices.price1, 2);
  });

  it("applies override for negative fetched price", () => {
    const prices = { price0: -1, price1: 0 };
    _applyPriceOverrides(prices, {
      priceOverride0: 5,
      priceOverride1: 6,
    });
    // -1 <= 0 so override applies
    assert.strictEqual(prices.price0, 5);
    assert.strictEqual(prices.price1, 6);
  });
});

// ── _baselineSummary ────────────────────────────────────────────────

describe("_baselineSummary", () => {
  it("returns null fields when baseline is null", () => {
    const r = _baselineSummary(null);
    assert.strictEqual(r.hodlBaseline, null);
    assert.strictEqual(r.baselineEntryValue, 0);
    assert.strictEqual(r.hodlBaselineNew, false);
    assert.strictEqual(r.hodlBaselineFallback, false);
    assert.strictEqual(r.mintDate, null);
    assert.strictEqual(r.mintTimestamp, null);
    assert.strictEqual(r.hodlAmount0, null);
    assert.strictEqual(r.hodlAmount1, null);
  });

  it("returns new baseline when entryValue is positive", () => {
    const bl = {
      entryValue: 500,
      hodlAmount0: 100,
      hodlAmount1: 200,
      mintDate: "2026-03-01",
      mintTimestamp: 1740787200000,
    };
    const r = _baselineSummary(bl);
    assert.strictEqual(r.hodlBaseline, bl);
    assert.strictEqual(r.baselineEntryValue, 500);
    assert.strictEqual(r.hodlBaselineNew, true);
    assert.strictEqual(r.hodlBaselineFallback, false);
    assert.strictEqual(r.mintDate, "2026-03-01");
    assert.strictEqual(r.mintTimestamp, 1740787200000);
    assert.strictEqual(r.hodlAmount0, 100);
    assert.strictEqual(r.hodlAmount1, 200);
  });

  it("returns fallback when no entryValue but has amounts", () => {
    const bl = {
      entryValue: 0,
      hodlAmount0: 100,
      hodlAmount1: 0,
    };
    const r = _baselineSummary(bl);
    assert.strictEqual(r.hodlBaselineNew, false);
    assert.strictEqual(r.hodlBaselineFallback, true);
  });

  it("returns neither new nor fallback when no entryValue and no amounts", () => {
    const bl = {
      entryValue: 0,
      hodlAmount0: 0,
      hodlAmount1: 0,
    };
    const r = _baselineSummary(bl);
    assert.strictEqual(r.hodlBaselineNew, false);
    assert.strictEqual(r.hodlBaselineFallback, false);
  });

  it("handles missing optional fields gracefully", () => {
    const bl = { entryValue: 10 };
    const r = _baselineSummary(bl);
    assert.strictEqual(r.mintDate, null);
    assert.strictEqual(r.mintTimestamp, null);
    assert.strictEqual(r.hodlAmount0, null);
    assert.strictEqual(r.hodlAmount1, null);
    assert.strictEqual(r.hodlBaselineNew, true);
  });
});
