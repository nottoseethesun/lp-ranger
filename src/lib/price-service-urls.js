/**
 * @file src/lib/price-service-urls.js
 * @module priceServiceUrls
 * @description
 * Where the price services live: the base url of each api the app asks
 * for token prices, from price-services.json. Every request to one of
 * them is built on these, so a service that moves its api is changed in
 * that one file.
 *
 * A value that is not an https url without a trailing slash is refused,
 * naming it. A request built on a bad base fails only when a price is
 * needed, and the moment a price is needed most is during a rebalance,
 * so startup checks every one first (src/lib/settings-check.js).
 *
 * Three services' urls are constants here, read as this file loads:
 * DexScreener's, GeckoTerminal's and Moralis's. Every other service's is
 * read when a request asks for it (`priceServiceBaseUrl`), since only a
 * program's entry point reads settings as it loads.
 */

"use strict";

const { loadMergedDefaults } = require("./load-merged-defaults");
const { KINDS } = require("./value-kinds");

const _FILE = "price-services.json";

/**
 * One service's base url, checked.
 *
 * @param {object} cfg      The merged price-services.json.
 * @param {string} service  The service's key in it.
 * @param {string} [keyType]  For a service with an api for each type of
 *   key, the type whose api is asked for.
 * @returns {string} The base url.
 * @throws {Error} When it is not an https url without a trailing slash.
 */
function _baseUrl(cfg, service, keyType) {
  const at = keyType === undefined ? service : `${service}.${keyType}`;
  const entry = keyType === undefined ? cfg[service] : cfg[service]?.[keyType];
  const url = entry?.baseUrl;
  if (KINDS.baseUrl.ok(url)) return url;
  throw new Error(
    `[config] ${_FILE} → ${at}.baseUrl must be ` +
      `${KINDS.baseUrl.what}; it is ${JSON.stringify(url)}.`,
  );
}

/**
 * A service's base url, read from price-services.json when asked for.
 * The file is read once for the life of the process
 * (src/lib/load-merged-defaults.js), so asking costs a lookup.
 *
 * @param {string} service  The service's key in the file, such as
 *   `defiLlama`.
 * @param {string} [keyType]  For a service with an api for each type of
 *   key, such as `coinGecko`, the type whose api is asked for (`demo` or
 *   `paid`).
 * @returns {string} The base url.
 * @throws {Error} When it is not an https url without a trailing slash.
 */
function priceServiceBaseUrl(service, keyType) {
  return _baseUrl(loadMergedDefaults(_FILE), service, keyType);
}

const _CFG = loadMergedDefaults(_FILE);

// DexScreener's api: current prices, no key.
const DEXSCREENER_API = _baseUrl(_CFG, "dexScreener");

// GeckoTerminal's api: current and historical prices, no key.
const GECKO_TERMINAL_API = _baseUrl(_CFG, "geckoTerminal");

// Moralis's api: current and historical prices, with the operator's key.
const MORALIS_API = _baseUrl(_CFG, "moralis");

module.exports = {
  DEXSCREENER_API,
  GECKO_TERMINAL_API,
  MORALIS_API,
  priceServiceBaseUrl,
};
