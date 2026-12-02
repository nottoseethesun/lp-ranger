/**
 * @file src/server/api-key-save.js
 * @description The server's save of a price service's api key, behind
 * `POST /api/api-keys`: the key the operator typed into the key dialog
 * is encrypted with the wallet's password, kept in api-keys.json
 * (src/lib/api-key-store.js), and held in memory for the price lookups
 * (src/lib/api-key-holder.js).
 *
 * A CoinGecko key is saved only once CoinGecko takes it. Its keys come
 * in two types, each taken at an address of its own, so the key cannot
 * be used, or its file entry written, without knowing which it is: the
 * key is asked about as each type in turn (`coinGeckoKeyTypeOf`,
 * src/lib/coingecko-key.js), and one CoinGecko refuses as each is not
 * saved. A Moralis key is saved first and then asked about, with the
 * answer logged.
 */

"use strict";

const { log } = require("../lib/log");
const { saveEncryptedKey } = require("../lib/api-key-store");
const { setApiKey } = require("../lib/api-key-holder");
const { SERVICE_NAMES } = require("../lib/price-service-rankings");
const {
  KEYED_SERVICE_NAMES,
  pingPriceServiceKey,
} = require("../lib/price-service-keys");
const { coinGeckoKeyTypeOf } = require("../lib/coingecko-key");

/** An answer that refuses the save, with the words for the operator. */
const _refuse = (status, error) => ({ status, body: { ok: false, error } });

/**
 * The type of a key about to be saved, for a service whose keys come in
 * types.
 *
 * @param {string} service  The service.
 * @param {string} key  The key.
 * @returns {Promise<{keyType: string|null}|{refusal: object}>}  The
 *   type, null for a service whose keys have none, or the answer that
 *   refuses the save.
 */
async function _keyTypeOf(service, key) {
  if (service !== "coingecko") return { keyType: null };
  let keyType;
  try {
    keyType = await coinGeckoKeyTypeOf(key);
  } catch (err) {
    log.warn(
      "[server] CoinGecko could not be asked about a key: %s",
      err.message,
    );
    return {
      refusal: _refuse(
        502,
        "CoinGecko could not be asked about the key, so it was not saved: " +
          `${err.message}. Try again in a minute.`,
      ),
    };
  }
  if (keyType === null)
    return {
      refusal: _refuse(
        400,
        "CoinGecko refused the key, both as a Demo key and as a paid " +
          "plan's key, so it was not saved. Enter it exactly as CoinGecko " +
          "shows it.",
      ),
    };
  return { keyType };
}

/**
 * Save a price service's api key.
 *
 * @param {object} o
 * @param {string} o.service  The service the key is for, by the name its
 *   key is stored under.
 * @param {string} o.key  The key.
 * @param {string} o.password  The wallet's password, which every key is
 *   saved with.
 * @returns {Promise<{status: number, body: object}>}  The http status
 *   and body to answer with: `{ ok: true }`, with `keyType` for a key
 *   that has one, or `{ ok: false, error }` with the reason.
 */
async function saveApiKey({ service, key, password }) {
  if (!service || !key || !password)
    return _refuse(400, "service, key, and password are required");
  if (!KEYED_SERVICE_NAMES.includes(service))
    return _refuse(
      400,
      `${JSON.stringify(service)} is not a service LP Ranger keeps an ` +
        `api key for; those are ${KEYED_SERVICE_NAMES.join(", ")}`,
    );
  const typed = await _keyTypeOf(service, key);
  if (typed.refusal !== undefined) return typed.refusal;
  try {
    await saveEncryptedKey(service, key, password, typed.keyType);
    setApiKey(service, key, typed.keyType);
    log.info(
      "[server] API key saved for %s — validating…",
      SERVICE_NAMES[service],
    );
    const status = await pingPriceServiceKey(service);
    log.info(
      "[server] %s key post-save status: %s",
      SERVICE_NAMES[service],
      status,
    );
    const body = { ok: true };
    if (typed.keyType !== null) body.keyType = typed.keyType;
    return { status: 200, body };
  } catch (err) {
    log.error("[server] API key save error:", err.message);
    return _refuse(500, err.message);
  }
}

module.exports = { saveApiKey };
