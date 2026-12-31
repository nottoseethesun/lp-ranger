/**
 * @file src/bot/pool-bars.js
 * @module pool-bars
 * @description
 * The bars of the chart under Position Stats, Your Position in the
 * Entire Pool, worked out from one reading of a pool's ticks
 * (src/bot/pool-ticks.js). Nothing here reads the chain.
 *
 * A reading says where the pool's liquidity changes and by how much.
 * Between two such ticks the liquidity is constant, a run, and the coins
 * a run holds between any two ticks come from the app's one formula
 * (`positionAmounts`, src/bot/range-math.js), at the pool's current
 * tick: the second coin below the price, the first above it, both in the
 * tick the price is in. A bar is one tick of the pool's spacing, with
 * the pool's coins in it and, where the position covers it, the
 * position's own.
 *
 * Two coins cannot be added by count, so wherever coins are compared
 * here they are compared by what they are worth: the first coin at the
 * pool's own price, in the second coin.
 *
 * Three ranges come out of that. The range holding the pool's coins
 * leaves out a little of their worth at each end (`coveragePct` of it is
 * kept), since a position over the full range holds a few coins at
 * prices no one trades at; this range's two ends are what the chart
 * calls the edges of the entire pool. The chart's own range is that one,
 * widened to the position's start and stop and to the tick the price is
 * in, so all three are always on the chart. A side of the position at
 * the lowest or highest tick a position can have does not widen it: such
 * a position has no edge on that side, and runs off the chart.
 *
 * Each bar of the chart's range is one tick. With more ticks than
 * `maxBars`, neighboring ticks are grouped and each group is its fullest
 * tick (src/lib/fullest-bars.js).
 *
 * `readPoolLiquidity` (src/bot/pool-liquidity.js) asks for the bars and
 * answers the dashboard with them.
 */

"use strict";

const rangeMath = require("./range-math");
const { coinsToUsd } = require("../lib/coin-value");
const { fullestBars } = require("../lib/fullest-bars");

/**
 * The runs of a reading: each stretch of ticks over which the pool's
 * liquidity is constant and above zero, lowest first.
 *
 * @param {{tick: number, net: bigint}[]} ticks  Lowest first.
 * @returns {{from: number, to: number, liquidity: bigint}[]}
 */
function _runsOf(ticks) {
  const runs = [];
  let liquidity = 0n;
  for (let i = 0; i + 1 < ticks.length; i++) {
    liquidity += ticks[i].net;
    if (liquidity > 0n)
      runs.push({ from: ticks[i].tick, to: ticks[i + 1].tick, liquidity });
  }
  return runs;
}

/** The run a tick lies in, or null where the pool holds no liquidity. */
function _runAt(runs, tick) {
  let low = 0;
  let high = runs.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (tick < runs[mid].from) high = mid - 1;
    else if (tick >= runs[mid].to) low = mid + 1;
    else return runs[mid];
  }
  return null;
}

/** The coins `liquidity` holds between two ticks, at the pool's tick. */
function _coins(at, liquidity, from, to) {
  return rangeMath.positionAmounts(
    liquidity,
    at.tick,
    from,
    to,
    at.decimals0,
    at.decimals1,
  );
}

/**
 * What coins are worth in the pool's second coin: the sum that values a
 * pair of coins, with the pool's price for the first and 1 for the
 * second.
 */
function _worth(at, coins) {
  return coinsToUsd(coins, at.price, 1);
}

/** The pool's coins between two ticks, over every run. */
function _coinsBetween(at, runs, from, to) {
  const coins = { amount0: 0, amount1: 0 };
  for (const run of runs) {
    const a = Math.max(run.from, from);
    const b = Math.min(run.to, to);
    if (a >= b) continue;
    const part = _coins(at, run.liquidity, a, b);
    coins.amount0 += part.amount0;
    coins.amount1 += part.amount1;
  }
  return coins;
}

/**
 * The range that holds the pool's coins: the narrowest range of whole
 * ticks that leaves out no more than its share of their worth at each
 * end.
 *
 * @param {object} at    The pool's tick, price and decimals.
 * @param {object[]} runs  From `_runsOf`, one at least.
 * @param {number} spacing  The pool's tick spacing.
 * @param {number} coveragePct  The percent of the worth to keep.
 * @returns {{tickLower: number, tickUpper: number}}
 */
function _coveredRange(at, runs, spacing, coveragePct) {
  const lowest = runs[0].from;
  const highest = runs[runs.length - 1].to;
  const worth = (from, to) => _worth(at, _coinsBetween(at, runs, from, to));
  const leftOut = (worth(lowest, highest) * (100 - coveragePct)) / 200;
  const steps = (highest - lowest) / spacing;
  const tickAt = (step) => lowest + step * spacing;
  // The highest tick with no more than that below it.
  let low = 0;
  let high = steps;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (worth(lowest, tickAt(mid)) <= leftOut) low = mid;
    else high = mid - 1;
  }
  const tickLower = tickAt(low);
  // The lowest tick with no more than that above it.
  low = 0;
  high = steps;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (worth(tickAt(mid), highest) <= leftOut) high = mid;
    else low = mid + 1;
  }
  return { tickLower, tickUpper: tickAt(low) };
}

/**
 * The sides of the position that have an edge: a side at the lowest or
 * the highest tick a position can have in this pool has none.
 */
function _edgesOf(at, position, spacing) {
  const full = rangeMath.fullRange(spacing, at.decimals0, at.decimals1);
  return {
    lower: position.tickLower > full.lowerTick,
    upper: position.tickUpper < full.upperTick,
  };
}

/**
 * The chart's own range: the range holding the pool's coins, widened to
 * the tick the price is in and to each edge the position has.
 */
function _chartRange(at, covered, position, spacing) {
  const priceTick = Math.floor(at.tick / spacing) * spacing;
  const has = _edgesOf(at, position, spacing);
  const lows = [covered.tickLower, priceTick];
  const highs = [covered.tickUpper, priceTick + spacing];
  if (has.lower) lows.push(position.tickLower);
  if (has.upper) highs.push(position.tickUpper);
  return { tickLower: Math.min(...lows), tickUpper: Math.max(...highs) };
}

/**
 * How far the price moves from each edge of the position to the edge of
 * the entire pool on that side, in percent of the price at the
 * position's edge: below zero for a drop, above for an increase. Null
 * for a side on which the position has no edge.
 */
function _toEdgePct(at, covered, position, spacing) {
  const has = _edgesOf(at, position, spacing);
  const price = (tick) =>
    rangeMath.tickToPrice(tick, at.decimals0, at.decimals1);
  const pct = (poolTick, ownTick) =>
    (price(poolTick) / price(ownTick) - 1) * 100;
  return {
    lower: has.lower ? pct(covered.tickLower, position.tickLower) : null,
    upper: has.upper ? pct(covered.tickUpper, position.tickUpper) : null,
  };
}

/** A range of ticks with the price at each end. */
function _withPrices(at, range) {
  return {
    tickLower: range.tickLower,
    tickUpper: range.tickUpper,
    priceLower: rangeMath.tickToPrice(
      range.tickLower,
      at.decimals0,
      at.decimals1,
    ),
    priceUpper: rangeMath.tickToPrice(
      range.tickUpper,
      at.decimals0,
      at.decimals1,
    ),
  };
}

/**
 * The chart's bars, lowest first.
 *
 * @param {object} at    The pool's tick, price and decimals.
 * @param {object[]} runs  From `_runsOf`.
 * @param {object} c
 * @param {{tickLower: number, tickUpper: number}} c.chart  The chart's
 *   range.
 * @param {{tickLower: number, tickUpper: number, liquidity: bigint}}
 *   c.position  The position.
 * @param {number} c.spacing  The pool's tick spacing.
 * @param {number} c.maxBars  The most bars to make.
 * @returns {object[]}  Each bar (`poolBars`).
 */
function _bars(at, runs, { chart, position, spacing, maxBars }) {
  const tickAt = (bar) => chart.tickLower + bar * spacing;
  const poolCoinsAt = (bar) => {
    const run = _runAt(runs, tickAt(bar));
    if (run === null) return { amount0: 0, amount1: 0 };
    return _coins(at, run.liquidity, tickAt(bar), tickAt(bar) + spacing);
  };
  const barOf = (tick) => (tick - chart.tickLower) / spacing;
  const groups = fullestBars({
    count: barOf(chart.tickUpper),
    most: maxBars,
    worthAt: (bar) => _worth(at, poolCoinsAt(bar)),
    breaks: [barOf(position.tickLower), barOf(position.tickUpper)],
  });
  return groups.map((group) => {
    const tick = tickAt(group.fullest);
    const isOwn =
      position.tickLower <= tick && tick + spacing <= position.tickUpper;
    return {
      fromTick: tickAt(group.from),
      toTick: tickAt(group.to),
      ..._withPrices(at, { tickLower: tick, tickUpper: tick + spacing }),
      pool: poolCoinsAt(group.fullest),
      own: isOwn ? _coins(at, position.liquidity, tick, tick + spacing) : null,
    };
  });
}

/**
 * Turn a reading of a pool's ticks into the chart's bars and ranges.
 *
 * @param {object} reading  From `readPoolTicks`.
 * @param {{tickSpacing: number, decimals0: number, decimals1: number}}
 *   pool  The pool (`getPoolState`, src/bot/rebalancer-pools.js).
 * @param {{tickLower: number, tickUpper: number, liquidity: bigint}}
 *   position  The position: where it starts and stops, both ticks a
 *   position of this pool can have, and its liquidity.
 * @param {{coveragePct: number, maxBars: number}} settings
 *   bot-config-defaults.json → `poolLiquidityChart`.
 * @returns {{block: number, tick: number, price: number,
 *   tickSpacing: number, coveragePct: number, poolCoins: object,
 *   pool: object, position: object, chart: object, toEdgePct: object,
 *   bars: object[]}|null}
 *   Null when the pool holds no liquidity at any tick. Else:
 *   `block`, the block read at. `tick` and `price`, the pool's at that
 *   block, the price in the second coin per one of the first.
 *   `poolCoins`, every coin the pool's liquidity holds, as
 *   `{amount0, amount1}` in whole coins. `pool`, the range holding
 *   `coveragePct` of them by worth; `position`, the position's; `chart`,
 *   the chart's: each `{tickLower, tickUpper, priceLower, priceUpper}`.
 *   `toEdgePct`, `{lower, upper}` (`_toEdgePct`). `bars`, lowest first,
 *   each `{fromTick, toTick, tickLower, tickUpper, priceLower,
 *   priceUpper, pool, own}`: the ticks the bar stands for, the tick it
 *   shows (the fullest of them) with its prices, the pool's coins in
 *   that tick, and the position's own there, null where the position
 *   does not cover it.
 */
function poolBars(reading, pool, position, settings) {
  const at = {
    tick: reading.tick,
    price: rangeMath.sqrtPriceX96ToPrice(
      reading.sqrtPriceX96,
      pool.decimals0,
      pool.decimals1,
    ),
    decimals0: pool.decimals0,
    decimals1: pool.decimals1,
  };
  const spacing = pool.tickSpacing;
  const runs = _runsOf(reading.ticks);
  if (runs.length === 0) return null;
  const covered = _coveredRange(at, runs, spacing, settings.coveragePct);
  const chart = _chartRange(at, covered, position, spacing);
  return {
    block: reading.block,
    tick: reading.tick,
    price: at.price,
    tickSpacing: spacing,
    coveragePct: settings.coveragePct,
    poolCoins: _coinsBetween(at, runs, runs[0].from, runs[runs.length - 1].to),
    pool: _withPrices(at, covered),
    position: _withPrices(at, position),
    chart: _withPrices(at, chart),
    toEdgePct: _toEdgePct(at, covered, position, spacing),
    bars: _bars(at, runs, {
      chart,
      position,
      spacing,
      maxBars: settings.maxBars,
    }),
  };
}

module.exports = { poolBars };
