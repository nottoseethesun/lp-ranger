"use strict";

/**
 * @file src/bot/dextools-prices.js
 * @module dextoolsPrices
 * @description
 * A token's price now, from DexTools.
 *
 * DexTools gives a token's current price by the token's contract
 * address, on a chain it names its own way (`dexToolsChain` in the
 * chain's `priceServices`). It answers only with the operator's api key,
 * and gives no price at a past moment, so it is ranked among the
 * services that give only a price now
 * (src/lib/price-service-rankings.js).
 *
 * How `dexToolsCurrent` asks for a price:
 *
 * - Only with a key stored, switched on and not resting (`usableKey`,
 *   ./price-key-rest.js).
 * - At the address of the key's plan, which is found the first time it
 *   is needed (`heldDexToolsPlan`, src/lib/dextools-key.js). A key no
 *   plan's address takes rests, as a refused key does.
 * - In its turn. Every request to DexTools waits for the pace of the
 *   key's plan (`inDexToolsTurn`). The Trial plan allows one request a
 *   second and one at a time, so with a Trial key a burst of lookups is
 *   answered one a second.
 * - A refusal of the key (http 401, 403 or 429) rests the key, and the
 *   lookup goes on to the next service in the operator's order.
 * - A request DexTools does not answer rests DexTools itself, for a time
 *   that doubles with each failure in a row
 *   (./price-source-backoff.js). Requests wait their turn one behind
 *   another, so without that rest each lookup in line would wait out an
 *   unanswered request of its own.
 * - A request whose turn comes while either rest stands is not sent. A
 *   turn ends only once its answer has been read, so the rest one
 *   request brings on is in force before the next in line is sent.
 */

const { log } = require("../lib/log");
const { replyForLog } = require("../lib/http-error-reply");
const { getApiKey } = require("../lib/api-key-holder");
const { heldDexToolsPlan, inDexToolsTurn } = require("../lib/dextools-key");
const { formatToken } = require("./price-source-cascade");
const {
  usableKey,
  isKeyRefusal,
  restKey,
  noteKeyAnswer,
} = require("./price-key-rest");
const {
  penaltyWaitMs,
  noteRefusal,
  noteOk,
} = require("./price-source-backoff");

/** The name DexTools's api key is stored under, and DexTools is ranked by. */
const _SERVICE = "dextools";

/** DexTools's own name in the backoff, apart from its key's. */
const _SOURCE = "dextools";

/**
 * The status DexTools's reference gives for a key it does not take, told
 * to the refused-key rule for a key no plan's address took.
 */
const _KEY_NOT_TAKEN = 403;

/**
 * Whether DexTools is to be asked now: a key is stored, switched on and
 * not resting, and DexTools itself is not resting after a request it did
 * not answer.
 *
 * @returns {boolean}
 */
function dexToolsUsable() {
  return penaltyWaitMs(_SOURCE) === 0 && usableKey(_SERVICE) !== null;
}

/**
 * The price in DexTools's answer to a price request. Its own client
 * reads the price inside a `data` wrapper; its reference shows the
 * figures with no wrapper. Each is read.
 *
 * @param {*} body  The answer's body, parsed.
 * @returns {number}  The price in USD, or 0 when the body holds none
 *   above zero.
 */
function _priceIn(body) {
  const price = Number(body?.data?.price ?? body?.price);
  return Number.isFinite(price) && price > 0 ? price : 0;
}

/**
 * Tell the right rest what went wrong asking DexTools. A refusal met
 * while the key's plan was being found is the key's, and rests the key.
 * Anything else is DexTools not answering, or answering with a failure
 * of its own, and rests DexTools.
 *
 * @param {Error & {status?: number}} err  What the request threw.
 * @param {string} address  The token asked about, for the log.
 */
function _noteFailure(err, address) {
  if (isKeyRefusal(err.status)) {
    restKey(_SERVICE, err.status, err.reply ?? null);
    return;
  }
  const ms = noteRefusal(_SOURCE);
  log.warn(
    "[price-fetcher] DexTools could not be asked for %s (%s): it is not asked for %d s, and prices come from the other services meanwhile",
    formatToken(address),
    err.message ?? err,
    Math.ceil(ms / 1000),
  );
}

/**
 * The plan to ask the held key's requests at: the one held with the key,
 * else found now. Lookups that need the plan at the same moment share
 * one finding, and each is told how it ended, so only the first to hear
 * of a failure notes it: the rest it brings on then stands, and the
 * others find DexTools not to be asked.
 *
 * @param {{key: string, keyType: string|null}} held  As `usableKey`
 *   gives the key.
 * @param {string} address  The token asked about, for the log.
 * @returns {Promise<string|null>}  null when the plan could not be
 *   found: no plan's address takes the key, which then rests, or
 *   DexTools could not be asked.
 */
async function _planOf(held, address) {
  if (held.keyType !== null) return held.keyType;
  let plan;
  try {
    plan = await heldDexToolsPlan();
  } catch (err) {
    if (dexToolsUsable()) _noteFailure(err, address);
    return null;
  }
  if (plan === null && dexToolsUsable()) restKey(_SERVICE, _KEY_NOT_TAKEN);
  return plan;
}

/**
 * Ask DexTools for a token's price, in the lookup's turn, and tell the
 * rests what came back before the turn ends.
 *
 * @param {(path: string) => Promise<{ok: boolean, status: number, body: *}>} send
 *   Sends one request at the key's plan (`inDexToolsTurn`).
 * @param {string} chain    DexTools's name for the token's chain.
 * @param {string} address  The token's contract address.
 * @returns {Promise<number>}  The price in USD, or 0.
 */
async function _askInTurn(send, chain, address) {
  // The turn may have come while DexTools or its key rested.
  if (!dexToolsUsable()) return 0;
  let answer;
  try {
    answer = await send(`/token/${chain}/${address.toLowerCase()}/price`);
  } catch (err) {
    _noteFailure(err, address);
    return 0;
  }
  noteOk(_SOURCE);
  noteKeyAnswer(_SERVICE, answer.status, answer.body);
  // A refusal of the key is logged as its rest begins.
  if (!answer.ok && !isKeyRefusal(answer.status))
    log.warn(
      "[price-fetcher] DexTools price of %s status=%d, its reply: %s",
      formatToken(address),
      answer.status,
      replyForLog(answer.body, [getApiKey(_SERVICE)]),
    );
  return answer.ok ? _priceIn(answer.body) : 0;
}

/**
 * A token's price now, from DexTools.
 *
 * @param {string} chain    DexTools's name for the token's chain
 *   (`dexToolsChain` in the chain's `priceServices`).
 * @param {string} address  The token's contract address.
 * @returns {Promise<number>}  The price in USD, or 0 when DexTools is not
 *   to be asked, did not answer, refused the key, or has no price for
 *   the token.
 */
async function dexToolsCurrent(chain, address) {
  if (penaltyWaitMs(_SOURCE) > 0) return 0;
  const held = usableKey(_SERVICE);
  if (held === null) return 0;
  const plan = await _planOf(held, address);
  if (plan === null) return 0;
  return inDexToolsTurn({ plan, key: held.key }, (send) =>
    _askInTurn(send, chain, address),
  );
}

module.exports = { dexToolsCurrent, dexToolsUsable };
