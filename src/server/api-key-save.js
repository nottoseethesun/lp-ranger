/**
 * @file src/server/api-key-save.js
 * @description The server's save of a price service's api key, behind
 * `POST /api/api-keys`: the key the operator typed into the key dialog
 * is encrypted with the wallet's password, kept in api-keys.json
 * (src/lib/api-key-store.js), and held in memory for the price lookups
 * (src/lib/api-key-holder.js).
 *
 * Two services are asked about a key before it is saved, since where
 * each takes the key depends on what the key is, and a key the service
 * refuses is not saved:
 *
 * - A CoinGecko key comes in two types, each taken at an address of its
 *   own. The key is asked about as each type in turn
 *   (`coinGeckoKeyTypeOf`), and the type found is saved beside the key.
 * - A DexTools key belongs to one of DexTools's plans, each asked at an
 *   address of its own. Each plan's address is asked about the key in
 *   turn (`dexToolsPlanOf`, src/lib/dextools-key.js). The plan found is
 *   held in memory with the key and is not saved: the key file keeps no
 *   plan, and the plan is found again when the keys are next opened.
 *
 * A Moralis key is saved without being asked about. The dialog asks for
 * every key's state as soon as its save has answered
 * (src/server/api-key-status.js), which is where a key Moralis refuses
 * is told. No key is asked about a second time here: the save has
 * succeeded once the key is written and held, and a check that failed
 * after that must not be answered as a save that failed.
 */

"use strict";

const { log } = require("../lib/log");
const { saveEncryptedKey } = require("../lib/api-key-store");
const { setApiKey } = require("../lib/api-key-holder");
const { SERVICE_NAMES } = require("../lib/price-service-rankings");
const { KEYED_SERVICE_NAMES } = require("../lib/price-service-keys");
const {
  COINGECKO_KEY_TYPE_NAMES,
  askCoinGeckoAbout,
} = require("../lib/coingecko-key");
const { dexToolsPlanOf } = require("../lib/dextools-key");

/** An answer that refuses the save, with the words for the operator. */
const _refuse = (status, error) => ({ status, body: { ok: false, error } });

/**
 * The type CoinGecko takes a new key as: the key is asked about as each
 * type in turn, a Demo key first, at LP Ranger's own address for that
 * type (`askCoinGeckoAbout`, src/lib/coingecko-key.js). A type that
 * cannot be asked about is passed over for the next, so a paid plan's
 * key is still found while CoinGecko's public api does not answer. An
 * answer of too many requests (http 429) tells nothing of the type
 * either: it may be the key's or the address's.
 *
 * @param {string} key  The key.
 * @returns {Promise<string|null>}  "demo" or "paid", or null when
 *   CoinGecko refuses the key as each.
 * @throws {Error} When no type took the key and one could not be told:
 *   the first such failure.
 */
async function coinGeckoKeyTypeOf(key) {
  let untold = null;
  for (const keyType of COINGECKO_KEY_TYPE_NAMES) {
    let verdict;
    try {
      verdict = await askCoinGeckoAbout(key, keyType);
    } catch (err) {
      untold ??= err;
      continue;
    }
    if (verdict === "valid") return keyType;
    if (verdict === "quota")
      untold ??= new Error(
        "CoinGecko answered that it has had too many requests",
      );
  }
  if (untold !== null) throw untold;
  return null;
}

/**
 * The services asked about a key before it is saved, by the name the key
 * is stored under. For each: how the service is asked what the key is
 * (`find`, which answers null for a key the service refuses), the name
 * the answer to the save gives it under (`answerAs`), whether it is
 * saved beside the key (`savedWithKey`), and the words for a key the
 * service refuses.
 */
const _ASKED_FIRST = Object.freeze({
  coingecko: Object.freeze({
    find: coinGeckoKeyTypeOf,
    answerAs: "keyType",
    savedWithKey: true,
    refused:
      "CoinGecko refused the key, both as a Demo key and as a paid " +
      "plan's key, so it was not saved. Enter it exactly as CoinGecko " +
      "shows it.",
  }),
  dextools: Object.freeze({
    find: dexToolsPlanOf,
    answerAs: "plan",
    savedWithKey: false,
    refused:
      "DexTools refused the key at the address of each of its plans, so " +
      "it was not saved. Enter it exactly as DexTools shows it.",
  }),
});

/**
 * What a service says a key about to be saved is: a CoinGecko key's
 * type, or a DexTools key's plan.
 *
 * @param {string} service  The service.
 * @param {string} key  The key.
 * @returns {Promise<{found: string|null}|{refusal: object}>}  What the
 *   key is, null for a service that is not asked first, or the answer
 *   that refuses the save.
 */
async function _askedFirst(service, key) {
  const asked = _ASKED_FIRST[service];
  if (asked === undefined) return { found: null };
  const name = SERVICE_NAMES[service];
  let found;
  try {
    found = await asked.find(key);
  } catch (err) {
    log.warn(
      "[server] %s could not be asked about a key: %s",
      name,
      err.message,
    );
    return {
      refusal: _refuse(
        502,
        `${name} could not be asked about the key, so it was not saved: ` +
          `${err.message}. Try again in a minute.`,
      ),
    };
  }
  if (found === null) return { refusal: _refuse(400, asked.refused) };
  return { found };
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
 *   and body to answer with: `{ ok: true }`, with `keyType` for a
 *   CoinGecko key and `plan` for a DexTools key, or
 *   `{ ok: false, error }` with the reason.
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
  const asked = await _askedFirst(service, key);
  if (asked.refusal !== undefined) return asked.refusal;
  const { found } = asked;
  const savedBeside = _ASKED_FIRST[service]?.savedWithKey === true;
  try {
    await saveEncryptedKey(service, key, password, savedBeside ? found : null);
  } catch (err) {
    log.error("[server] API key save error:", err.message);
    return _refuse(500, err.message);
  }
  setApiKey(service, key, found);
  log.info("[server] API key saved for %s", SERVICE_NAMES[service]);
  const body = { ok: true };
  if (found !== null) body[_ASKED_FIRST[service].answerAs] = found;
  return { status: 200, body };
}

module.exports = { saveApiKey, coinGeckoKeyTypeOf };
