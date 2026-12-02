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
 * Two sources, in the app's usual order:
 *
 *   1. **Moralis**, by block. Token-addressed, so it needs no pool. This
 *      is the preferred source and the only one that is exact to the
 *      block.
 *   2. **GeckoTerminal** OHLCV, by the moment: the finest candle of the
 *      moment's own UTC day, the minute's where the pool had traded that
 *      day, the day's close last (`_fetchGeckoTerminalOhlcv`,
 *      src/bot/price-fetcher.js). Its historical endpoint is per-pool, so
 *      `getBestPoolForToken` resolves one first — and resolves which side
 *      of it the token sits on, which matters: read the wrong side of
 *      PLSX/WPLS and you get PLSX's price wearing WPLS's label.
 *
 * DexScreener is deliberately absent. It serves current prices only and
 * has no historical endpoint, so it cannot answer this question at all.
 *
 * **Cached by day, not by block.** A historical price never changes, so
 * entries never expire, and the day is the right granularity for what
 * this is used for: a hundred-odd rebalances spread over months collapse
 * to one lookup per day that saw activity, instead of one per event. The
 * cost is that two events on the same day are priced identically, at the
 * first one's moment, even when either source could have separated them
 * — which is the trade the caller wants, since the alternative is
 * hundreds of API calls to move a gas figure by a fraction of a cent.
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
const {
  _fetchMoralisHistorical,
  _fetchGeckoTerminalOhlcv,
} = require("./price-fetcher");
const {
  getBestPoolForToken,
  flushGeckoPoolCache,
} = require("./gecko-pool-cache");

/**
 * GeckoTerminal leg: resolve a pool for the token, then read its candle.
 * Not asked on a chain GeckoTerminal does not cover (`network` "").
 */
async function _viaGecko(tokenAddress, timestamp, network) {
  if (network === "") return 0;
  const best = await getBestPoolForToken(network, tokenAddress);
  flushGeckoPoolCache();
  if (!best) return 0;
  return _fetchGeckoTerminalOhlcv(best.pool, timestamp, best.side, network);
}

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
 * @param {number} [opts.blockNumber] Block for the Moralis leg. Without
 *   it Moralis is skipped and GeckoTerminal answers alone.
 * @param {boolean} [opts.refresh]   Read past the cache and overwrite it.
 * @returns {Promise<number>} USD price, or 0 when no source could answer.
 */
async function fetchHistoricalTokenPriceUsd(tokenAddress, opts = {}) {
  const { timestamp, blockNumber } = opts;
  const chain = config.CHAIN_NAME;
  const { moralisChain, geckoTerminalNetwork } = config.CHAIN.priceServices;
  if (typeof tokenAddress !== "string" || tokenAddress === "") return 0;
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return 0;
  const dayKey = toUtcDayKey(timestamp);
  if (opts.refresh !== true) {
    const cached = getHistoricalPrice(chain, tokenAddress, dayKey);
    if (cached !== null) return cached;
  }
  let price = 0;
  if (blockNumber !== undefined && blockNumber !== null)
    price = await _fetchMoralisHistorical(
      tokenAddress,
      blockNumber,
      moralisChain,
    );
  if (price <= 0)
    price = await _viaGecko(tokenAddress, timestamp, geckoTerminalNetwork);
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
