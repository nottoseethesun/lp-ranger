"use strict";

/**
 * @file src/bot/defillama-prices.js
 * @module defillamaPrices
 * @description
 * DefiLlama's prices of a coin: its price now, with when that price was
 * recorded, and the price record it holds nearest a past moment.
 *
 * DefiLlama is a price service that takes no key. Its coins api, whose
 * address is in price-services.json, keeps a coin's price as records
 * taken from time to time, minutes to hours apart, and every answer says
 * when its record is of. So LP Ranger can tell how far a price is from
 * the moment it asked about, and decides what the record counts as:
 *
 * - For a price now, a record counts only while it is no older than
 *   LP Ranger itself keeps a current price, which the caller decides
 *   (./price-sources-current.js).
 * - For a past moment, a record no farther from the moment than
 *   `atTheMinuteSec` is the price at that minute. One farther, up to
 *   `estimateWithinSec` away, is an estimate. One farther still is not
 *   used. Both figures are in price-services.json (`defiLlamaWindows`),
 *   and ./price-sources-historical.js takes each at its own step.
 *
 * A coin is named `<chain>:<address>`, the chain by DefiLlama's own name
 * for it (`defiLlamaChain` in a chain's `priceServices`), and one request
 * can name several coins. A coin DefiLlama has no price for is left out
 * of its answer, which is no error.
 *
 * A request for a past moment that DefiLlama refuses for asking too often
 * (http 429) is sent again, on the schedule every price source shares
 * (./price-source-backoff.js). While the cool-down after such a refusal
 * stands, a past lookup waits it out, and a lookup of a price now does
 * not ask DefiLlama, so the next service in the operator's order answers.
 */

const { log } = require("../lib/log");
const { loadMergedDefaults } = require("../lib/load-merged-defaults");
const { SETTING_BOUNDS } = require("../lib/setting-bounds");
const { withinBound, boundText } = require("../lib/range-check");
const { priceServiceBaseUrl } = require("../lib/price-service-urls");
const { retryOn429, penaltyWaitMs } = require("./price-source-backoff");

/** DefiLlama's name in the backoff every price source shares. */
const SOURCE = "defillama";

/** DefiLlama's key in price-services.json and setting-bounds.json. */
const _SERVICE = "defiLlama";

/**
 * One of the two figures that decide what a record near a past moment
 * counts as, in seconds, read from price-services.json when asked for.
 *
 * @param {'atTheMinuteSec'|'estimateWithinSec'} name
 * @returns {number}
 * @throws {Error} When the value is outside its range in
 *   setting-bounds.json, naming it.
 */
function _window(name) {
  const value = loadMergedDefaults("price-services.json")[_SERVICE]?.[name];
  const bound = SETTING_BOUNDS[_SERVICE][name];
  if (withinBound(value, bound)) return value;
  throw new Error(
    `[config] price-services.json → ${_SERVICE}.${name} must be ` +
      `${boundText(bound)}; it is ${JSON.stringify(value)}.`,
  );
}

/**
 * How far from a past moment a record may be, in seconds, to count as the
 * price at that minute and as an estimate of it.
 *
 * @returns {{atTheMinuteSec: number, estimateWithinSec: number}}
 */
function defiLlamaWindows() {
  return {
    atTheMinuteSec: _window("atTheMinuteSec"),
    estimateWithinSec: _window("estimateWithinSec"),
  };
}

/**
 * A finite number from a number or the text of one, else null.
 *
 * @param {*} value
 * @returns {number|null}
 */
function _number(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * The records of one chain's coins in an answer, by lower-case address.
 * A coin with no price above zero, or with no time, is left out.
 *
 * @param {*} json  The answer's body.
 * @param {string} chain  DefiLlama's name for the chain asked about.
 * @returns {Object<string, {price: number, timestamp: number}>}
 */
function _recordsOf(json, chain) {
  const records = {};
  const coins = json?.coins;
  if (coins === null || typeof coins !== "object") return records;
  const prefix = `${chain}:`.toLowerCase();
  for (const [id, coin] of Object.entries(coins)) {
    if (!id.toLowerCase().startsWith(prefix)) continue;
    const price = _number(coin?.price);
    const timestamp = _number(coin?.timestamp);
    if (price === null || price <= 0 || timestamp === null) continue;
    records[id.slice(prefix.length).toLowerCase()] = { price, timestamp };
  }
  return records;
}

/**
 * One request for the records of one chain's coins.
 *
 * @param {string} path  The request's path below the api's address, up
 *   to the list of coins.
 * @param {string} chain  DefiLlama's name for the coins' chain.
 * @param {string[]} addresses  The coins' addresses.
 * @returns {Promise<{status: number, records: object}>}  `status` is the
 *   http status, 0 when the request fails on the way; `records` is by
 *   lower-case address, and empty unless the status is 200.
 */
async function _fetchRecordsOnce(path, chain, addresses) {
  const coins = addresses.map((address) => `${chain}:${address}`).join(",");
  try {
    const res = await fetch(
      `${priceServiceBaseUrl(_SERVICE)}${path}/${coins}`,
      { method: "GET", headers: { Accept: "application/json" } },
    );
    if (!res.ok) return { status: res.status, records: {} };
    return { status: 200, records: _recordsOf(await res.json(), chain) };
  } catch (err) {
    log.warn("[price-fetcher] DefiLlama error — %s", err.message ?? err);
    return { status: 0, records: {} };
  }
}

/**
 * A coin's price now at DefiLlama, with the Unix second its record is of,
 * so the caller can tell whether it is fresh enough to count as a price
 * now. DefiLlama is not asked while its cool-down after a refusal stands.
 *
 * @param {string} chain  DefiLlama's name for the coin's chain.
 * @param {string} address  The coin's address.
 * @returns {Promise<{price: number, timestamp: number}|null>}  null when
 *   DefiLlama has no price for the coin, refuses, or cannot be reached.
 */
async function defiLlamaCurrent(chain, address) {
  if (penaltyWaitMs(SOURCE) > 0) return null;
  const res = await _fetchRecordsOnce("/prices/current", chain, [address]);
  const record = res.records[address.toLowerCase()];
  return record === undefined ? null : record;
}

/** Wait out DefiLlama's cool-down after a refusal, if one stands. */
async function _waitOutCoolDown() {
  const ms = penaltyWaitMs(SOURCE);
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The record DefiLlama holds nearest a past moment, for each of one
 * chain's coins, in one request. A refusal for asking too often is
 * retried; any other failure gives no record, as a coin DefiLlama does
 * not cover gives none.
 *
 * @param {string} chain  DefiLlama's name for the coins' chain.
 * @param {string[]} addresses  The coins' addresses; none asks nothing.
 * @param {number} timestamp  Unix seconds of the moment.
 * @returns {Promise<Object<string, {price: number, timestamp: number}>>}
 *   Each coin's record, by lower-case address.
 */
async function defiLlamaRecordsNear(chain, addresses, timestamp) {
  if (addresses.length === 0 || !Number.isFinite(timestamp)) return {};
  const moment = Math.floor(timestamp);
  const res = await retryOn429({
    source: SOURCE,
    label: `records near ts=${moment}`,
    fetchOnce: async () => {
      await _waitOutCoolDown();
      return _fetchRecordsOnce(
        `/prices/historical/${moment}`,
        chain,
        addresses,
      );
    },
  });
  if (res.status !== 200 && res.status !== 0)
    log.warn(
      "[price-fetcher] DefiLlama records near ts=%d status=%d (treating as none)",
      moment,
      res.status,
    );
  return res.records;
}

/**
 * A record's price when the record is no farther from a moment than a
 * given span, else 0.
 *
 * @param {{price: number, timestamp: number}|undefined} record
 * @param {number} timestamp  Unix seconds of the moment.
 * @param {number} withinSec  The farthest the record may be, in seconds.
 * @returns {number}
 */
function priceWithin(record, timestamp, withinSec) {
  if (record === undefined) return 0;
  return Math.abs(record.timestamp - timestamp) <= withinSec ? record.price : 0;
}

module.exports = {
  defiLlamaCurrent,
  defiLlamaRecordsNear,
  defiLlamaWindows,
  priceWithin,
};
