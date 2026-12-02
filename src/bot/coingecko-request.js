"use strict";

/**
 * @file src/bot/coingecko-request.js
 * @module coingeckoRequest
 * @description
 * One request to CoinGecko, sent the one way: with the operator's api
 * key at CoinGecko's own api, or with no key at GeckoTerminal.
 *
 * CoinGecko serves the prices of decentralized exchanges' pools from two
 * places with the same requests and the same answers. GeckoTerminal is
 * its public api, which takes no key and allows few requests a minute.
 * CoinGecko's own api serves them under `/onchain` to a caller with an
 * api key, at the pace of the key's plan. `coinGeckoPoolsRequest` sends
 * every such request LP Ranger makes: a token's price now, a pool's
 * candles, a pool, and a token's pools (./price-sources-current.js,
 * ./gecko-candles.js, ./gecko-pool-cache.js).
 *
 * How a request is sent:
 *
 * - With a key stored, switched on and not resting (`usableKey`,
 *   ./price-key-rest.js): to the api of the key's type, the key in that
 *   type's header and never in the url (src/lib/coingecko-key.js), at the
 *   key's own pace (./gecko-rate-limit.js).
 * - Otherwise: to GeckoTerminal, at its public pace.
 * - A request CoinGecko refuses the key for (http 401, 403 or 429) is
 *   sent again without the key at once, and the key rests, so one
 *   refusal costs no price.
 *
 * Two refusals are the request's, not the key's, and are answered as
 * they come, with no rest and no second request: the key's plan does not
 * include the request, or the moment asked about is older than the
 * plan's history. `_refusalIsTheRequests` tells them by the answer's
 * body.
 *
 * CoinGecko also gives a listed coin's own price, by the coin's
 * contract, which GeckoTerminal does not. `coinGeckoKeyedRequest` sends
 * such a request, which is made only with a key
 * (./coingecko-listed-history.js).
 */

const { GECKO_TERMINAL_API } = require("../lib/price-service-urls");
const { coinGeckoKeyApi } = require("../lib/coingecko-key");
const { geckoRateLimit, coinGeckoKeyRateLimit } = require("./gecko-rate-limit");
const {
  usableKey,
  isKeyRefusal,
  restKey,
  noteKeyTaken,
  noteKeyAnswer,
} = require("./price-key-rest");

/** CoinGecko's name among the keyed services. */
const _SERVICE = "coingecko";

/**
 * CoinGecko's own codes for a refusal that is the request's and not the
 * key's: 10005, the key's plan does not include the request; 10012, the
 * moment is older than the plan's history; 10014, a parameter of the
 * request is wrong.
 */
const _REQUEST_REFUSAL_CODES = Object.freeze([10005, 10012, 10014]);

/**
 * An answer as the callers read it: its http status, whether that is a
 * success, and its body parsed, or null for a body that is not JSON.
 * @typedef {{ok: boolean, status: number, body: *}} CoinGeckoAnswer
 */

/**
 * Send one request and read its answer.
 *
 * @param {string} url  The whole address.
 * @param {Object<string, string>} [keyHeader]  The key's header, for a
 *   request made with one.
 * @returns {Promise<CoinGeckoAnswer>}
 */
async function _send(url, keyHeader = {}) {
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json", ...keyHeader },
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    // A body that is not JSON holds nothing to read.
  }
  return { ok: res.ok, status: res.status, body };
}

/**
 * Whether a refusal of a keyed request (http 401 or 403) is the
 * request's and not the key's. CoinGecko answers a refused key with one
 * of its own codes for it, so a refusal is the request's when its code
 * is one of `_REQUEST_REFUSAL_CODES`, or when it is the pools api's own
 * refusal, a list of errors with no code, which is how that api refuses
 * a moment older than the plan's history.
 *
 * @param {*} body  The refusal's body, parsed.
 * @returns {boolean}
 */
function _refusalIsTheRequests(body) {
  const code = body?.status?.error_code ?? body?.error?.status?.error_code;
  if (code !== undefined && code !== null)
    return _REQUEST_REFUSAL_CODES.includes(code);
  return Array.isArray(body?.errors);
}

/**
 * The key to send a request with now, with where its type is taken; null
 * when the request is to go without a key.
 *
 * @returns {{key: string, baseUrl: string, header: string,
 *   callsPerMinute: number}|null}
 */
function _keyNow() {
  const held = usableKey(_SERVICE);
  if (held === null) return null;
  const api = coinGeckoKeyApi(held.keyType);
  return api === null ? null : { key: held.key, ...api };
}

/**
 * Send a request to CoinGecko's own api with the key, at the key's pace,
 * and tell the refused-key rule what came back.
 *
 * @param {object} keyed  As `_keyNow` gives it.
 * @param {string} path   The request's path and query below the api.
 * @returns {Promise<{answer: CoinGeckoAnswer, keyRefused: boolean}>}
 *   `keyRefused` is true when CoinGecko refused the key itself.
 */
async function _sendWithKey(keyed, path) {
  await coinGeckoKeyRateLimit(keyed.callsPerMinute);
  const answer = await _send(`${keyed.baseUrl}${path}`, {
    [keyed.header]: keyed.key,
  });
  if (!isKeyRefusal(answer.status)) {
    noteKeyAnswer(_SERVICE, answer.status);
    return { answer, keyRefused: false };
  }
  /*-
   *  A 429 is always the key's: it has had too many requests. A 401 or a
   *  403 is the key's unless the body says the request is at fault, and
   *  CoinGecko then took the key.
   */
  const keyRefused =
    answer.status === 429 || !_refusalIsTheRequests(answer.body);
  if (keyRefused) restKey(_SERVICE, answer.status);
  else noteKeyTaken(_SERVICE);
  return { answer, keyRefused };
}

/**
 * Send one request for a pool's or a token's prices at a decentralized
 * exchange: with the key at CoinGecko's own api when one is usable, else
 * at GeckoTerminal. A request the key is refused for is sent again
 * without it at once.
 *
 * @param {string} path  The request's path and query below the pools
 *   api, such as `/networks/pulsechain/pools/0x…/ohlcv/minute?limit=1`.
 *   It is the same at both places.
 * @returns {Promise<CoinGeckoAnswer>}
 * @throws {Error} When a request cannot be sent, as `fetch` throws it.
 */
async function coinGeckoPoolsRequest(path) {
  const keyed = _keyNow();
  if (keyed !== null) {
    const { answer, keyRefused } = await _sendWithKey(keyed, `/onchain${path}`);
    if (!keyRefused) return answer;
  }
  await geckoRateLimit();
  return _send(`${GECKO_TERMINAL_API}${path}`);
}

/**
 * Send one request CoinGecko answers only with a key, such as a listed
 * coin's own price.
 *
 * @param {string} path  The request's path and query below CoinGecko's
 *   api, such as `/coins/pulsechain/contract/0x…/market_chart/range?…`.
 * @returns {Promise<CoinGeckoAnswer|null>}  null when no key is usable,
 *   or when CoinGecko refused the key; then nothing was learned.
 * @throws {Error} When the request cannot be sent, as `fetch` throws it.
 */
async function coinGeckoKeyedRequest(path) {
  const keyed = _keyNow();
  if (keyed === null) return null;
  const { answer, keyRefused } = await _sendWithKey(keyed, path);
  return keyRefused ? null : answer;
}

module.exports = {
  coinGeckoPoolsRequest,
  coinGeckoKeyedRequest,
  _refusalIsTheRequests,
};
