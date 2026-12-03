/**
 * @file src/server/key-switches.js
 * @description Every price service key's switch as the bot applies it,
 * for the server's answer to `GET /api/status`.
 *
 * Each of the three keys a price service takes has a switch that stops
 * the key's use without discarding it, saved in bot-config.json's
 * `global` section (src/lib/price-service-keys.js). The dashboard's
 * Price Services dialog shows each switch as the status answer gives it,
 * so the answer carries what is applied: the operator's saved choice, or
 * the install's default where none is saved.
 *
 * The server's own: only its status answer needs the switches as one
 * object keyed by setting (src/server/handle-api-status.js, which
 * src/server.js hands this function).
 */

"use strict";

const {
  KEYED_SERVICE_NAMES,
  KEY_SWITCH_SETTINGS,
  keyEnabledIn,
} = require("../lib/price-service-keys");

/**
 * Every key's switch as applied, by the setting it is saved under.
 *
 * @param {object|undefined} globalCfg  bot-config.json's `global`.
 * @returns {Object<string, boolean>}  Such as `{ moralisEnabled: true }`.
 */
function keySwitchesIn(globalCfg) {
  return Object.fromEntries(
    KEYED_SERVICE_NAMES.map((service) => [
      KEY_SWITCH_SETTINGS[service],
      keyEnabledIn(globalCfg, service),
    ]),
  );
}

module.exports = { keySwitchesIn };
