"use strict";

/**
 * @file src/lib/price-service-settings.js
 * @description
 * The numbers price-services.json holds for the price services, each
 * read when a request needs it and held to its range.
 *
 * Beside each service's address, price-services.json holds the figures
 * LP Ranger asks a service by: the pace it keeps to with a CoinGecko
 * key, and how far from a past moment a price may be to count for it.
 * Each has a range in setting-bounds.json, at the same path.
 *
 * `priceServiceNumber` reads one when it is asked for, never as a module
 * loads, and refuses a value outside its range, naming it. Startup makes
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
  const bound = boundAt(at);
  if (bound === null)
    throw new Error(`[config] setting-bounds.json gives ${at} no range.`);
  const value = at
    .split(".")
    .reduce((node, key) => node?.[key], loadMergedDefaults(_FILE));
  if (withinBound(value, bound)) return value;
  throw new Error(
    `[config] ${_FILE} → ${at} must be ${boundText(bound)}; ` +
      `it is ${JSON.stringify(value)}.`,
  );
}

module.exports = { priceServiceNumber };
