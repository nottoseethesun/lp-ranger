"use strict";

/**
 * @file test/dashboard-all-positions-stats-modal.test.js
 * @description Tests for the pure helpers backing the sortable modal
 *   table in `src/client/web/js/dashboard-all-positions-stats.js`:
 *   - `_computeNumerics` — Net P&L / Profit / IL formulas mirrored
 *     from `_resolveKpiTotals`.
 *   - `_sortRows` — stable sort with null-bubbles-to-bottom.
 *   - `daysAliveFor`, `applyPerDay`, `applyWeighted`.
 *
 *   Uses jsdom + direct import of the real module.  No mirror.
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");

let mod;

before(async () => {
  mod = await import("../src/client/web/js/dashboard-all-positions-stats.js");
});

// ── _computeNumerics ──────────────────────────────────────────

describe("_computeNumerics()", () => {
  it("baseline formula (positive lifetime deposit)", () => {
    // Position minted at $1000, now worth $1200, fees earned $50 unclaimed +
    // $30 compounded, gas $5, no residuals, IL of -$40, no realized gains.
    const snap = {
      currentValue: 1200,
      totalCompoundedUsd: 30,
      currentFeesUsd: 50,
      totalGas: 5,
      residualValueUsd: 0,
      lifetimeIL: -40,
    };
    const nums = mod._computeNumerics(snap, /*ltRealized*/ 0, /*ltDep*/ 1000);
    /*-
     *  ltPc = 1200 - 1000 = 200, which already holds the $30 compounded.
     *  ltNetPnl = 200 + 50 unclaimed + 0 - 5 + 0 = 245
     */
    assert.strictEqual(nums.ltNetPnl, 245);
    // ltProfit = 50 + 30 - 5 + (-40) = 35
    assert.strictEqual(nums.ltProfit, 35);
    // ltIL = -40
    assert.strictEqual(nums.ltIL, -40);
  });

  it("counts reinvested fees once, and still adds the unclaimed ones", () => {
    /*-
     *  $1,000 deposited, $150 of fees earned and all reinvested, prices
     *  flat: Current Value is $1,150, and the $150 is in it. With $20
     *  more unclaimed, Net P&L is $170, not $320.
     */
    const snap = {
      currentValue: 1150,
      totalCompoundedUsd: 150,
      currentFeesUsd: 20,
      totalGas: 0,
      residualValueUsd: 0,
      lifetimeIL: 0,
    };
    const nums = mod._computeNumerics(snap, 0, 1000);
    assert.strictEqual(nums.ltNetPnl, 170);
    // Profit still counts both fee figures as fee earnings.
    assert.strictEqual(nums.ltProfit, 170);
  });

  it("no Net P&L while no lifetime deposit is known, rather than one with the price change left out", () => {
    const snap = {
      currentValue: 5000,
      currentFeesUsd: 10,
      residualValueUsd: 0,
    };
    const nums = mod._computeNumerics(snap, 0, 0);
    assert.strictEqual(nums.ltNetPnl, null);
  });

  it("no Net P&L while the Wallet Residual is not known: the position's ledger is behind", () => {
    const snap = { currentValue: 1200, currentFeesUsd: 10, lifetimeIL: -4 };
    const nums = mod._computeNumerics(snap, 0, 1000);
    assert.strictEqual(nums.ltNetPnl, null);
    assert.strictEqual(nums.ltIL, -4, "a figure that is known stays");
  });

  it("uses lifetimeIL, never totalIL", () => {
    const snap = { currentValue: 100, lifetimeIL: -5, totalIL: -99 };
    const nums = mod._computeNumerics(snap, 0, 100);
    assert.strictEqual(nums.ltIL, -5);
  });

  it("no IL and no Profit while lifetimeIL is missing, never the Current totalIL in its place", () => {
    const snap = { currentValue: 100, totalIL: -12, residualValueUsd: 0 };
    const nums = mod._computeNumerics(snap, 0, 100);
    assert.strictEqual(nums.ltIL, null);
    assert.strictEqual(nums.ltProfit, null);
    assert.strictEqual(nums.ltNetPnl, 0, "Net P&L does not need the IL/G");
  });

  it("realized gains add to Net P&L but not to Profit", () => {
    const snap = {
      currentValue: 1000,
      currentFeesUsd: 0,
      residualValueUsd: 0,
      lifetimeIL: 0,
    };
    const nums = mod._computeNumerics(snap, /*ltRealized*/ 100, /*ltDep*/ 1000);
    assert.strictEqual(nums.ltNetPnl, 100); // 0 (ltPc) + 100 realized
    assert.strictEqual(nums.ltProfit, 0); // Profit intentionally excludes realized
  });

  it("the Wallet Residual is added to Net P&L, with nothing taken off for the first mint", () => {
    const snap = {
      currentValue: 1000,
      residualValueUsd: 50,
      initialResidualUsd: 30,
    };
    const nums = mod._computeNumerics(snap, 0, 1000);
    assert.strictEqual(nums.ltNetPnl, 0 + 50);
  });
});

// ── _sortRows ─────────────────────────────────────────────────

describe("_sortRows()", () => {
  it("DESC by numeric column", () => {
    const rows = [{ ltNetPnl: 100 }, { ltNetPnl: -50 }, { ltNetPnl: 200 }];
    const sorted = mod._sortRows(rows, "ltNetPnl", "desc");
    assert.deepStrictEqual(
      sorted.map((r) => r.ltNetPnl),
      [200, 100, -50],
    );
  });

  it("ASC by numeric column", () => {
    const rows = [{ ltNetPnl: 100 }, { ltNetPnl: -50 }, { ltNetPnl: 200 }];
    const sorted = mod._sortRows(rows, "ltNetPnl", "asc");
    assert.deepStrictEqual(
      sorted.map((r) => r.ltNetPnl),
      [-50, 100, 200],
    );
  });

  it("null / undefined bubble to the bottom regardless of direction", () => {
    const rows = [
      { ltNetPnl: 100 },
      { ltNetPnl: null },
      { ltNetPnl: 200 },
      { ltNetPnl: undefined },
      { ltNetPnl: -50 },
    ];
    const desc = mod._sortRows(rows, "ltNetPnl", "desc");
    assert.deepStrictEqual(
      desc.slice(0, 3).map((r) => r.ltNetPnl),
      [200, 100, -50],
    );
    assert.strictEqual(
      desc[3].ltNetPnl === null || desc[3].ltNetPnl === undefined,
      true,
    );
    assert.strictEqual(
      desc[4].ltNetPnl === null || desc[4].ltNetPnl === undefined,
      true,
    );

    const asc = mod._sortRows(rows, "ltNetPnl", "asc");
    assert.deepStrictEqual(
      asc.slice(0, 3).map((r) => r.ltNetPnl),
      [-50, 100, 200],
    );
    assert.strictEqual(
      asc[3].ltNetPnl === null || asc[3].ltNetPnl === undefined,
      true,
    );
    assert.strictEqual(
      asc[4].ltNetPnl === null || asc[4].ltNetPnl === undefined,
      true,
    );
  });

  it("does not mutate the input array", () => {
    const rows = [{ ltProfit: 3 }, { ltProfit: 1 }, { ltProfit: 2 }];
    const snapshot = rows.map((r) => r.ltProfit);
    mod._sortRows(rows, "ltProfit", "desc");
    assert.deepStrictEqual(
      rows.map((r) => r.ltProfit),
      snapshot,
    );
  });

  it("NaN bubbles to the bottom", () => {
    const rows = [{ ltIL: NaN }, { ltIL: 5 }, { ltIL: -3 }];
    const sorted = mod._sortRows(rows, "ltIL", "desc");
    assert.deepStrictEqual(
      sorted.slice(0, 2).map((r) => r.ltIL),
      [5, -3],
    );
    assert.ok(Number.isNaN(sorted[2].ltIL));
  });

  it("handles empty array", () => {
    assert.deepStrictEqual(mod._sortRows([], "ltNetPnl", "desc"), []);
  });
});

// ── daysAliveFor ──────────────────────────────────────────

describe("daysAliveFor()", () => {
  it("uses earliest of the three candidate dates", () => {
    const posState = {
      pnlSnapshot: { firstEpochDateUtc: "2026-06-01" },
      hodlBaseline: { mintDate: "2026-05-15" },
      poolFirstMintDate: "2026-07-01",
    };
    const now = Date.parse("2026-07-15T00:00:00Z");
    // Earliest is 2026-05-15 → 61 days to 2026-07-15
    assert.strictEqual(mod.daysAliveFor(posState, now), 61);
  });

  it("returns null when no date is available", () => {
    assert.strictEqual(
      mod.daysAliveFor({}, Date.parse("2026-07-15T00:00:00Z")),
      null,
    );
    assert.strictEqual(
      mod.daysAliveFor(
        { pnlSnapshot: { firstEpochDateUtc: null } },
        Date.parse("2026-07-15T00:00:00Z"),
      ),
      null,
    );
  });

  it("returns null when the span is <= 0", () => {
    const posState = { poolFirstMintDate: "2026-07-15" };
    const now = Date.parse("2026-07-15T00:00:00Z");
    assert.strictEqual(mod.daysAliveFor(posState, now), null);
  });

  it("accepts an ISO timestamp prefix", () => {
    const posState = {
      pnlSnapshot: { firstEpochDateUtc: "2026-07-01T12:34:56.789Z" },
    };
    const now = Date.parse("2026-07-11T00:00:00Z");
    // Truncated to "2026-07-01" → 10 days
    assert.strictEqual(mod.daysAliveFor(posState, now), 10);
  });
});

// ── applyPerDay ──────────────────────────────────────────

describe("applyPerDay()", () => {
  it("returns raw nums when toggle is off", () => {
    const nums = { ltNetPnl: 100, ltProfit: 50, ltIL: -10 };
    assert.deepStrictEqual(mod.applyPerDay(nums, false, 10), nums);
  });

  it("divides every field when toggle is on with positive days", () => {
    const nums = { ltNetPnl: 100, ltProfit: 50, ltIL: -10 };
    assert.deepStrictEqual(mod.applyPerDay(nums, true, 10), {
      ltNetPnl: 10,
      ltProfit: 5,
      ltIL: -1,
    });
  });

  it("falls through to raw nums when days is null / undefined / 0 / negative", () => {
    const nums = { ltNetPnl: 100, ltProfit: 50, ltIL: -10 };
    assert.deepStrictEqual(mod.applyPerDay(nums, true, null), nums);
    assert.deepStrictEqual(mod.applyPerDay(nums, true, undefined), nums);
    assert.deepStrictEqual(mod.applyPerDay(nums, true, 0), nums);
    assert.deepStrictEqual(mod.applyPerDay(nums, true, -5), nums);
  });

  it("preserves sign polarity for the sort-marker paint", () => {
    const nums = { ltNetPnl: -20, ltProfit: 0, ltIL: 10 };
    const perDay = mod.applyPerDay(nums, true, 4);
    assert.ok(perDay.ltNetPnl < 0);
    assert.strictEqual(perDay.ltProfit, 0);
    assert.ok(perDay.ltIL > 0);
  });

  it("keeps a figure that is not known as not known, never 0", () => {
    const nums = { ltNetPnl: null, ltProfit: 50, ltIL: null };
    assert.deepStrictEqual(mod.applyPerDay(nums, true, 10), {
      ltNetPnl: null,
      ltProfit: 5,
      ltIL: null,
    });
  });
});

// ── applyWeighted ──────────────────────────────────────────

describe("applyWeighted()", () => {
  it("leaves oldest position at full weight (days == maxDays)", () => {
    const nums = { ltNetPnl: 100, ltProfit: 50, ltIL: -10 };
    assert.deepStrictEqual(mod.applyWeighted(nums, 100, 100), nums);
  });

  it("scales younger position by days / maxDays", () => {
    const nums = { ltNetPnl: 100, ltProfit: 50, ltIL: -10 };
    assert.deepStrictEqual(mod.applyWeighted(nums, 25, 100), {
      ltNetPnl: 25,
      ltProfit: 12.5,
      ltIL: -2.5,
    });
  });

  it("keeps a figure that is not known as not known, never 0", () => {
    const nums = { ltNetPnl: 100, ltProfit: null, ltIL: -10 };
    assert.deepStrictEqual(mod.applyWeighted(nums, 25, 100), {
      ltNetPnl: 25,
      ltProfit: null,
      ltIL: -2.5,
    });
  });
});

// ── columnTotals ──────────────────────────────────────────

describe("columnTotals()", () => {
  const row = (ltNetPnl, ltProfit, ltIL) => ({
    ltNetPnl,
    ltProfit,
    ltIL,
    _rawNums: { ltNetPnl, ltProfit, ltIL },
  });

  it("sums each column across the rows", () => {
    const rows = [row(100, 20, -5), row(50, 10, -1)];
    assert.deepStrictEqual(mod.columnTotals(rows, 0, "total"), {
      ltNetPnl: 150,
      ltProfit: 30,
      ltIL: -6,
    });
  });

  it("shows no total for a column while any row's figure is not known, rather than less than the whole", () => {
    const rows = [row(100, 20, -5), row(null, 10, null)];
    assert.deepStrictEqual(mod.columnTotals(rows, 0, "total"), {
      ltNetPnl: null,
      ltProfit: 30,
      ltIL: null,
    });
  });

  it("divides the All-Time sums by the oldest position's days in per-day mode", () => {
    const rows = [row(100, 20, -6), row(50, 10, null)];
    assert.deepStrictEqual(mod.columnTotals(rows, 10, "per-day"), {
      ltNetPnl: 15,
      ltProfit: 3,
      ltIL: null,
    });
  });
});

describe("applyWeighted(), the remaining cases", () => {
  it("falls through to raw nums when days is null / undefined / 0 / negative", () => {
    const nums = { ltNetPnl: 100, ltProfit: 50, ltIL: -10 };
    assert.deepStrictEqual(mod.applyWeighted(nums, null, 100), nums);
    assert.deepStrictEqual(mod.applyWeighted(nums, undefined, 100), nums);
    assert.deepStrictEqual(mod.applyWeighted(nums, 0, 100), nums);
    assert.deepStrictEqual(mod.applyWeighted(nums, -5, 100), nums);
  });

  it("falls through to raw nums when maxDays is null / undefined / 0 / negative", () => {
    const nums = { ltNetPnl: 100, ltProfit: 50, ltIL: -10 };
    assert.deepStrictEqual(mod.applyWeighted(nums, 50, null), nums);
    assert.deepStrictEqual(mod.applyWeighted(nums, 50, undefined), nums);
    assert.deepStrictEqual(mod.applyWeighted(nums, 50, 0), nums);
    assert.deepStrictEqual(mod.applyWeighted(nums, 50, -5), nums);
  });

  it("preserves sign polarity", () => {
    const nums = { ltNetPnl: -20, ltProfit: 0, ltIL: 10 };
    const w = mod.applyWeighted(nums, 25, 100);
    assert.ok(w.ltNetPnl < 0);
    assert.strictEqual(w.ltProfit, 0);
    assert.ok(w.ltIL > 0);
  });
});

describe("sumCurrentValue()", () => {
  it("sums the present value across rows", () => {
    const rows = [
      { currentValue: 3947.23 },
      { currentValue: 2143.71 },
      { currentValue: 190.5 },
    ];
    assert.strictEqual(
      Math.round(mod.sumCurrentValue(rows) * 100) / 100,
      6281.44,
    );
  });

  it("returns 0 for no rows", () => {
    assert.strictEqual(mod.sumCurrentValue([]), 0);
  });

  it("treats a missing or non-numeric value as 0 rather than NaN", () => {
    /*- One unresolved position must not blank the whole figure. A
     *  total that silently reads NaN is worse than one that is short
     *  by a position still resolving. */
    const rows = [
      { currentValue: 100 },
      {},
      { currentValue: null },
      { currentValue: undefined },
      { currentValue: "abc" },
    ];
    assert.strictEqual(mod.sumCurrentValue(rows), 100);
  });

  it("carries negative and zero values through unchanged", () => {
    assert.strictEqual(mod.sumCurrentValue([{ currentValue: 0 }]), 0);
    assert.strictEqual(
      mod.sumCurrentValue([{ currentValue: 50 }, { currentValue: -20 }]),
      30,
    );
  });
});
