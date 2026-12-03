/**
 * @file src/server/api-key-status.js
 * @description The server's answer to `GET /api/api-keys/status`: the
 * state of each price service's api key, which the key dialog shows each
 * time it opens and the Settings menu's dot is coloured by.
 *
 * A key's state is one word. "none": no key is saved. "locked": one is
 * saved, and the wallet's password has not opened it yet. "disabled": it
 * is open and its switch is off. Otherwise the service itself is asked
 * about the key (src/lib/price-service-keys.js): "valid", "invalid",
 * "quota" when the key is taken but out of calls, or "unsupported" where
 * the active chain leaves the key unused. "unanswered": the service
 * could not be asked, or answered with a failure of its own. That says
 * nothing of the key, so it is not told as a key the service refuses.
 */

"use strict";

const { log } = require("../lib/log");
const { getApiKey, isServiceEnabled } = require("../lib/api-key-holder");
const { hasEncryptedKey } = require("../lib/api-key-store");
const {
  KEYED_SERVICE_NAMES,
  pingPriceServiceKey,
} = require("../lib/price-service-keys");

/**
 * One key's state.
 * @param {string} service  One of `KEYED_SERVICE_NAMES`.
 * @returns {Promise<string>}
 */
async function _stateOf(service) {
  if (getApiKey(service) === null)
    return hasEncryptedKey(service) ? "locked" : "none";
  /*- A key exists but is switched off.  Report that without asking the
   *  service: the dashboard calls this endpoint every time the key
   *  dialog opens, so asking here would mean the dialog for turning a
   *  key OFF spends one of its requests each time it is opened. */
  if (!isServiceEnabled(service)) return "disabled";
  try {
    return await pingPriceServiceKey(service);
  } catch (err) {
    log.warn(
      "[server] The %s key check could not be made: %s",
      service,
      err.message,
    );
    return "unanswered";
  }
}

/**
 * Route handler: GET /api/api-keys/status — the state of every price
 * service's key, by the name the key is stored under.
 * @param {http.IncomingMessage} _req
 * @param {http.ServerResponse} res
 * @param {Function} jsonResponse
 */
async function handleApiKeyStatus(_req, res, jsonResponse) {
  const states = await Promise.all(KEYED_SERVICE_NAMES.map(_stateOf));
  const answer = Object.fromEntries(
    KEYED_SERVICE_NAMES.map((service, i) => [service, states[i]]),
  );
  log.info(
    "[server] Api key status: %s",
    KEYED_SERVICE_NAMES.map((s) => `${s} ${answer[s]}`).join(", "),
  );
  jsonResponse(res, 200, answer);
}

module.exports = { handleApiKeyStatus };
