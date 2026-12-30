/**
 * @file src/bot/pool-share.js
 * @module pool-share
 * @description
 * How much of its liquidity pool a position is.
 *
 * The pool's contract holds the coins of every position in the pool, at
 * whatever price range, with the fees not collected yet. Its balances of
 * the pool's two coins are therefore the whole pool, and the coins in one
 * position are a part of them: a part of each coin, and a part of the
 * pool's whole value.
 *
 * One read of the two balances gives all three shares. A managed
 * position's poll makes it (`updatePnlAndStats`,
 * src/bot/bot-pnl-updater.js), and an unmanaged position's details
 * request makes it (`computeQuickDetails`,
 * src/bot/position-details-quick.js). The dashboard shows the share of
 * each coin under Position Stats, and the share of the value in the
 * Current panel, as Percent of $usd Value of Entire Pool.
 */

"use strict";

const {
  coinsToUsd,
  coinsFromUnits,
  shareOfValuePct,
} = require("../lib/coin-value");

const _ERC20_BAL_ABI = ["function balanceOf(address) view returns (uint256)"];

/**
 * Every coin in the pool, in whole coins, or null when a balance could
 * not be read.
 */
async function _readPoolCoins({ position, poolState, ethersLib, provider }) {
  const balanceOf = (coin) =>
    new ethersLib.Contract(coin, _ERC20_BAL_ABI, provider).balanceOf(
      poolState.poolAddress,
    );
  try {
    const [units0, units1] = await Promise.all([
      balanceOf(position.token0),
      balanceOf(position.token1),
    ]);
    return coinsFromUnits(
      units0,
      units1,
      poolState.decimals0,
      poolState.decimals1,
    );
  } catch {
    // The dashboard shows dashes until a later read answers.
    return null;
  }
}

/**
 * A share held to 100%. The position's coins are worked out at a price
 * read a moment before the pool's balances, so a swap between the two
 * reads can leave a position that is the whole pool with more of a coin
 * than the pool then holds.
 */
function _atMostAll(pct) {
  return Math.min(100, pct);
}

/** The position's part of one of the pool's coins, 0 when it holds none. */
function _coinSharePct(own, inPool) {
  return inPool > 0 ? _atMostAll((own / inPool) * 100) : 0;
}

/**
 * The position's part of the pool's value: Current Value over the value
 * of every coin in the pool.
 *
 * Both are valued at the prices Current Value is shown at, so a price the
 * operator saves with Edit (src/bot/price-overrides.js) counts in both.
 * While either coin has no price the pool's value is not known, and
 * neither is the share.
 */
function _valueSharePct(own, inPool, prices) {
  if (prices === null) return null;
  const { price0, price1 } = prices;
  const poolUsd = coinsToUsd(inPool, price0, price1);
  const pct = shareOfValuePct(own, price0, price1, poolUsd);
  return pct === null ? null : _atMostAll(pct);
}

/**
 * Read the pool's balances of its two coins, and work out how much of
 * them the position is.
 *
 * @param {object} o
 * @param {{amount0: number, amount1: number}} o.amounts  The position's
 *   coins, in whole coins (`positionAmounts`, src/bot/range-math.js).
 * @param {{price0: number, price1: number}|null} o.prices  The prices
 *   Current Value is worked out at, the operator's saved ones applied; a
 *   price of 0 is none. Null when no prices are known.
 * @param {{token0: string, token1: string}} o.position  The two coins.
 * @param {{poolAddress: string, decimals0: number, decimals1: number}}
 *   o.poolState  The pool (`getPoolState`, src/bot/rebalancer-pools.js).
 * @param {object} o.ethersLib  ethers, or a test's stand-in.
 * @param {object} o.provider  The chain's provider.
 * @returns {Promise<{poolShare0Pct?: number, poolShare1Pct?: number,
 *   poolShareUsdPct?: number|null}>}  In percent, 0 to 100: of the first
 *   coin, of the second, and of the pool's value, which is null while a
 *   coin has no price. Empty when the balances could not be read.
 */
async function readPoolShares({
  amounts,
  prices,
  position,
  poolState,
  ethersLib,
  provider,
}) {
  const inPool = await _readPoolCoins({
    position,
    poolState,
    ethersLib,
    provider,
  });
  if (inPool === null) return {};
  return {
    poolShare0Pct: _coinSharePct(amounts.amount0, inPool.amount0),
    poolShare1Pct: _coinSharePct(amounts.amount1, inPool.amount1),
    poolShareUsdPct: _valueSharePct(amounts, inPool, prices),
  };
}

module.exports = { readPoolShares };
