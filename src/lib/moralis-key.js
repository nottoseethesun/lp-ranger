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

const { log } = require("./log");
const config = require("./config");
const { getApiKey } = require("./api-key-holder");
const { MORALIS_API } = require("./price-service-urls");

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

/**
 * Ping Moralis with the in-memory key; return "valid" | "invalid" | "quota",
 * or null with no key. On a chain Moralis is not asked about — no Moralis
 * id, or no wrapped native token to price — it answers "unsupported"
 * without a request: the key is there, and it is the chain that leaves it
 * unused, which the dashboard must not report as a missing key.
 * Logs the request URL, status, and response body for diagnostics.
 * @returns {Promise<string|null>}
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
  const r = await fetch(url, {
    headers: { Accept: "application/json", "X-API-Key": key },
  });
  const text = await r.text();
  if (r.ok) {
    log.info("[moralis] Key valid (status %d)", r.status);
    return "valid";
  }
  const isQuota = text.includes("usage") || r.status === 429;
  if (isQuota) {
    log.warn(
      "[moralis] Key valid but QUOTA exceeded (status %d): %s",
      r.status,
      text,
    );
    return "quota";
  }
  log.warn("[moralis] Key INVALID (status %d): %s", r.status, text);
  return "invalid";
}

module.exports = {
  pingMoralis,
  moralisProbeUrl,
};
