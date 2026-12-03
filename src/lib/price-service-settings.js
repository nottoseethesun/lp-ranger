"use strict";

/**
 * @file src/lib/price-service-settings.js
 * @description
 * The numbers price-services.json holds for the price services, each
 * read when a request needs it and held to its range.
 *
 * Beside each service's address, price-services.json holds the figures
 * LP Ranger asks a service by: the pace it keeps to with each, how long
 * it backs off from one that refuses, how far from a past moment a price
 * may be to count for it, and how long a request or a check of a key is
 * given to answer. Each has a range in setting-bounds.json, at the same
 * path.
 *
 * `priceServiceNumber` reads one when it is asked for, never as a module
 * loads, and refuses a value outside its range, naming it;
 * `priceServiceNumbers` reads a list of them the same way. Startup makes
 * the same check of the whole file (src/lib/settings-check.js), so in
 * the server and the bot a refusal here is never met; a tool under
 * util/ that prices through the library meets it instead of pricing by
 * a figure nobody chose. The file is read once for the life of the
 * process (src/lib/load-merged-defaults.js), so asking costs a lookup.
 */

const { loadMergedDefaults } = require("./load-merged-defaults");
const { boundAt } = require("./setting-bounds");
const { withinBound, boundText } = require("./range-check");

const _FILE = "price-services.json";

/**
 * A number in price-services.json, held to its range.
 *
 * @param {string} at  Its path in the file, its parts joined by dots,
 *   such as `defiLlama.atTheMinuteSec`.
 * @returns {number}
 * @throws {Error} When setting-bounds.json gives the path no range, or
 *   the value is outside it, naming the setting.
 */
function priceServiceNumber(at) {
  const value = _valueAt(at);
  if (withinBound(value, _boundAt(at))) return value;
  throw _outOfRange(at, value);
}

/**
 * A list of numbers in price-services.json, each held to the list's
 * range.
 *
 * @param {string} at  The list's path in the file, its parts joined by
 *   dots, such as `backoff.retryDelaysMs`.
 * @returns {number[]}  The list, of at least one number.
 * @throws {Error} When setting-bounds.json gives the path no range, or
 *   the value is not a list of at least one number in it, naming the
 *   setting.
 */
function priceServiceNumbers(at) {
  const value = _valueAt(at);
  const bound = _boundAt(at);
  const isList = Array.isArray(value) && value.length > 0;
  if (isList && value.every((n) => withinBound(n, bound))) return value;
  throw _outOfRange(at, value, "a list of at least one, each ");
}

/** What price-services.json holds at a dotted path. */
function _valueAt(at) {
  return at
    .split(".")
    .reduce((node, key) => node?.[key], loadMergedDefaults(_FILE));
}

/**
 * The range setting-bounds.json keeps at a path.
 * @throws {Error} When it keeps none there.
 */
function _boundAt(at) {
  const bound = boundAt(at);
  if (bound === null)
    throw new Error(`[config] setting-bounds.json gives ${at} no range.`);
  return bound;
}

/** The refusal of a value outside its range, naming the setting. */
function _outOfRange(at, value, each = "") {
  return new Error(
    `[config] ${_FILE} → ${at} must be ${each}${boundText(boundAt(at))}; ` +
      `it is ${JSON.stringify(value)}.`,
  );
}

module.exports = { priceServiceNumber, priceServiceNumbers };
