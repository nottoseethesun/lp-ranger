"use strict";

/**
 * @file src/bot/coingecko-listed-history.js
 * @module coingeckoListedHistory
 * @description
 * A listed coin's own price near a past moment, from CoinGecko.
 *
 * Besides the prices of decentralized exchanges' pools, CoinGecko keeps
 * a price of its own for each coin it lists, worked out across the
 * coin's markets, and gives that price for a past span of time, one
 * figure each hour, by the coin's contract address. It reaches further
 * back than the pools' candles do: two years on the Basic plan, where
 * the candles reach six months. So it prices a moment the candles no
 * longer cover, for a coin CoinGecko lists.
 *
 * `listedCoinPriceNear` asks for the hourly prices around a moment and
 * gives the one nearest it, when that is no farther from the moment than
 * `coinGecko.listedPriceWithinSec` in price-services.json allows, half
 * an hour as shipped. It is an estimate of the moment's price, taken
 * only when no service has the price at the minute
 * (./price-sources-historical.js).
 *
 * The request is made only with a CoinGecko key stored, switched on and
 * not resting (./coingecko-request.js): with no key CoinGecko refuses it
 * after a few requests a minute. A coin CoinGecko does not list, or a
 * moment older than the key's plan reaches, has no price here, which is
 * no error.
 */

const { log } = require("../lib/log");
const { replyForLog } = require("../lib/http-error-reply");
const { priceServiceNumber } = require("../lib/price-service-settings");
const { coinGeckoKeyedRequest } = require("./coingecko-request");
const { formatToken } = require("./price-source-cascade");

/**
 * The price of the hourly figure nearest a moment, and how far from the
 * moment it is.
 *
 * @param {*} points  CoinGecko's `prices`: a list of `[milliseconds,
 *   price]`.
 * @param {number} moment  Unix seconds of the moment.
 * @returns {{price: number, awaySec: number}|null}  null when the list
 *   holds no price above zero.
 */
function _nearest(points, moment) {
  if (!Array.isArray(points)) return null;
  let nearest = null;
  for (const point of points) {
    if (!Array.isArray(point)) continue;
    const [ms, price] = point;
    if (typeof ms !== "number" || typeof price !== "number") continue;
    if (!Number.isFinite(ms) || !Number.isFinite(price) || price <= 0) continue;
    const awaySec = Math.abs(ms / 1000 - moment);
    if (nearest === null || awaySec < nearest.awaySec)
      nearest = { price, awaySec };
  }
  return nearest;
}

/**
 * A listed coin's hourly price nearest a past moment.
 *
 * @param {string} platform  CoinGecko's asset platform id for the coin's
 *   chain (`coinGeckoPlatform` in the chain's `priceServices`).
 * @param {string} address   The coin's contract address.
 * @param {number} timestamp Unix seconds of the moment.
 * @returns {Promise<number>}  The price, or 0 when no key is usable,
 *   CoinGecko does not list the coin or cannot be reached, or its
 *   nearest hourly price is farther from the moment than allowed.
 */
async function listedCoinPriceNear(platform, address, timestamp) {
  if (!Number.isFinite(timestamp)) return 0;
  const moment = Math.floor(timestamp);
  const withinSec = priceServiceNumber("coinGecko.listedPriceWithinSec");
  /*-
   *  The allowed distance either side of the moment: the span that holds
   *  every hourly price near enough to count, and no other. Half an hour
   *  either side holds the one hourly price within it.
   */
  const path =
    `/coins/${platform}/contract/${address.toLowerCase()}` +
    `/market_chart/range?vs_currency=usd` +
    `&from=${moment - withinSec}&to=${moment + withinSec}`;
  let res;
  try {
    res = await coinGeckoKeyedRequest(path);
  } catch (err) {
    log.warn(
      "[price-fetcher] CoinGecko listed-coin error token=%s — %s",
      formatToken(address),
      err.message ?? err,
    );
    return 0;
  }
  // null: no key to ask with, or a refusal of the key, logged as it rests.
  if (res === null) return 0;
  if (!res.ok) {
    log.warn(
      "[price-fetcher] CoinGecko listed-coin price of %s status=%d, its reply: %s",
      formatToken(address),
      res.status,
      replyForLog(res.body),
    );
    return 0;
  }
  const nearest = _nearest(res.body?.prices, moment);
  if (nearest === null || nearest.awaySec > withinSec) return 0;
  return nearest.price;
}

module.exports = { listedCoinPriceNear };
