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
 * - A request CoinGecko refuses the key for is sent again without the
 *   key at once, and the key rests, so one refusal costs no price. A
 *   refusal of the key is http 429, a 401 or a 403 that is not the
 *   request's, or a 400 that carries one of CoinGecko's codes for a key,
 *   which is how it answers a key sent to the other type's api.
 * - A request made with a key follows no redirect, which would carry
 *   the key to another address.
 *
 * Three refusals are the request's, not the key's, and are answered as
 * they come, with no rest and no second request: the key's plan does not
 * include the request, the moment asked about is older than the plan's
 * history, or a parameter of the request is wrong.
 * `_refusalIsTheRequests` tells them by the answer's body.
 *
 * CoinGecko answers a moment older than the plan's history, with a key
 * or at GeckoTerminal, with http 401, which says the request carries no
 * valid key, and a message that begins "You can only access data from
 * the past ". The key is valid; the plan does not hold what is asked.
 * The status is put right to 403, the code for a request whose
 * credentials are valid and not enough for it (RFC 9110), and the answer
 * is logged as having come with an incorrect one (`_corrected`).
 *
 * CoinGecko also gives a listed coin's own price, by the coin's
 * contract, which GeckoTerminal does not. `coinGeckoKeyedRequest` sends
 * such a request, which is made only with a key
 * (./coingecko-listed-history.js).
 */

const { log } = require("../lib/log");
const { GECKO_TERMINAL_API } = require("../lib/price-service-urls");
const { readAnswerBody, replyForLog } = require("../lib/http-error-reply");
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
 * How CoinGecko's message begins, written exactly as CoinGecko writes it,
 * when the moment asked about is older than the history the plan holds:
 * at its own api with a key, and at GeckoTerminal with none.
 */
const _PAST_PLAN_HISTORY = "You can only access data from the past ";

/**
 * CoinGecko's messages in an answer's body: its own
 * (`status.error_message`, also under `error`) and the pools api's
 * (`errors[].title`).
 *
 * @param {*} body  The answer's body, parsed.
 * @returns {string[]}
 */
function _messagesIn(body) {
  const pools = Array.isArray(body?.errors)
    ? body.errors.map((e) => e?.title)
    : [];
  return [
    body?.status?.error_message,
    body?.error?.status?.error_message,
    ...pools,
  ].filter((m) => typeof m === "string");
}

/**
 * Whether an answer says the moment asked about is older than the history
 * the plan holds: one of CoinGecko's messages begins with exactly
 * `_PAST_PLAN_HISTORY`.
 *
 * @param {*} body  The answer's body, parsed.
 * @returns {boolean}
 */
function _saysPastPlanHistory(body) {
  return _messagesIn(body).some((m) => m.startsWith(_PAST_PLAN_HISTORY));
}

/**
 * An answer with its http status put right. CoinGecko answers a moment
 * older than the history the plan holds with http 401 (Unauthorized),
 * which says a valid key is missing; the correct code is 403
 * (Forbidden), for a request refused for what it asks, whose
 * credentials, if any, are valid and not enough for it (RFC 9110). The
 * answer is logged as having come with an incorrect code, naming the
 * correct one, and is passed on with 403.
 *
 * @param {CoinGeckoAnswer} answer  As read.
 * @param {string} source  Where it came from: "CoinGecko", its own api
 *   with the key, or "GeckoTerminal".
 * @returns {CoinGeckoAnswer}
 */
function _corrected(answer, source) {
  if (answer.status !== 401 || !_saysPastPlanHistory(answer.body))
    return answer;
  log.warn(
    "[price-fetcher] %s answered with an incorrect http error code: 401 (Unauthorized), which says a valid key is missing. The correct code is 403 (Forbidden): the request asks for data older than %s allows. LP Ranger takes it as 403. Its reply: %s",
    source,
    source,
    replyForLog(answer.body),
  );
  return { ...answer, status: 403 };
}

/**
 * An answer as the callers read it: its http status, whether that is a
 * success, and its body: a success parsed, or null when it is not JSON;
 * an error's reply parsed when it is JSON, else its text, so it can be
 * logged (`readAnswerBody`, src/lib/http-error-reply.js).
 * @typedef {{ok: boolean, status: number, body: *}} CoinGeckoAnswer
 */

/**
 * Send one request and read its answer. A request made with a key
 * follows no redirect: one to another address would carry the key's
 * header there.
 *
 * @param {string} url  The whole address.
 * @param {Object<string, string>|null} [keyHeader]  The key's header,
 *   for a request made with one.
 * @returns {Promise<CoinGeckoAnswer>}
 * @throws {Error} When the request cannot be sent, as `fetch` throws
 *   it, a keyed request answered with a redirect included.
 */
async function _send(url, keyHeader = null) {
  const keyed = keyHeader !== null;
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json", ...(keyed ? keyHeader : {}) },
    redirect: keyed ? "error" : "follow",
  });
  const body = await readAnswerBody(res);
  const answer = { ok: res.ok, status: res.status, body };
  return _corrected(answer, keyed ? "CoinGecko" : "GeckoTerminal");
}

/**
 * Whether a refusal of a keyed request (http 401 or 403) is the
 * request's and not the key's. CoinGecko answers a refused key with one
 * of its own codes for it, so a refusal is the request's when its code
 * is one of `_REQUEST_REFUSAL_CODES`, or when it is the pools api's own
 * refusal, a list of errors with no code, which is how that api refuses
 * a moment older than the plan's history. A message that says the moment
 * is older than the plan's history is the request's whatever code comes
 * with it (`_saysPastPlanHistory`).
 *
 * @param {*} body  The refusal's body, parsed.
 * @returns {boolean}
 */
function _refusalIsTheRequests(body) {
  if (_saysPastPlanHistory(body)) return true;
  const code = _codeIn(body);
  if (code !== null) return _REQUEST_REFUSAL_CODES.includes(code);
  return Array.isArray(body?.errors);
}

/**
 * CoinGecko's own code in an answer's body.
 *
 * @param {*} body  The answer's body, parsed.
 * @returns {*}  The code, or null when the body carries none.
 */
function _codeIn(body) {
  const code = body?.status?.error_code ?? body?.error?.status?.error_code;
  return code === undefined || code === null ? null : code;
}

/**
 * Whether an answer of http 400 to a keyed request is a refusal of the
 * key: its body carries one of CoinGecko's own codes, and that code is
 * not one of the request's. A 400 with no code is a request CoinGecko
 * could not take, and says nothing against the key.
 *
 * @param {*} body  The answer's body, parsed.
 * @returns {boolean}
 */
function _codeIsTheKeys(body) {
  const code = _codeIn(body);
  return code !== null && !_REQUEST_REFUSAL_CODES.includes(code);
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
  const { status, body } = answer;
  /*-
   *  A 400 is a request CoinGecko could not take. It is the key's only
   *  when CoinGecko gives one of its own codes with it and the code is
   *  not one of the request's: that is how it answers a key sent to the
   *  other type's api.
   */
  if (status === 400 && _codeIsTheKeys(body)) {
    restKey(_SERVICE, status, body);
    return { answer, keyRefused: true };
  }
  if (!isKeyRefusal(status)) {
    noteKeyAnswer(_SERVICE, status, body);
    return { answer, keyRefused: false };
  }
  /*-
   *  A 429 is always the key's: it has had too many requests. A 401 or a
   *  403 is the key's unless the body says the request is at fault, and
   *  CoinGecko then took the key.
   */
  const keyRefused = status === 429 || !_refusalIsTheRequests(body);
  if (keyRefused) restKey(_SERVICE, status, body);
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
