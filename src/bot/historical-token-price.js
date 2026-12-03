/**
 * @file src/bot/historical-token-price.js
 * @module historicalTokenPrice
 * @description
 * One token's USD price on a past day.
 *
 * `price-fetcher.js` already answers this for a **pair**, because the
 * callers that needed it held a pool and wanted both of its tokens. Gas
 * is not like that: it is spent in the chain's native token, which is
 * nobody's pool in particular, so there is no pair to ask about and no
 * pool address to hand over.
 *
 * The price is asked of the price services in the operator's order, the
 * price at the minute first and the day's close last
 * (`historicalTokenPrice`, ./price-sources-historical.js), as a pair's
 * is. Where a service prices a pool and not a token, as GeckoTerminal's
 * candles do, that lookup first finds the pool to read and the side of it
 * the token is on, which matters: read the wrong side of PLSX/WPLS and
 * you get PLSX's price wearing WPLS's label. A service that gives only a
 * price now, such as DexScreener, has no part in it.
 *
 * **Cached by day, not by block.** A historical price never changes, so
 * entries never expire, and the day is the right granularity for what
 * this is used for: a hundred-odd rebalances spread over months collapse
 * to one lookup per day that saw activity, instead of one per event. The
 * cost is that two events on the same day are priced identically, at the
 * first one's moment, even when a service could have separated them,
 * which is the trade the caller wants, since the alternative is hundreds
 * of API calls to move a gas figure by a fraction of a cent.
 *
 * A failed lookup answers `0`, and each caller decides what that means.
 * For a closed period's gas (`pastGasCostUsd`, src/bot/bot-pnl-updater.js),
 * zero must not be mistaken for "free", so the Per-Day table shows a dash
 * for that period's gas, Profit and Net P&L rather than record it.
 */

"use strict";

const { log } = require("../lib/log");
const config = require("../lib/config");
const {
  getHistoricalPrice,
  setHistoricalPrice,
  flushPriceCache,
  toUtcDayKey,
} = require("./price-cache");
const { historicalTokenPrice } = require("./price-sources-historical");

/**
 * A token's USD price on the active chain, on the UTC day containing
 * `timestamp`: the price at that moment, unless the day already has one
 * kept. Each service is asked by its own id for the chain, from
 * chains.json (`priceServices`).
 *
 * @param {string} tokenAddress      Token contract address.
 * @param {object} opts
 * @param {number} opts.timestamp    Unix seconds of the moment, which
 *   names the day too.
 * @param {number} [opts.blockNumber] The moment's block, which Moralis
 *   prices by. Without it Moralis is not asked.
 * @param {boolean} [opts.refresh]   Read past the cache and overwrite it.
 * @returns {Promise<number>} USD price, or 0 when no source could answer.
 */
async function fetchHistoricalTokenPriceUsd(tokenAddress, opts = {}) {
  const { timestamp, blockNumber } = opts;
  const chain = config.CHAIN_NAME;
  if (typeof tokenAddress !== "string" || tokenAddress === "") return 0;
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return 0;
  const dayKey = toUtcDayKey(timestamp);
  if (opts.refresh !== true) {
    const cached = getHistoricalPrice(chain, tokenAddress, dayKey);
    if (cached !== null) return cached;
  }
  const price = await historicalTokenPrice({
    token: tokenAddress,
    ts: timestamp,
    ids: config.CHAIN.priceServices,
    blockNumber,
  });
  if (price > 0) {
    setHistoricalPrice(chain, tokenAddress, dayKey, price);
    flushPriceCache();
    return price;
  }
  log.warn(
    "[historical-price] no source could price %s on %s (block=%s)",
    tokenAddress,
    dayKey,
    blockNumber ?? "none",
  );
  return 0;
}

module.exports = {
  fetchHistoricalTokenPriceUsd,
};
