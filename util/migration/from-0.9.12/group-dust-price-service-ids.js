"use strict";

/**
 * @file util/migration/from-0.9.12/group-dust-price-service-ids.js
 * @description
 * A migration step: in the operator's copy of dust-threshold.json, move
 * each reference token's ids at the price services into a
 * `priceServices` group, as this release reads them.
 *
 * The dust threshold is counted in units of a reference asset, and
 * `priceSourceTokens` lists the tokens that asset's price is read from.
 * Each token names its own chain at each price service, since it need
 * not be on the chain LP Ranger runs. Release 0.9.12 kept two such ids
 * on the token itself (`dexScreenerChain`, `moralisChain`). This release
 * asks every price lookup's services in one order, so a token carries
 * the same group of ids a chain carries in chains.json, with one id for
 * each service (`PRICE_SERVICE_ID_KEYS`, src/lib/price-service-ids.js).
 *
 * `priceSourceTokens` is a list, and an operator's list replaces the
 * shipped one whole, so a copy in 0.9.12's layout would stop the startup
 * check. This step writes each such token in this release's layout. The
 * ids it named move into the group. A service it named no id for gets
 * "", which means the service is not asked for that token: the token is
 * priced by the services the operator's copy named, as before. The copy
 * is kept in `tmp/` first (util/migration/settings-copies.js).
 *
 * Runs on Node built-ins and one of LP Ranger's modules that requires
 * nothing, like the rest of the migration.
 */

const { PRICE_SERVICE_ID_KEYS } = require("../../../src/lib/price-service-ids");
const {
  isGroup,
  migrationOptions,
  updateSettingsCopy,
} = require("../settings-copies");

/** The ids release 0.9.12 kept on each reference token itself. */
const _OLD_ID_KEYS = Object.freeze(["dexScreenerChain", "moralisChain"]);

/** What a line of the report calls a token: its symbol, when it has one. */
function _nameOf(token) {
  return typeof token.symbol === "string" && token.symbol !== ""
    ? token.symbol
    : "a token";
}

/**
 * Move one token's ids into its `priceServices` group, in place.
 * @returns {string[]} The services the token names no id for.
 */
function _groupIds(token) {
  const ids = Object.fromEntries(PRICE_SERVICE_ID_KEYS.map((key) => [key, ""]));
  for (const key of _OLD_ID_KEYS) {
    if (typeof token[key] === "string") ids[key] = token[key];
    delete token[key];
  }
  token.priceServices = ids;
  return PRICE_SERVICE_ID_KEYS.filter((key) => ids[key] === "");
}

/** The copy's change: each token in 0.9.12's layout, written in this one. */
function _change(copy, v) {
  const tokens = Array.isArray(copy.priceSourceTokens)
    ? copy.priceSourceTokens
    : [];
  return tokens
    .filter((t) => isGroup(t) && !Object.hasOwn(t, "priceServices"))
    .map((t) => {
      const unnamed = _groupIds(t);
      const moved =
        `${v("moved", "would move")} ${_nameOf(t)}'s ids at the price ` +
        "services into priceServices";
      if (unnamed.length === 0) return moved;
      return (
        `${moved}; it names no ${unnamed.join(", no ")}, and a service ` +
        "with no id is not asked for it"
      );
    });
}

/**
 * Write the reference tokens of the install's copy of dust-threshold.json
 * in this release's layout.
 * @param {object} o
 * @param {string} o.root     The install's folder.
 * @param {boolean} o.dryRun  Report what would change, and change nothing.
 * @returns {string[]}  One line for each change, or none.
 */
function groupDustPriceServiceIds({ root, dryRun }) {
  return updateSettingsCopy(
    root,
    "dust-threshold.json",
    _change,
    migrationOptions(dryRun),
  );
}

module.exports = { groupDustPriceServiceIds };
