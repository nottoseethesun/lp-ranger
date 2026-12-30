/**
 * @file src/bot/pool-liquidity.js
 * @module pool-liquidity
 * @description
 * What the bot answers for the chart under Position Stats, Your Position
 * in the Entire Pool: the coins of the entire pool tick by tick, with the
 * position's own.
 *
 * The request names the position as a request for its details does
 * (`positionDetails`, src/bot/position-views.js): its pool's two coins
 * and fee, and where it starts and stops with its liquidity, as the
 * dashboard holds them from the bot. The chart therefore shows the same
 * position the dashboard's other figures are worked out from. A position
 * with no liquidity has nothing to chart, and is answered with no read of
 * the chain.
 *
 * For any other, three steps. The pool's address, tick spacing and
 * decimals come from the app's one reader of a pool's state
 * (`getPoolState`, src/bot/rebalancer-pools.js). The pool's ticks come
 * from one reading at one block (`readPoolTicks`, src/bot/pool-ticks.js).
 * The bars are worked out from that reading (`poolBars`,
 * src/bot/pool-bars.js), by the settings in bot-config-defaults.json →
 * `poolLiquidityChart`, read when the chart is asked for.
 *
 * `poolLiquidity` (src/bot/position-views.js) is the operation the
 * server asks, and turns a read that failed into the answer's reason.
 */

"use strict";

const config = require("../lib/config");
const { readBotConfigDefaults } = require("../lib/bot-config-defaults");
const rangeMath = require("./range-math");
const { getPoolState } = require("./rebalancer-pools");
const { readPoolTicks } = require("./pool-ticks");
const { poolBars } = require("./pool-bars");

/** A whole amount of at least zero, written out in digits. */
const _DIGITS = /^[0-9]+$/;

/** What a position with nothing to chart is answered with. */
const _NOTHING_TO_CHART = Object.freeze({ ok: true, position: null });

/**
 * The position a request names: where it starts and stops, and its
 * liquidity.
 *
 * @param {object} body  The request.
 * @returns {{tickLower: number, tickUpper: number, liquidity: bigint}
 *   |null}  Null when the request's figures are not a position's: a tick
 *   that is not a whole number, a start not below the stop, or a
 *   liquidity that is not digits.
 */
function _positionOf(body) {
  const { tickLower, tickUpper, liquidity } = body;
  if (!Number.isInteger(tickLower) || !Number.isInteger(tickUpper)) return null;
  if (tickLower >= tickUpper) return null;
  if (typeof liquidity !== "string" || !_DIGITS.test(liquidity)) return null;
  return { tickLower, tickUpper, liquidity: BigInt(liquidity) };
}

/** Whether a position of a pool with this tick spacing can have `tick`. */
function _isUsableTick(tick, tickSpacing) {
  return tick % tickSpacing === 0 && Math.abs(tick) <= rangeMath.MAX_TICK;
}

/** The answer to a request whose figures are not a position's. */
function _invalid(error) {
  return { ok: false, reason: "invalid", error };
}

/**
 * Read a pool's liquidity tick by tick, and answer with the chart of the
 * entire pool and of one position in it.
 *
 * @param {object} ethersLib  ethers.
 * @param {object} body  The request: `token0`, `token1` and `fee`, the
 *   pool's; `tickLower`, `tickUpper` and `liquidity`, the position's,
 *   the ticks numbers and the liquidity a string of digits.
 * @returns {Promise<object>}  The result (src/server/bot-result.js).
 *   `ok: true` with `position: null` when there is nothing to chart: the
 *   position holds no liquidity, or its pool none at any tick. Else
 *   `ok: true` with the chart (`poolBars`, src/bot/pool-bars.js).
 *   `invalid` when the request's figures are not a position of the pool.
 * @throws {PoolStateUnavailableError|PoolTicksUnavailableError} When the
 *   pool's state or its ticks could not be read within the budget of
 *   attempts.
 */
async function readPoolLiquidity(ethersLib, body) {
  const position = _positionOf(body);
  if (position === null)
    return _invalid("Missing or malformed tickLower, tickUpper or liquidity");
  if (position.liquidity === 0n) return _NOTHING_TO_CHART;
  const pool = await getPoolState(ethersLib, {
    factoryAddress: config.FACTORY,
    token0: body.token0,
    token1: body.token1,
    fee: body.fee,
  });
  const { tickSpacing } = pool;
  if (
    !_isUsableTick(position.tickLower, tickSpacing) ||
    !_isUsableTick(position.tickUpper, tickSpacing)
  )
    return _invalid(
      `No position of this pool starts or stops at tick ${position.tickLower} or ${position.tickUpper}: its tick spacing is ${tickSpacing}`,
    );
  const settings = readBotConfigDefaults().poolLiquidityChart;
  const reading = await readPoolTicks(ethersLib, {
    multicall3: config.CHAIN.contracts.multicall3,
    poolAddress: pool.poolAddress,
    tickSpacing,
    answerBytesMax: settings.answerBytesMaxPerRequest,
  });
  const chart = poolBars(reading, pool, position, settings);
  if (chart === null) return _NOTHING_TO_CHART;
  return { ok: true, ...chart };
}

module.exports = { readPoolLiquidity };
