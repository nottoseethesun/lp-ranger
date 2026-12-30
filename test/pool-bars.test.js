"use strict";

/**
 * @file test/pool-bars.test.js
 * @description The bars and ranges of the chart of a position in its
 *   entire pool, worked out from a reading of the pool's ticks
 *   (`poolBars`, src/bot/pool-bars.js).
 *
 *   The pools are made up (test/helpers/made-up-pool.js). What a bar
 *   should hold is worked out here a second way: a pool's coins between
 *   two ticks are the coins its positions hold there, each by the app's
 *   one formula (`positionAmounts`, src/bot/range-math.js). The module
 *   under test never sees the positions, only the net change at each
 *   tick.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const rangeMath = require("../src/bot/range-math");
const { poolBars } = require("../src/bot/pool-bars");
const { madeUpPool } = require("./helpers/made-up-pool");

const SPACING = 200;
const OWN = { tickLower: -200, tickUpper: 200, liquidity: 7n * 10n ** 21n };
const WIDE = { tickLower: -4000, tickUpper: 4000, liquidity: 5n * 10n ** 21n };
/** A little liquidity over the full range. */
const SLIVER = { tickLower: -887200, tickUpper: 887200, liquidity: 10n ** 15n };
/** A little liquidity that starts and stops outside the others. */
const FAR = { tickLower: -8000, tickUpper: 6000, liquidity: 10n ** 15n };

/** Every tick of every pool here, so no bar stands for a group. */
const ALL = { coveragePct: 100, maxBars: 10_000 };

/** A pool of these positions, its price in tick `tick`. */
const poolOf = (positions, tick = 37, decimals = {}) => ({
  positions,
  ...madeUpPool({ tickSpacing: SPACING, tick, positions, ...decimals }),
});

/** The reading the bot would take of the pool. */
const readingOf = (pool) => ({
  block: 5000,
  tick: pool.tick,
  sqrtPriceX96: pool.sqrtPriceX96,
  ticks: [...pool.net]
    .sort(([a], [b]) => a - b)
    .map(([tick, net]) => ({ tick, net })),
});

/** The chart of `position` in `pool`. */
const chartOf = (pool, position, settings = ALL) =>
  poolBars(readingOf(pool), pool, position, settings);

/** The coins the pool's positions hold between two ticks. */
function coinsBetween(pool, from, to) {
  const coins = { amount0: 0, amount1: 0 };
  for (const p of pool.positions) {
    const a = Math.max(p.tickLower, from);
    const b = Math.min(p.tickUpper, to);
    if (a >= b) continue;
    const part = rangeMath.positionAmounts(
      p.liquidity,
      pool.tick,
      a,
      b,
      pool.decimals0,
      pool.decimals1,
    );
    coins.amount0 += part.amount0;
    coins.amount1 += part.amount1;
  }
  return coins;
}

/** What coins are worth in the second coin, at the chart's price. */
const worth = (chart, coins) => coins.amount0 * chart.price + coins.amount1;

/** Assert two figures agree to nine digits. */
function assertNear(actual, expected, what) {
  const scale = Math.max(Math.abs(actual), Math.abs(expected), 1e-300);
  assert.ok(
    Math.abs(actual - expected) / scale < 1e-9,
    `${what}: ${actual} against ${expected}`,
  );
}

/** Assert two coin pairs agree. */
function assertCoins(actual, expected, what) {
  assertNear(actual.amount0, expected.amount0, `${what}, first coin`);
  assertNear(actual.amount1, expected.amount1, `${what}, second coin`);
}

describe("the bars of a pool's chart", () => {
  const pool = poolOf([WIDE, OWN]);
  const chart = chartOf(pool, OWN);

  it("are one for each tick of the chart's range, lowest first", () => {
    assert.equal(chart.bars.length, 40);
    chart.bars.forEach((bar, i) => {
      assert.equal(bar.tickLower, -4000 + i * SPACING);
      assert.equal(bar.tickUpper, bar.tickLower + SPACING);
      assert.equal(bar.fromTick, bar.tickLower);
      assert.equal(bar.toTick, bar.tickUpper);
    });
  });

  it("each hold the coins the pool's positions hold in that tick", () => {
    for (const bar of chart.bars)
      assertCoins(
        bar.pool,
        coinsBetween(pool, bar.tickLower, bar.tickUpper),
        `tick ${bar.tickLower}`,
      );
  });

  it("hold only the second coin below the price, only the first above, and both in the price's tick", () => {
    for (const bar of chart.bars) {
      const { amount0, amount1 } = bar.pool;
      if (bar.tickUpper <= 0) assert.ok(amount0 === 0 && amount1 > 0);
      else if (bar.tickLower >= 200) assert.ok(amount0 > 0 && amount1 === 0);
      else assert.ok(amount0 > 0 && amount1 > 0);
    }
  });

  it("together hold every coin of the pool", () => {
    const sum = { amount0: 0, amount1: 0 };
    for (const bar of chart.bars) {
      sum.amount0 += bar.pool.amount0;
      sum.amount1 += bar.pool.amount1;
    }
    assertCoins(sum, chart.poolCoins, "the bars");
    assertCoins(chart.poolCoins, coinsBetween(pool, -4000, 4000), "the pool");
  });

  it("carry the position's own coins where it covers them, and nowhere else", () => {
    const sum = { amount0: 0, amount1: 0 };
    for (const bar of chart.bars) {
      const covered = bar.tickLower >= -200 && bar.tickUpper <= 200;
      assert.equal(bar.own !== null, covered, `tick ${bar.tickLower}`);
      if (!covered) continue;
      sum.amount0 += bar.own.amount0;
      sum.amount1 += bar.own.amount1;
    }
    const whole = rangeMath.positionAmounts(
      OWN.liquidity,
      37,
      -200,
      200,
      18,
      18,
    );
    assertCoins(sum, whole, "the position");
  });

  it("carry the price at each end of their tick", () => {
    for (const bar of chart.bars) {
      assertNear(bar.priceLower, 1.0001 ** bar.tickLower, "its low price");
      assertNear(bar.priceUpper, 1.0001 ** bar.tickUpper, "its high price");
    }
  });

  it("come with the block, the pool's tick and price, and the settings they were made by", () => {
    assert.equal(chart.block, 5000);
    assert.equal(chart.tick, 37);
    assertNear(chart.price, 1.0001 ** 37, "the price");
    assert.equal(chart.tickSpacing, SPACING);
    assert.equal(chart.coveragePct, 100);
  });

  it("count each coin by its own decimals", () => {
    const eight = poolOf([WIDE, OWN], 37, { decimals0: 8, decimals1: 18 });
    const scaled = chartOf(eight, OWN);
    scaled.bars.forEach((bar, i) => {
      // Ten more decimals in the second coin than in the first.
      assertNear(bar.pool.amount0, chart.bars[i].pool.amount0 * 1e10, "coins");
      assertNear(bar.pool.amount1, chart.bars[i].pool.amount1, "coins");
      assertNear(bar.priceLower, chart.bars[i].priceLower / 1e10, "price");
    });
    assertNear(scaled.price, chart.price / 1e10, "the pool's price");
  });
});

describe("the range of the entire pool", () => {
  const pool = poolOf([WIDE, OWN, SLIVER]);
  const total = (chart) => worth(chart, coinsBetween(pool, -887200, 887200));

  it("leaves out no more of the pool's worth at each end than the setting allows, and no less than it can", () => {
    // At 99 one tick is more than an end may leave out; at 90 and 50 several are not.
    for (const coveragePct of [99, 90, 50]) {
      const chart = chartOf(pool, OWN, { coveragePct, maxBars: 2000 });
      // Half of what the setting leaves out, at each end.
      const leftOut = (total(chart) * (100 - coveragePct)) / 200;
      const below = (tick) => worth(chart, coinsBetween(pool, -887200, tick));
      const above = (tick) => worth(chart, coinsBetween(pool, tick, 887200));
      const { tickLower, tickUpper } = chart.pool;
      const at = `at ${coveragePct}, from ${tickLower} to ${tickUpper}`;
      assert.ok(below(tickLower) <= leftOut, at);
      assert.ok(below(tickLower + SPACING) > leftOut, at);
      assert.ok(above(tickUpper) <= leftOut, at);
      assert.ok(above(tickUpper - SPACING) > leftOut, at);
    }
    const ninety = chartOf(pool, OWN, { coveragePct: 90, maxBars: 2000 });
    assert.ok(ninety.pool.tickLower > -4000 && ninety.pool.tickUpper < 4000);
  });

  it("stops where the pool's coins are, not at the full range a sliver of them reaches", () => {
    const chart = chartOf(pool, OWN, { coveragePct: 99, maxBars: 2000 });
    assert.deepEqual(
      [chart.pool.tickLower, chart.pool.tickUpper],
      [-4000, 4000],
    );
    assertNear(chart.pool.priceLower, 1.0001 ** -4000, "its low price");
    assertNear(chart.pool.priceUpper, 1.0001 ** 4000, "its high price");
  });

  it("is every tick with liquidity when the setting is 100", () => {
    const chart = chartOf(pool, OWN, { coveragePct: 100, maxBars: 2000 });
    assert.deepEqual(
      [chart.pool.tickLower, chart.pool.tickUpper],
      [-887200, 887200],
    );
  });

  it("is narrower the less of the pool's worth it is to hold", () => {
    const widths = [100, 99, 90, 50].map((coveragePct) => {
      const { pool: range } = chartOf(pool, OWN, {
        coveragePct,
        maxBars: 2000,
      });
      return range.tickUpper - range.tickLower;
    });
    assert.deepEqual(
      [...widths].sort((a, b) => b - a),
      widths,
    );
    assert.ok(widths[3] < widths[1], String(widths));
  });
});

describe("the chart's own range", () => {
  const settings = { coveragePct: 99, maxBars: 2000 };

  it("is the entire pool's when the position lies inside it", () => {
    const chart = chartOf(poolOf([WIDE, OWN, SLIVER]), OWN, settings);
    assert.deepEqual(
      [chart.chart.tickLower, chart.chart.tickUpper],
      [-4000, 4000],
    );
    assert.deepEqual(
      [chart.position.tickLower, chart.position.tickUpper],
      [-200, 200],
    );
  });

  it("reaches the position's start and stop where they lie outside the pool's", () => {
    const chart = chartOf(poolOf([WIDE, OWN, FAR]), FAR, settings);
    assert.deepEqual(
      [chart.pool.tickLower, chart.pool.tickUpper],
      [-4000, 4000],
    );
    assert.deepEqual(
      [chart.chart.tickLower, chart.chart.tickUpper],
      [-8000, 6000],
    );
    assert.equal(chart.bars[0].tickLower, -8000);
    assert.equal(chart.bars[chart.bars.length - 1].tickUpper, 6000);
  });

  it("does not reach a side of the position that is at the end of the price scale", () => {
    const chart = chartOf(poolOf([WIDE, OWN, SLIVER]), SLIVER, settings);
    assert.deepEqual(
      [chart.chart.tickLower, chart.chart.tickUpper],
      [-4000, 4000],
    );
    // The position covers every tick of the chart.
    assert.ok(chart.bars.every((bar) => bar.own !== null));
  });

  it("reaches the tick the price is in when the pool has no liquidity there", () => {
    // The price is below every position, in the tick from -9200 to -9000.
    const chart = chartOf(poolOf([WIDE, OWN], -9001), OWN, ALL);
    assert.deepEqual(
      [chart.chart.tickLower, chart.chart.tickUpper],
      [-9200, 4000],
    );
    for (const bar of chart.bars) {
      assert.equal(bar.pool.amount1, 0, "all the liquidity is above the price");
      if (bar.tickUpper <= -4000)
        assert.deepEqual(bar.pool, { amount0: 0, amount1: 0 });
      else assert.ok(bar.pool.amount0 > 0);
    }
  });
});

describe("how far the price moves from an edge of the position to the pool's", () => {
  const settings = { coveragePct: 99, maxBars: 2000 };
  const pct = (ticks) => (1.0001 ** ticks - 1) * 100;

  it("is a drop below the position and an increase above it, when the pool reaches further", () => {
    const { toEdgePct } = chartOf(poolOf([WIDE, OWN, SLIVER]), OWN, settings);
    assertNear(toEdgePct.lower, pct(-3800), "below");
    assertNear(toEdgePct.upper, pct(3800), "above");
    assert.ok(toEdgePct.lower < 0 && toEdgePct.upper > 0);
  });

  it("is the other way round when the position reaches further than the pool", () => {
    const { toEdgePct } = chartOf(poolOf([WIDE, OWN, FAR]), FAR, settings);
    assertNear(toEdgePct.lower, pct(4000), "below");
    assertNear(toEdgePct.upper, pct(-2000), "above");
    assert.ok(toEdgePct.lower > 0 && toEdgePct.upper < 0);
  });

  it("is nothing where the two edges are the same tick", () => {
    const { toEdgePct } = chartOf(poolOf([WIDE, OWN, SLIVER]), WIDE, settings);
    assert.deepEqual(toEdgePct, { lower: 0, upper: 0 });
  });

  it("is not a figure for a side of the position at the end of the price scale", () => {
    const pool = poolOf([WIDE, OWN, SLIVER]);
    assert.deepEqual(chartOf(pool, SLIVER, settings).toEdgePct, {
      lower: null,
      upper: null,
    });
    const oneSided = { tickLower: -887200, tickUpper: 200, liquidity: 5n };
    const { toEdgePct } = chartOf(pool, oneSided, settings);
    assert.equal(toEdgePct.lower, null);
    assertNear(toEdgePct.upper, pct(3800), "above");
  });
});

describe("a chart with more ticks than bars allowed", () => {
  const pool = poolOf([WIDE, OWN]);
  const every = chartOf(pool, OWN);
  const grouped = chartOf(pool, OWN, { coveragePct: 100, maxBars: 10 });
  const worthOf = (bar) => worth(every, bar.pool);

  it("has no more bars than allowed, standing for every tick once", () => {
    assert.ok(grouped.bars.length <= 10);
    assert.ok(grouped.bars.length > 1);
    assert.equal(grouped.bars[0].fromTick, -4000);
    assert.equal(grouped.bars[grouped.bars.length - 1].toTick, 4000);
    for (let i = 0; i + 1 < grouped.bars.length; i++)
      assert.equal(grouped.bars[i].toTick, grouped.bars[i + 1].fromTick);
  });

  it("shows the fullest tick of each group, with that tick's own coins", () => {
    for (const bar of grouped.bars) {
      const ticks = every.bars.filter(
        (t) => t.tickLower >= bar.fromTick && t.tickUpper <= bar.toTick,
      );
      assert.ok(ticks.length >= 1);
      const fullest = ticks.reduce((a, b) => (worthOf(b) > worthOf(a) ? b : a));
      assert.equal(bar.tickLower, fullest.tickLower);
      assert.deepEqual(bar.pool, fullest.pool);
      assert.deepEqual(bar.own, fullest.own);
    }
  });

  it("still shows the fullest tick of the whole pool", () => {
    const tallest = every.bars.reduce((a, b) =>
      worthOf(b) > worthOf(a) ? b : a,
    );
    assert.ok(grouped.bars.some((bar) => bar.tickLower === tallest.tickLower));
  });

  it("has no bar standing for ticks on both sides of the position's start or stop", () => {
    for (const bar of grouped.bars) {
      const inside = bar.fromTick >= -200 && bar.toTick <= 200;
      const outside = bar.toTick <= -200 || bar.fromTick >= 200;
      assert.ok(inside || outside, `ticks ${bar.fromTick} to ${bar.toTick}`);
      assert.equal(bar.own !== null, inside);
    }
  });
});

describe("a pool that holds no liquidity at any tick", () => {
  it("has nothing to chart", () => {
    assert.equal(chartOf(poolOf([]), OWN), null);
  });
});
