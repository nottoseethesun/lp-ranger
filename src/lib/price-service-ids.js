"use strict";

/**
 * @file src/lib/price-service-ids.js
 * @description
 * The names a chain's id at each price service is kept under.
 *
 * Each price service names chains its own way: DexTools by a short name
 * of its own (`ether`), DexScreener by slug (`pulsechain`),
 * GeckoTerminal by network id (`eth`), DefiLlama by another short name
 * of its own (`pulse`), Moralis by hex chain id (`0x171`).
 * CoinGecko has two names for a chain: GeckoTerminal's network id, for a
 * pool's prices, and an asset platform id (`ethereum`), for a listed
 * coin's own price. So wherever LP Ranger prices a token it holds one
 * group of ids for the token's chain, `priceServices`, with one id for
 * each service, or "" where the service does not cover the chain and is
 * then not asked. Two settings files carry such a group: chains.json, for
 * each chain LP Ranger runs on, and dust-threshold.json, for each
 * reference token of the dust unit, which need not be on that chain.
 *
 * `PRICE_SERVICE_ID_KEYS` is the one list of the group's names. The
 * group's schema is built from it for both files
 * (src/lib/settings-file-rules.js), the startup check of the active chain
 * walks it (src/lib/config.js), and the migration reads it to write an
 * operator's copy of dust-threshold.json in this layout
 * (util/migration/from-0.9.12/). Which fetcher takes which id is in the
 * lists of sources (src/bot/price-sources-current.js,
 * src/bot/price-sources-historical.js). Requires nothing, so the
 * migration can load it before any package is installed.
 */

/** The group's names, one for each price service that takes a chain id. */
const PRICE_SERVICE_ID_KEYS = Object.freeze([
  "dexToolsChain",
  "dexScreenerChain",
  "geckoTerminalNetwork",
  "coinGeckoPlatform",
  "defiLlamaChain",
  "moralisChain",
]);

module.exports = { PRICE_SERVICE_ID_KEYS };
