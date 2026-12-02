"use strict";

/**
 * @file src/lib/price-service-keys.js
 * @description
 * The api keys of the price services: which services take one, whether
 * each key is used, and the one way LP Ranger opens the saved keys.
 *
 * Two price services, DexTools and Moralis, answer only with the
 * operator's api key, and one, CoinGecko, answers more with a key than
 * without. Each key is kept
 * encrypted with the wallet's password in api-keys.json
 * (./api-key-store.js) and held in memory once opened
 * (./api-key-holder.js). Beside each key is a switch, saved in
 * bot-config.json's `global` section, which stops the key's use without
 * discarding the key: an operator whose calls for the month have run out
 * wants the requests to stop, not to paste the key in again later.
 *
 * `openPriceServiceKeys` is the one function that opens the saved keys.
 * Every program that prices calls it once it has the wallet's password:
 * the server at the wallet's unlock, and the headless bot when it unlocks
 * the wallet with a password. So each prices with the same keys. It opens
 * each saved key, holds it with its type and its switch applied, and
 * answers which it opened. `checkPriceServiceKeys` then has each service
 * check its key once, so an operator learns of a refused key from the
 * log before a price lookup fails on it. DexTools's check also finds the
 * key's plan, which decides where its requests go and is kept in memory
 * only (./dextools-key.js).
 */

const { log } = require("./log");
const { readBotConfigDefaults } = require("./bot-config-defaults");
const { SERVICE_NAMES } = require("./price-service-rankings");
const {
  hasEncryptedKey,
  loadEncryptedKey,
  savedKeyType,
} = require("./api-key-store");
const {
  setApiKey,
  setServiceEnabled,
  isServiceEnabled,
} = require("./api-key-holder");
const { pingMoralis } = require("./moralis-key");
const { pingCoinGecko } = require("./coingecko-key");
const { pingDexTools } = require("./dextools-key");

/**
 * Each price service that takes a key, by the name it is ranked and its
 * key is stored under: the setting its switch is saved under in
 * bot-config.json's `global` section, and how the service is asked about
 * the key held for it (`ping`).
 */
const KEYED_SERVICES = Object.freeze({
  coingecko: Object.freeze({
    enabledSetting: "coingeckoEnabled",
    ping: pingCoinGecko,
  }),
  dextools: Object.freeze({
    enabledSetting: "dextoolsEnabled",
    ping: pingDexTools,
  }),
  moralis: Object.freeze({
    enabledSetting: "moralisEnabled",
    ping: pingMoralis,
  }),
});

/** The keyed services' names, in the order their keys are opened. */
const KEYED_SERVICE_NAMES = Object.freeze(Object.keys(KEYED_SERVICES));

/**
 * Whether a service's stored key is used: the operator's saved choice,
 * else the install's default.
 *
 * The choice is saved in bot-config.json's `global` section by the key's
 * switch, and a `null` save clears it. With none saved, the default in
 * bot-config-defaults.json decides, the operator's copy of that file on
 * top. The answer is applied when the keys are opened and on every save
 * of the switch (src/bot/settings-save.js); `GET /api/status` publishes
 * it, so the switch shows what is applied.
 *
 * @param {object|undefined} globalCfg  bot-config.json's `global`.
 * @param {string} service  One of `KEYED_SERVICE_NAMES`.
 * @returns {boolean}
 */
function keyEnabledIn(globalCfg, service) {
  const setting = KEYED_SERVICES[service].enabledSetting;
  const saved = globalCfg?.[setting];
  return typeof saved === "boolean" ? saved : readBotConfigDefaults()[setting];
}

/**
 * Every key's switch as applied, by the setting it is saved under.
 *
 * @param {object|undefined} globalCfg  bot-config.json's `global`.
 * @returns {Object<string, boolean>}  Such as `{ moralisEnabled: true }`.
 */
function keySwitchesIn(globalCfg) {
  return Object.fromEntries(
    KEYED_SERVICE_NAMES.map((service) => [
      KEYED_SERVICES[service].enabledSetting,
      keyEnabledIn(globalCfg, service),
    ]),
  );
}

/**
 * Apply every key's switch to the keys held in memory.
 *
 * @param {object|undefined} globalCfg  bot-config.json's `global`.
 */
function applyKeySwitches(globalCfg) {
  for (const service of KEYED_SERVICE_NAMES)
    setServiceEnabled(service, keyEnabledIn(globalCfg, service));
}

/**
 * Open the saved keys of the price services with the wallet's password,
 * and hold each in memory with its type and its switch applied. A key
 * the password does not open is logged and left out; the rest are still
 * opened.
 *
 * @param {object} o
 * @param {string} o.password  The wallet's password, which every key is
 *   saved with.
 * @param {object|undefined} o.globalCfg  bot-config.json's `global`,
 *   for the switches.
 * @returns {Promise<string[]>}  The services whose keys were opened.
 */
async function openPriceServiceKeys({ password, globalCfg }) {
  const opened = [];
  for (const service of KEYED_SERVICE_NAMES) {
    if (!hasEncryptedKey(service)) continue;
    try {
      const key = await loadEncryptedKey(service, password);
      setApiKey(service, key, savedKeyType(service));
      opened.push(service);
      log.info("[api-keys] Decrypted the %s key", SERVICE_NAMES[service]);
    } catch (err) {
      log.warn(
        "[api-keys] Failed to decrypt the %s key: %s",
        SERVICE_NAMES[service],
        err.message,
      );
    }
  }
  /*-
   *  Honour each saved switch as soon as its key is in memory, so an
   *  operator who turned a key off does not get one round of calls on
   *  the next unlock before the setting is noticed.
   */
  applyKeySwitches(globalCfg);
  return opened;
}

/**
 * Ask a service about the key held for it.
 *
 * @param {string} service  One of `KEYED_SERVICE_NAMES`.
 * @returns {Promise<string|null>}  "valid", "invalid", "quota" when the
 *   key is taken but out of calls, "unsupported" where the active chain
 *   leaves the key unused, or null with no key held.
 * @throws {Error} When the service cannot be asked.
 */
function pingPriceServiceKey(service) {
  return KEYED_SERVICES[service].ping();
}

/**
 * Have each service check the key held for it, once, and log a warning
 * for a key its service refuses, so the operator learns of a bad key
 * before a price lookup fails on it. A key that is switched off is not
 * checked: "off" means no request with that key at all.
 *
 * @param {string[]} services  The services to check, as
 *   `openPriceServiceKeys` answered them.
 * @returns {Promise<void>}  Settles once every check has answered or
 *   failed; a caller that must not wait on a price service does not
 *   await it.
 */
async function checkPriceServiceKeys(services) {
  for (const service of services) {
    const name = SERVICE_NAMES[service];
    if (!isServiceEnabled(service)) {
      log.info("[api-keys] Not checking the %s key: its use is off", name);
      continue;
    }
    try {
      const status = await pingPriceServiceKey(service);
      if (status === "invalid")
        log.warn(
          "[api-keys] %s refused its API key — enter it again in Settings",
          name,
        );
    } catch (err) {
      log.warn("[api-keys] The %s key check failed: %s", name, err.message);
    }
  }
}

module.exports = {
  KEYED_SERVICE_NAMES,
  keyEnabledIn,
  keySwitchesIn,
  applyKeySwitches,
  openPriceServiceKeys,
  pingPriceServiceKey,
  checkPriceServiceKeys,
};
