/**
 * @file src/lib/moralis-key.js
 * @description The stored Moralis api key: whether Moralis takes it.
 * The key is asked about when it is saved, when the keys are opened
 * (src/lib/price-service-keys.js, which also says whether the key is
 * used), and when the key dialog asks for its state
 * (src/server/api-key-status.js); util/bookkeeping checks it before a
 * report prices through it.
 */

"use strict";

const {
  fetchWithinTimeLimit,
} = require("crypto-price-fetchers/lib/time-limited-fetch");
const { log } = require("./log");
const { replyForLog } = require("./http-error-reply");
const config = require("./config");
const { getApiKey } = require("./api-key-holder");
const { MORALIS_API } = require("./price-service-urls");
const { priceServiceNumber } = require("./price-service-settings");

/**
 * The request that checks a Moralis key on a chain: the price of the
 * chain's wrapped native token, both named in its chains.json entry, so
 * the probe asks something Moralis answers for that chain.
 * @param {object} chain  A chains.json entry.
 * @returns {string|null} The url, or null for a chain with no Moralis id
 *   or no wrapped native token, which leaves nothing to probe with.
 */
function moralisProbeUrl(chain) {
  const moralisChain = chain.priceServices.moralisChain;
  const token = chain.nativeWrappedToken;
  if (moralisChain === "" || token === "") return null;
  return `${MORALIS_API}/erc20/${token}/price?chain=${moralisChain}`;
}

/*-
 *  The http statuses Moralis refuses a key with. A status of 500 or
 *  more, or no answer, is Moralis's own failure and says nothing of the
 *  key.
 */
const _KEY_REFUSED = Object.freeze([400, 401, 403]);

/**
 * Ping Moralis with the in-memory key; return "valid" | "invalid" | "quota",
 * or null with no key. On a chain Moralis is not asked about — no Moralis
 * id, or no wrapped native token to price — it answers "unsupported"
 * without a request: the key is there, and it is the chain that leaves it
 * unused, which the dashboard must not report as a missing key.
 * The request follows no redirect, which would carry the key to another
 * address, and is given the time a key check is given
 * (`keyChecks.timeoutSec` in price-services.json).
 * Logs the request URL, status, and response body for diagnostics.
 * @returns {Promise<string|null>}
 * @throws {Error} When the answer says nothing of the key: Moralis
 *   cannot be reached, gives no answer in time, or answers with a status
 *   that is neither a success nor a refusal of the key, which the error
 *   carries as `status`.
 */
async function pingMoralis() {
  const key = getApiKey("moralis");
  if (!key) return null;
  const url = moralisProbeUrl(config.CHAIN);
  if (url === null) {
    log.info(
      "[moralis] Key not checked: %s has no Moralis id or wrapped native token in chains.json",
      config.CHAIN_NAME,
    );
    return "unsupported";
  }
  log.info("[moralis] Validating key → GET %s", url);
  const r = await fetchWithinTimeLimit(
    url,
    {
      headers: { Accept: "application/json", "X-API-Key": key },
      redirect: "error",
    },
    {
      timeoutMs: priceServiceNumber("keyChecks.timeoutSec") * 1000,
      name: "Moralis",
    },
  );
  const text = await r.text();
  if (r.ok) {
    log.info("[moralis] Key valid (status %d)", r.status);
    return "valid";
  }
  // Its reply as one line, the key taken out (src/lib/http-error-reply.js).
  const reply = replyForLog(text, [key]);
  const isQuota = text.includes("usage") || r.status === 429;
  if (isQuota) {
    log.warn(
      "[moralis] Key valid but QUOTA exceeded (status %d): %s",
      r.status,
      reply,
    );
    return "quota";
  }
  if (_KEY_REFUSED.includes(r.status)) {
    log.warn("[moralis] Key INVALID (status %d): %s", r.status, reply);
    return "invalid";
  }
  log.warn(
    "[moralis] The check of the key answered status %d, its reply: %s",
    r.status,
    reply,
  );
  throw Object.assign(
    new Error(`Moralis answered the check of the key with ${r.status}`),
    { status: r.status },
  );
}

module.exports = {
  pingMoralis,
  moralisProbeUrl,
};
