"use strict";
/**
 * @file src/lib/details-show-closed.js
 * @module details-show-closed
 * @description
 * Whether the quick details of a position LP Ranger does not manage (the
 * first phase of its details, `computeQuickDetails`,
 * src/bot/position-details-quick.js) show it closed: both coin amounts and
 * its value zero. The page then shows the position's history and asks for
 * no second phase (src/client/web/js/dashboard-unmanaged.js), and the bot
 * ends its read of the position there (src/bot/position-views.js), so the
 * Sync badge of a stopped position reads Synced again. One rule for the
 * two, so they can never disagree on which positions get a second phase.
 * It reads a details answer; whether a position holds liquidity is the
 * bot's own test (`isThisPositionDrained`, src/bot/position-drained.js).
 *
 * Dependency-free, so the dashboard's bundle can load it as the bot does:
 * add no `require` to this file.
 */

/**
 * Whether a position's quick details show it closed.
 *
 * @param {{amounts?: {amount0: number, amount1: number}, value?: number}
 *   |null|undefined} details  The quick details, as phase one answers them.
 * @returns {boolean}
 */
function detailsShowClosed(details) {
  if (details === null || details === undefined) return false;
  const amounts = details.amounts;
  if (amounts === null || amounts === undefined) return false;
  return amounts.amount0 === 0 && amounts.amount1 === 0 && details.value === 0;
}

module.exports = { detailsShowClosed };
