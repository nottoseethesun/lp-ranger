"use strict";

/**
 * @file src/lib/price-service-rankings.js
 * @description
 * The two rankings of the price services: which services each one ranks,
 * and what a ranking must be.
 *
 * LP Ranger asks outside price services for a coin's USD price, in an
 * order the operator chooses. Some services give only the price now, and
 * the others give the price now and at a past moment, so the order is
 * kept as two rankings, each a setting in the `global` section of
 * bot-config.json:
 *
 * - `currentOnlyPriceServiceOrder` ranks the services that give only the
 *   price now;
 * - `currentAndHistoricalPriceServiceOrder` ranks the services that give
 *   both.
 *
 * A lookup of the price now asks the first ranking's services in order,
 * then the second's. A lookup of a past price asks the second's alone
 * (src/bot/price-sources-current.js, src/bot/price-sources-historical.js).
 *
 * A ranking is a list that names every service of its group once: the
 * order is the operator's, the membership is not. `isRanking` says
 * whether a value is one, and `rankingSchema` states the same rule as
 * JSON Schema, for the check of the settings files at startup
 * (src/lib/settings-file-rules.js) and of a save (src/lib/config-bounds.js).
 * No order is written here: the shipped ones are in
 * bot-config-defaults.json, and src/lib/price-service-order.js gives the
 * one in force.
 *
 * This file loads nothing, so the module that reads the defaults file can
 * load it without a cycle. The server, the bot and the settings checks
 * use it.
 */

/**
 * Each price service a ranking can name, by the name it is ranked and its
 * api key is stored under, with its name in messages.
 * @type {Readonly<Object<string, string>>}
 */
const SERVICE_NAMES = Object.freeze({
  dextools: "DexTools",
  dexscreener: "DexScreener",
  coingecko: "CoinGecko",
  defillama: "DefiLlama",
  moralis: "Moralis",
});

/**
 * The services each ranking ranks, by the ranking's setting. The order
 * here is only the order they are listed in messages.
 * @type {Readonly<Object<string, ReadonlyArray<string>>>}
 */
const RANKINGS = Object.freeze({
  currentOnlyPriceServiceOrder: Object.freeze(["dextools", "dexscreener"]),
  currentAndHistoricalPriceServiceOrder: Object.freeze([
    "coingecko",
    "defillama",
    "moralis",
  ]),
});

/** The two rankings' settings, the first asked first for a price now. */
const RANKING_SETTINGS = Object.freeze(Object.keys(RANKINGS));

/**
 * Whether a value is a ranking: a list that names every service of the
 * setting's group once, and nothing else.
 *
 * @param {string} setting  One of `RANKING_SETTINGS`.
 * @param {*} value         What was read or sent.
 * @returns {boolean}
 */
function isRanking(setting, value) {
  const services = RANKINGS[setting];
  return (
    Array.isArray(value) &&
    value.length === services.length &&
    services.every((service) => value.includes(service))
  );
}

/**
 * What a ranking must be, as JSON Schema. Each `description` completes
 * the sentence a refusal is told in: "<setting> must be ...", for the
 * list as a whole, and "<setting>[1] must be ...", for one name in it.
 *
 * @param {string} setting  One of `RANKING_SETTINGS`.
 * @returns {object}
 */
function rankingSchema(setting) {
  const services = RANKINGS[setting].join(", ");
  return {
    type: "array",
    items: {
      enum: [...RANKINGS[setting]],
      description: `one of the services this ranking ranks: ${services}`,
    },
    minItems: RANKINGS[setting].length,
    maxItems: RANKINGS[setting].length,
    uniqueItems: true,
    description:
      "a list naming each of these once, in the order they are asked: " +
      services,
  };
}

module.exports = {
  SERVICE_NAMES,
  RANKINGS,
  RANKING_SETTINGS,
  isRanking,
  rankingSchema,
};
