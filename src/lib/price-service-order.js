"use strict";

/**
 * @file src/lib/price-service-order.js
 * @description
 * The order in force for asking the price services: each of the two
 * rankings as the operator saved it, else as the install ships it.
 *
 * A ranking is a list of price services in the order they are asked
 * (src/lib/price-service-rankings.js says which services each of the two
 * ranks). The operator's choice is saved in bot-config.json's `global`
 * section, under the ranking's setting. With none saved, or with a saved
 * value that is not a ranking, the default in bot-config-defaults.json
 * decides, the operator's copy of that file on top of the shipped one.
 *
 * The bot applies the answer as it starts and on every save of a ranking
 * (src/bot/price-order.js), and `GET /api/status` publishes it
 * (src/server/handle-api-status.js), so a client shows the order that is
 * applied.
 */

const { readBotConfigDefaults } = require("./bot-config-defaults");
const { RANKING_SETTINGS, isRanking } = require("./price-service-rankings");

/**
 * One ranking in force: the saved one, else the install's default.
 *
 * @param {object|undefined} globalCfg  bot-config.json's `global`.
 * @param {string} setting  One of `RANKING_SETTINGS`.
 * @returns {string[]} The services' names, the first asked first.
 */
function rankingIn(globalCfg, setting) {
  const saved = globalCfg?.[setting];
  return isRanking(setting, saved) ? saved : readBotConfigDefaults()[setting];
}

/**
 * Both rankings in force, by setting.
 *
 * @param {object|undefined} globalCfg  bot-config.json's `global`.
 * @returns {Object<string, string[]>}
 */
function rankingsIn(globalCfg) {
  return Object.fromEntries(
    RANKING_SETTINGS.map((setting) => [setting, rankingIn(globalCfg, setting)]),
  );
}

module.exports = { rankingIn, rankingsIn };
