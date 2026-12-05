"use strict";

/**
 * @file src/bot/price-key-rest.js
 * @module priceKeyRest
 * @description
 * Whether a price service's api key may be used for a request, and the
 * rest a key takes after its service refuses it.
 *
 * Some price services answer only with the operator's api key
 * (src/lib/price-service-keys.js). A service refuses a key with http 401
 * or 403 when it does not take the key, and with 429 when the key has
 * had too many requests. Asking again with the same key at once only
 * earns another refusal, and for some services a refused request counts
 * against the key all the same. So one rule holds for every key:
 *
 * - A refused key rests: it is left unused for a time that doubles with
 *   each refusal in a row, from the backoff's first delay up to its
 *   cap, ten seconds and two minutes as shipped (`backoff` in
 *   price-services.json; ./price-source-backoff.js keeps the count, as
 *   it does for the services themselves).
 * - While a key rests, the lookup goes on without it: `usableKey` gives
 *   none, as when no key is stored or its switch is off, and the next
 *   service in the operator's order answers.
 * - The first answer that is not a refusal ends the rest.
 *
 * Every request made with a key takes the key from `usableKey` and tells
 * `noteKeyAnswer` the status it was answered with: Moralis's
 * (./price-sources-current.js, ./price-sources-historical.js),
 * CoinGecko's (./coingecko-request.js) and DexTools's
 * (./dextools-prices.js).
 */

const { log } = require("../lib/log");
const { replyForLog } = require("../lib/http-error-reply");
const { SERVICE_NAMES } = require("../lib/price-service-rankings");
const {
  getApiKey,
  getApiKeyType,
  isServiceEnabled,
} = require("../lib/api-key-holder");
const {
  penaltyWaitMs,
  noteRefusal,
  noteOk,
} = require("./price-source-backoff");

/**
 * The statuses a service refuses a key with: it does not take the key
 * (401, 403), or the key has had too many requests (429).
 */
const _REFUSALS = Object.freeze([401, 403, 429]);

/** A key's name in the backoff, apart from its service's own. */
const _source = (service) => `key:${service}`;

/**
 * The key to send a service's request with now: one that is stored,
 * switched on, and not resting after a refusal.
 *
 * @param {string} service  The service, by the name its key is stored
 *   under (e.g. "moralis").
 * @returns {{key: string, keyType: string|null}|null}  The key, with its
 *   type for a service whose keys come in types, or null when the
 *   request is to be made without a key, or not at all.
 */
function usableKey(service) {
  if (!isServiceEnabled(service)) return null;
  const key = getApiKey(service);
  if (key === null) return null;
  if (penaltyWaitMs(_source(service)) > 0) return null;
  return { key, keyType: getApiKeyType(service) };
}

/**
 * Whether a status is one a service refuses a key with.
 *
 * @param {number} status  The http status of the answer.
 * @returns {boolean}
 */
function isKeyRefusal(status) {
  return _REFUSALS.includes(status);
}

/**
 * Rest a service's key after the service refused it, and log how long,
 * with the service's reply, which says why (src/lib/http-error-reply.js;
 * the key itself is taken out of it).
 *
 * @param {string} service  The service whose key was refused.
 * @param {number} status   The http status it was refused with.
 * @param {*} [reply]  The refusal's reply: parsed JSON, text, or null
 *   when none could be read. Left out for a refusal found some other
 *   way than one answer, which logs no reply.
 */
function restKey(service, status, reply) {
  const ms = noteRefusal(_source(service));
  const said =
    reply === undefined
      ? ""
      : `, its reply: ${replyForLog(reply, [getApiKey(service)])}`;
  log.warn(
    "[price-fetcher] %s refused its API key (status %d%s): the key rests for %d s, and prices come from the other services meanwhile",
    SERVICE_NAMES[service],
    status,
    said,
    Math.ceil(ms / 1000),
  );
}

/**
 * Tell the rule a service took the key, which ends the key's rest and
 * the count of refusals in a row.
 *
 * @param {string} service  The service that took its key.
 */
function noteKeyTaken(service) {
  noteOk(_source(service));
}

/**
 * Tell the rule what a service answered a keyed request with. A refusal
 * rests the key. An answer that shows the service took the key ends its
 * rest. A failure of the service itself (a status of 500 or more, or no
 * answer, given as 0) says nothing of the key and changes nothing.
 *
 * @param {string} service  The service the request went to.
 * @param {number} status   The http status of its answer, 0 for none.
 * @param {*} [reply]  Its reply, logged with a refusal; null when none
 *   could be read.
 */
function noteKeyAnswer(service, status, reply = null) {
  if (isKeyRefusal(status)) restKey(service, status, reply);
  else if (status > 0 && status < 500) noteKeyTaken(service);
}

module.exports = {
  usableKey,
  isKeyRefusal,
  restKey,
  noteKeyTaken,
  noteKeyAnswer,
};
