"use strict";

/**
 * @file src/bot/price-order.js
 * @description
 * The order the running bot asks the price services in, for a price now
 * and for a past price.
 *
 * The operator ranks the price services in two lists
 * (src/lib/price-service-rankings.js): the services that give only a
 * coin's price now, and the services that give its price now and at a
 * past moment. From the two this module gives the two orders a lookup
 * walks:
 *
 * - for a price now, the first ranking's services, then the second's;
 * - for a past price, the second ranking's services alone, since the
 *   first's cannot answer.
 *
 * Every price lookup of the bot takes its order here, through the two
 * lists of sources built on it (./price-sources-current.js,
 * ./price-sources-historical.js), so no lookup has an order of its own.
 *
 * The rankings are read from the settings when the bot's parts are built
 * (`readPriceSettings`, ./price-fetcher-gate.js) and again whenever one
 * is saved (./settings-save.js), so a saved ranking takes effect at the
 * next lookup. Until the first read the install's defaults are in force
 * (src/lib/price-service-order.js).
 */

const { rankingsIn } = require("../lib/price-service-order");

/** The two rankings in force, by setting; null until the first read. */
let _rankings = null;

/**
 * Take the rankings in force from the settings: each as saved, else the
 * install's default.
 *
 * @param {object|undefined} globalCfg  bot-config.json's `global`.
 */
function setPriceServiceRankings(globalCfg) {
  _rankings = rankingsIn(globalCfg);
}

/** The rankings in force: those read, or the defaults until a read. */
function _inForce() {
  return _rankings === null ? rankingsIn(undefined) : _rankings;
}

/**
 * The services to ask for a price now, the first asked first: the
 * current-only services in their order, then the current and historical
 * services in theirs.
 *
 * @returns {string[]} The services' names (src/lib/price-service-rankings.js).
 */
function currentPriceOrder() {
  const rankings = _inForce();
  return [
    ...rankings.currentOnlyPriceServiceOrder,
    ...rankings.currentAndHistoricalPriceServiceOrder,
  ];
}

/**
 * The services to ask for a past price, the first asked first: the
 * current and historical services in their order.
 *
 * @returns {string[]} The services' names.
 */
function pastPriceOrder() {
  return [..._inForce().currentAndHistoricalPriceServiceOrder];
}

/** Tests only: forget the rankings read, so the defaults are in force. */
function _resetPriceOrderForTests() {
  _rankings = null;
}

module.exports = {
  setPriceServiceRankings,
  currentPriceOrder,
  pastPriceOrder,
  _resetPriceOrderForTests,
};
