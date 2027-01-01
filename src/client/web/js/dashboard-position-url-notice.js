/**
 * @file dashboard-position-url-notice.js
 * @description What the page does when it is opened at a position's url in
 *   a browser that has no saved list of LP positions. The dashboard finds
 *   a url's position in that list, which a browser gets from its first
 *   scan of the wallet: a new browser or private window has none, nor has
 *   one just after Clear Local Storage & Cookies, or once a page in it has
 *   asked for another wallet, which empties the list
 *   (`clearAllPositionState`, dashboard-wallet.js). So the page stops there.
 *   One dialog says that LP Ranger first needs to initialize itself, to
 *   wait until the sync badge reads Synced, and then to open the url
 *   again. OK, Close and Escape all load the dashboard at its start
 *   address, where the page starts as on any other visit, and scans the
 *   wallet.
 *
 *   Startup asks this before it starts anything (dashboard-init.js), so
 *   nothing runs beneath the dialog, and the dialog stays until the
 *   browser has left the page.
 *
 *   With no wallet on the server there is nothing to wait for. The page
 *   then starts as always: the url goes (`_handlePositionRoute`,
 *   dashboard-router.js), and Wallet Setup opens.
 */

import { g } from "./dashboard-helpers.js";
import { log } from "./dashboard-log.js";
import { posStore } from "./dashboard-positions-store.js";
import { urlNamesPosition } from "./dashboard-router.js";
import { loadStartAddress } from "./dashboard-wallet-change.js";

/**
 * Whether the server says it holds no wallet. A question that goes
 * unanswered, or is answered with an error, does not say so.
 * @returns {Promise<boolean>}
 */
async function _serverHoldsNoWallet() {
  try {
    const status = await (await fetch("/api/wallet/status")).json();
    return status.loaded === false;
  } catch (err) {
    log.warn(
      "[lp-ranger] [position-url] the wallet's status went unanswered: %s",
      err.message,
    );
    return false;
  }
}

/** Show the dialog, naming the address that leaving it loads. */
function _showNotice() {
  g("positionUrlHost").textContent = window.location.host;
  g("positionUrlOk").onclick = loadStartAddress;
  g("positionUrlClose").onclick = loadStartAddress;
  g("positionUrlModal").classList.remove("hidden");
}

/**
 * Stop the page's start, with the dialog up, when its url names a position
 * and this browser has no positions saved. Asked once the saved list has
 * been read.
 * @returns {Promise<boolean>}  True when the dialog is up: the page starts
 *   nothing more.
 */
export async function stopAtPositionUrlIfNothingSaved() {
  if (posStore.count() > 0 || !urlNamesPosition()) return false;
  if (await _serverHoldsNoWallet()) return false;
  log.info(
    "[lp-ranger] [position-url] no positions are saved in this browser, so %s has to wait for the wallet's first scan",
    window.location.pathname,
  );
  _showNotice();
  return true;
}
