/**
 * @file dashboard-data-kpi-lifetime.js
 * @description The Lifetime panel's Net P&L, from its parts, and its
 *   Total Lifetime Deposit line.
 *
 *   Kept apart from dashboard-data-kpi.js, which stays under the 500-line
 *   cap. The Net P&L is a pure function so a test can drive it directly
 *   rather than through the DOM.
 */

import { g } from "./dashboard-helpers.js";
import { _fmtUsd } from "./dashboard-fmt-usd.js";
import { loadInitialDeposit } from "./dashboard-data-deposit.js";

/**
 * Lifetime Net P&L: the Price Change against Total Lifetime Deposit, the
 * fees still unclaimed, the realized gains the operator typed and the
 * position's Wallet Residual, less its gas.
 *
 * Every fee the chain has collected, compounded or re-minted at a
 * rebalance, is already inside Current Value or the Wallet Residual, and
 * Total Lifetime Deposit counts only the money put into the position less
 * the money taken out of it, so the Price Change and the Wallet Residual
 * carry them. Adding Fees Compounded as well would count them twice. The
 * fees still unclaimed are in neither, so they are added.
 *
 * None while the Price Change or the Wallet Residual is not known: while
 * the position's LP Position Accounting Ledger is behind, or Total
 * Lifetime Deposit has an entry with no price yet and the operator typed
 * none. A sum without one of them would show a guess.
 *
 * @param {object} p
 * @param {number|null} p.priceChange  Current Value less Total Lifetime
 *   Deposit.
 * @param {number} p.currentFees  The fees still unclaimed in the position.
 * @param {number} p.realized  The realized gains the operator typed.
 * @param {number} p.gas  The gas spent over the position's life.
 * @param {number|null} p.residual  The position's Wallet Residual.
 * @returns {number|null}
 */
export function lifetimeNetPnl(p) {
  if (p.priceChange === null || p.residual === null) return null;
  return p.priceChange + p.currentFees + p.realized - p.gas + p.residual;
}

/**
 * Draw the Total Lifetime Deposit line and its price note: the bot's
 * total whenever there is one, else the figure the operator typed, else a
 * dash.
 *
 * @param {number|null} dep  The deposit the figures use
 *   (`_resolveLifetimeDeposit`, src/client/web/js/dashboard-data-kpi.js).
 * @param {number|null|undefined} totalLifetimeDep  The bot's total: the
 *   money put into the position less the money taken out, each at its own
 *   block, from its LP Position Accounting Ledger.
 * @param {boolean} [usedFallback]  Whether liquidity another wallet added
 *   to the NFT was valued at today's price, no service having its price
 *   at its block.
 */
export function setLifetimeDepositDisplay(dep, totalLifetimeDep, usedFallback) {
  const v = totalLifetimeDep > 0 ? totalLifetimeDep : dep;
  const dd = g("lifetimeDepositDisplay");
  if (dd) dd.textContent = v > 0 ? _fmtUsd(v) : "—";
  const dl = g("initialDepositLabel");
  if (dl) dl.textContent = "Edit Total Lifetime Deposit for This Pool";
  const popover = g("ltDepositPriceInfoText");
  if (popover && v > 0) {
    // User-entered shows only when scan total didn't override (display logic
    // prefers totalLifetimeDep when > 0). Saving the field as empty (0) reverts
    // to auto-detection on the next refresh.
    const userVal = loadInitialDeposit();
    if (userVal > 0 && !(totalLifetimeDep > 0))
      popover.textContent =
        "Manually entered value. To revert to auto-detection, edit and save the field as empty (0).";
    else if (totalLifetimeDep > 0)
      popover.textContent = usedFallback
        ? "Valued using Current Price (historical price unavailable). Click Re-scan Prices in Settings to try again to fetch historical prices."
        : "Valued using the historical price when each amount was put into the position or taken out of it.";
  }
}
