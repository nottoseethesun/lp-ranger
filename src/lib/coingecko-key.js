"use strict";

/**
 * @file src/lib/coingecko-key.js
 * @description
 * The CoinGecko api key: the two types a key comes in, where a key of
 * each type is taken, and whether CoinGecko takes a key.
 *
 * CoinGecko gives two types of key, and takes each at an api of its own:
 * a Demo key, which is free, at its public api, and a key of one of its
 * paid plans at its Pro api. Each goes in a header of its own. A key
 * sent to the other type's api is refused, so LP Ranger keeps a key's
 * type beside the key (src/lib/api-key-store.js) and sends every request
 * by it (src/bot/coingecko-request.js).
 *
 * The types and their headers are those of the key store of
 * crypto-price-fetchers (`COINGECKO_KEY_TYPES`), whose own checks find a
 * new key's type when it is saved. The address of each type's api is
 * LP Ranger's setting, in price-services.json, as every price service's
 * address is; test/coingecko-key.test.js holds the shipped addresses to
 * the key store's.
 *
 * The server asks about a key when it is saved, when the keys are opened
 * and when the key dialog opens; the headless bot when it opens the
 * keys (src/lib/price-service-keys.js).
 */

const { COINGECKO_KEY_TYPES } = require("crypto-price-fetchers/api-key-store");
const { log } = require("./log");
const { getApiKey, getApiKeyType } = require("./api-key-holder");
const { priceServiceBaseUrl } = require("./price-service-urls");
const { priceServiceNumber } = require("./price-service-settings");

/** CoinGecko's key in price-services.json. */
const _SERVICE = "coinGecko";

/**
 * The types a CoinGecko key comes in, in the order a new key is asked
 * about as each: a Demo key first, then a paid plan's.
 */
const COINGECKO_KEY_TYPE_NAMES = Object.freeze(
  Object.keys(COINGECKO_KEY_TYPES),
);

/**
 * Where a key of a type is taken, the header it goes in, and the pace
 * LP Ranger keeps to with it (`callsPerMinute` in price-services.json,
 * under the plan's own limit).
 *
 * @param {string|null} keyType  One of `COINGECKO_KEY_TYPE_NAMES`.
 * @returns {{baseUrl: string, header: string, callsPerMinute: number}|null}
 *   null for a type CoinGecko does not have, as a key saved with no type
 *   has none.
 */
function coinGeckoKeyApi(keyType) {
  if (!COINGECKO_KEY_TYPE_NAMES.includes(keyType)) return null;
  return {
    baseUrl: priceServiceBaseUrl(_SERVICE, keyType),
    header: COINGECKO_KEY_TYPES[keyType].header,
    callsPerMinute: priceServiceNumber(`${_SERVICE}.${keyType}.callsPerMinute`),
  };
}

/**
 * The type CoinGecko takes a new key as: the key is asked about as each
 * type in turn, with the key store's own checks.
 *
 * @param {string} key  The key.
 * @param {object} [options]  What the key store's checks take; a test
 *   passes its own `fetch`.
 * @returns {Promise<string|null>}  "demo" or "paid", or null when
 *   CoinGecko refuses the key as each.
 * @throws {Error} When CoinGecko does not answer a check, or answers so
 *   that neither can be told.
 */
async function coinGeckoKeyTypeOf(key, options = {}) {
  for (const keyType of COINGECKO_KEY_TYPE_NAMES) {
    const verdict = await COINGECKO_KEY_TYPES[keyType].check(key, options);
    if (verdict === "valid") return keyType;
  }
  return null;
}

/**
 * Ask CoinGecko about the key held in memory, at the api of the key's
 * type. The request is CoinGecko's ping, which names no coin. It is made
 * here, and not by the key store's check, because that check does not
 * tell a key that is out of calls from a request that failed.
 *
 * @returns {Promise<string|null>}  "valid" when CoinGecko takes the key,
 *   "quota" when it refuses for too many requests (http 429), "invalid"
 *   for any other refusal or a key held with no type, or null with no
 *   key held.
 */
async function pingCoinGecko() {
  const key = getApiKey("coingecko");
  if (key === null) return null;
  const keyApi = coinGeckoKeyApi(getApiKeyType("coingecko"));
  if (keyApi === null) {
    log.warn(
      "[coingecko] The key is saved with no type, so it cannot be used: enter it again in Settings",
    );
    return "invalid";
  }
  const url = `${keyApi.baseUrl}/ping`;
  log.info("[coingecko] Validating key → GET %s", url);
  const res = await fetch(url, {
    headers: { Accept: "application/json", [keyApi.header]: key },
  });
  if (res.ok) {
    log.info("[coingecko] Key valid (status %d)", res.status);
    return "valid";
  }
  if (res.status === 429) {
    log.warn("[coingecko] Key valid but out of calls (status 429)");
    return "quota";
  }
  log.warn("[coingecko] Key INVALID (status %d)", res.status);
  return "invalid";
}

module.exports = {
  COINGECKO_KEY_TYPE_NAMES,
  coinGeckoKeyApi,
  coinGeckoKeyTypeOf,
  pingCoinGecko,
};
