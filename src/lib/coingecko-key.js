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
 * crypto-price-fetchers (`COINGECKO_KEY_TYPES`). The address of each
 * type's api is LP Ranger's setting, in price-services.json, as every
 * price service's address is, and so is the time a check of a key is
 * given; test/coingecko-key.test.js holds the shipped addresses to the
 * key store's. Every question LP Ranger puts to CoinGecko about a key
 * goes through `askCoinGeckoAbout`, at those addresses.
 *
 * The server asks about a key when it is saved, as each type in turn
 * (src/server/api-key-save.js), when the keys are opened and when the
 * key dialog asks for the keys' states; the headless bot when it opens
 * the keys (src/lib/price-service-keys.js); and the bookkeeping report
 * as it starts (util/bookkeeping/saved-keys.js).
 */

const { COINGECKO_KEY_TYPES } = require("crypto-price-fetchers/api-key-store");
const {
  fetchWithinTimeLimit,
} = require("crypto-price-fetchers/lib/time-limited-fetch");
const { log } = require("./log");
const { readErrorReply, replyForLog } = require("./http-error-reply");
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

/*-
 *  The http statuses CoinGecko refuses a key with at its ping. A status
 *  of 500 or more, or no answer, is CoinGecko's own failure and says
 *  nothing of the key.
 */
const _KEY_REFUSED = Object.freeze([400, 401, 403]);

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
 * Ask CoinGecko whether it takes a key as a type: its ping, which names
 * no coin, sent to the api of that type with the key in that type's
 * header. The request follows no redirect, which would carry the key to
 * another address, and is given the time a key check is given
 * (`keyChecks.timeoutSec` in price-services.json).
 *
 * @param {string} key      The key.
 * @param {string} keyType  One of `COINGECKO_KEY_TYPE_NAMES`.
 * @returns {Promise<string>}  "valid" when CoinGecko takes the key as
 *   that type, "quota" when it refuses for too many requests (http 429),
 *   or "invalid" when it refuses the key (http 400, 401 or 403).
 * @throws {Error} When the answer says nothing of the key: CoinGecko
 *   cannot be reached, gives no answer in time, or answers with any
 *   other status, which the error carries as `status`. Any answer that is
 *   not a success is logged with CoinGecko's reply, which says why.
 */
async function askCoinGeckoAbout(key, keyType) {
  const keyApi = coinGeckoKeyApi(keyType);
  const url = `${keyApi.baseUrl}/ping`;
  log.info("[coingecko] Checking a key as %s → GET %s", keyType, url);
  const res = await fetchWithinTimeLimit(
    url,
    {
      headers: { Accept: "application/json", [keyApi.header]: key },
      redirect: "error",
    },
    {
      timeoutMs: priceServiceNumber("keyChecks.timeoutSec") * 1000,
      name: "CoinGecko",
    },
  );
  if (res.ok) return "valid";
  log.warn(
    "[coingecko] The check of the key as %s answered status %d, its reply: %s",
    keyType,
    res.status,
    replyForLog(await readErrorReply(res), [key]),
  );
  if (res.status === 429) return "quota";
  if (_KEY_REFUSED.includes(res.status)) return "invalid";
  throw Object.assign(
    new Error(`CoinGecko answered the check of the key with ${res.status}`),
    { status: res.status },
  );
}

/**
 * Ask CoinGecko about the key held in memory, at the api of the key's
 * type.
 *
 * @returns {Promise<string|null>}  "valid" when CoinGecko takes the key,
 *   "quota" when it refuses for too many requests, "invalid" when it
 *   refuses the key or the key is held with no type, or null with no key
 *   held.
 * @throws {Error} When CoinGecko's answer says nothing of the key, as
 *   `askCoinGeckoAbout` throws it.
 */
async function pingCoinGecko() {
  const key = getApiKey("coingecko");
  if (key === null) return null;
  const keyType = getApiKeyType("coingecko");
  if (!COINGECKO_KEY_TYPE_NAMES.includes(keyType)) {
    log.warn(
      "[coingecko] The key is saved with no type, so it cannot be used: enter it again in Settings",
    );
    return "invalid";
  }
  const verdict = await askCoinGeckoAbout(key, keyType);
  if (verdict === "valid") log.info("[coingecko] Key valid");
  else if (verdict === "quota")
    log.warn("[coingecko] Key valid but out of calls (status 429)");
  else log.warn("[coingecko] Key INVALID: CoinGecko refused it");
  return verdict;
}

module.exports = {
  COINGECKO_KEY_TYPE_NAMES,
  coinGeckoKeyApi,
  askCoinGeckoAbout,
  pingCoinGecko,
};
