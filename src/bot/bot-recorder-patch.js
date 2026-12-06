/**
 * @file bot-recorder-patch.js
 * @description Builder for the bot-state update patch emitted by a
 *   successful rebalance.  Extracted from bot-recorder.js for
 *   line-count compliance.  Produces the object that gets passed to
 *   `updateBotState` so the dashboard sees the new pnlSnapshot reset,
 *   HODL baseline and rangeRounded warning, and the Residual Above
 *   Threshold warning is left due (`_residualWarningDue`).
 */

"use strict";

const { residualWarningDue } = require("./residual-warning");

/**
 * Build the bot-state update patch for a successful rebalance.
 *
 * @param {object} deps     Bot-cycle dependencies (uses `_botState`).
 * @param {object} result   Rebalance result from `executeRebalance`.
 * @param {string} mintNow  ISO timestamp of the mint, used for
 *                          `positionMintDate`/`positionMintTimestamp`
 *                          and as the `at` stamp on the Residual Above
 *                          Threshold warning.
 * @returns {object} Patch object.
 */
function buildUpdatePatch(deps, result, mintNow) {
  /*-
   *  Intentionally no `swapSources` on the position-state patch: the
   *  Mission Control routing badge always reverts to the active chain's
   *  first route (`swapRouteLabel`) after a rebalance completes. Per-rebalance
   *  route info still lives on each row in the Rebalance Events table
   *  (the rebalance log, written by src/bot/rebalance-log.js, and the
   *  pool-scanner cache), which is the correct place for historical
   *  detail.
   */
  const patch = {
    oorSince: null,
    positionMintDate: mintNow.slice(0, 10),
    positionMintTimestamp: mintNow,
    pnlSnapshot: null,
    hodlBaseline: deps._botState?.hodlBaseline || null,
  };
  if (
    result.requestedRangePct &&
    result.effectiveRangePct &&
    Math.abs(result.effectiveRangePct - result.requestedRangePct) > 0.01
  )
    patch.rangeRounded = {
      requested: result.requestedRangePct,
      effective: result.effectiveRangePct,
    };
  /*-
   *  The "Residual Above Threshold" warning is left due, and published
   *  when the scan pass that follows has built the position's LP Position
   *  Accounting Ledger to this mint (src/bot/residual-warning.js). Set on
   *  every rebalance, so a warning still due from an earlier one never
   *  outlives the next.
   */
  patch._residualWarningDue = residualWarningDue(result, mintNow);
  return patch;
}

module.exports = { buildUpdatePatch };
