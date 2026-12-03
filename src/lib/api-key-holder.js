/**
 * @file src/lib/api-key-holder.js
 * @description
 * In-memory holder for decrypted third-party API keys.
 * Keys are set after wallet unlock and read by modules like
 * src/bot/price-sources-current.js that need them at runtime.
 *
 * A service whose keys come in types holds the type beside the key:
 * CoinGecko's Demo keys and its paid plans' keys are taken at different
 * addresses, so a request needs both (src/bot/coingecko-request.js).
 */

"use strict";

/** @type {Record<string, string>} */
const _keys = {};

/** The type of each held key that has one, by service. */
const _keyTypes = {};

/*- Whether a stored key may actually be used.  Separate from whether it
 *  exists, because the two answer different questions: the key dialog
 *  and its status dot care that a key is configured, while the price
 *  sources care whether to call the service at all.  An operator whose
 *  quota has run out wants to stop the calls without throwing the key
 *  away and having to paste it back later.
 *
 *  Absent means enabled — a service nobody has toggled behaves exactly
 *  as it did before this existed. */
const _enabled = {};

/**
 * Store a decrypted API key in memory, with its type when the service's
 * keys come in types. A key set with no type drops any type held for the
 * service.
 * @param {string} service  Service name (e.g. "moralis").
 * @param {string} key      Plaintext API key.
 * @param {string|null} [keyType]  The key's type (e.g. "paid" for
 *   CoinGecko), or null for a service whose keys do not come in types.
 */
function setApiKey(service, key, keyType = null) {
  _keys[service] = key;
  if (typeof keyType === "string" && keyType !== "")
    _keyTypes[service] = keyType;
  else delete _keyTypes[service];
}

/**
 * Retrieve a decrypted API key.
 * @param {string} service  Service name.
 * @returns {string|null} Key or null if not available.
 */
function getApiKey(service) {
  return _keys[service] || null;
}

/**
 * The type held with a service's key.
 * @param {string} service  Service name.
 * @returns {string|null} The type, or null when no key is held or the
 *   key has none.
 */
function getApiKeyType(service) {
  if (getApiKey(service) === null) return null;
  return Object.hasOwn(_keyTypes, service) ? _keyTypes[service] : null;
}

/**
 * Turn use of a stored key on or off, without discarding the key.
 * @param {string} service  Service name (e.g. "moralis").
 * @param {boolean} on      False to stop using it.
 */
function setServiceEnabled(service, on) {
  _enabled[service] = on !== false;
}

/**
 * May this service be used?  True unless explicitly turned off, so a
 * service nobody has toggled behaves as it always did.
 * @param {string} service  Service name.
 * @returns {boolean}
 */
function isServiceEnabled(service) {
  return _enabled[service] !== false;
}

module.exports = {
  setApiKey,
  getApiKey,
  getApiKeyType,
  setServiceEnabled,
  isServiceEnabled,
};
