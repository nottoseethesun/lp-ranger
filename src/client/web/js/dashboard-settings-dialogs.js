/**
 * @file dashboard-settings-dialogs.js
 * @description Open/close wiring for the three dialogs claimed out of the
 *   Settings menu — Privacy Mode, Price Services, and Gas Fee Threshold —
 *   so that menu carries menu items only, no inline forms.
 *
 *   Deliberately thin. All of the controls' behaviour lives in their own
 *   modules (dashboard-events.js wires the Save buttons,
 *   dashboard-events-manage.js the privacy switches,
 *   dashboard-price-services.js and dashboard-gas-fee-settings.js the
 *   persistence). This module moves visibility, which is why it holds no
 *   state of its own; it also has the Price Services dialog filled from
 *   the server as it opens, and confirms the menu's Clear Local Storage &
 *   Cookies before that wipes what the site keeps in the browser
 *   (`confirmClearStorage`).
 *
 *   The Price Services dialog has a second way in: the first set-up's
 *   dialog opens it from a button on each of its tabs, in its own place,
 *   as it opens Telegram's (`openPriceServicesFromSetup`). Whether the
 *   dialog was opened that way is the dialog's own to know
 *   (dashboard-price-services.js), and closing asks it.
 *
 *   Opening any of them closes the Settings popover first: the popover is
 *   anchored to the gear and would otherwise hover over the dialog it just
 *   launched.
 */

import { g, clearLocalStorageAndCookies } from "./dashboard-helpers.js";
import { confirmViaDialog } from "./dashboard-confirm-dialog.js";
import {
  refreshPriceServicesDialog,
  beginPriceServicesSetup,
  endPriceServicesSetup,
} from "./dashboard-price-services.js";

/*- Dialog overlay ids, in the order they appear in the Settings menu. */
const _PRIVACY = "privacyModal";
const _PRICE_SERVICES = "priceServicesModal";
const _GAS_FEE = "gasFeeModal";

/*- The first set-up's dialog, which opens Price Services from a button. */
const _WALLET = "walletModal";

/**
 * Hide the Settings popover if it is showing.
 *
 * Removes the popover's visible class itself rather than calling
 * `toggleSettingsPopover` (dashboard-helpers.js): that one toggles, so it
 * would show a popover already hidden.
 * @returns {void}
 */
function _closeSettingsPopover() {
  const sp = g("settingsPopover");
  if (sp) sp.classList.remove("9mm-pos-mgr-visible");
}

/**
 * Show one settings dialog and dismiss the Settings popover behind it.
 * @param {string} id  Overlay element id.
 * @returns {void}
 */
function _open(id) {
  _closeSettingsPopover();
  const m = g(id);
  if (m) m.classList.remove("hidden");
}

/**
 * Hide one settings dialog.
 * @param {string} id  Overlay element id.
 * @returns {void}
 */
function _close(id) {
  const m = g(id);
  if (m) m.classList.add("hidden");
}

/** Open the Privacy Mode dialog. @returns {void} */
export function openPrivacyModal() {
  _open(_PRIVACY);
}

/** Close the Privacy Mode dialog. @returns {void} */
export function closePrivacyModal() {
  _close(_PRIVACY);
}

/** Open the Price Services dialog. @returns {void} */
export function openPriceServicesModal() {
  _open(_PRICE_SERVICES);
  /*- Filled on open rather than at page load: the order and the keys
   *  can change while the dashboard is up, from another tab or from the
   *  server's settings.  Caught, not floated: an unhandled rejection
   *  here would leave the dialog open with controls showing whatever
   *  they happened to show. */
  refreshPriceServicesDialog().catch((e) =>
    console.log("[lp-ranger] Price Services dialog refresh failed:", e.message),
  );
}

/**
 * Open the Price Services dialog from the first set-up's dialog, in its
 * place: the set-up's dialog is hidden while this one is open, as it is
 * for Telegram's, and comes back when this one closes.
 * @returns {void}
 */
export function openPriceServicesFromSetup() {
  _close(_WALLET);
  beginPriceServicesSetup();
  openPriceServicesModal();
}

/**
 * Close the Price Services dialog. Opened from the first set-up, it
 * keeps what was entered until the wallet is confirmed, and the
 * set-up's dialog is shown again.
 * @returns {void}
 */
export function closePriceServicesModal() {
  _close(_PRICE_SERVICES);
  if (endPriceServicesSetup()) {
    const wallet = g(_WALLET);
    if (wallet) wallet.classList.remove("hidden");
  }
}

/** Open the Gas Fee Threshold dialog. @returns {void} */
export function openGasFeeModal() {
  _open(_GAS_FEE);
}

/** Close the Gas Fee Threshold dialog. @returns {void} */
export function closeGasFeeModal() {
  _close(_GAS_FEE);
}

/**
 * Confirm, then wipe this browser's stored settings.
 *
 * The confirmation goes through the same tool-grey Action Dialog as
 * Re-scan Prices and Reload Current Position, not a native `confirm()`.
 * It lives here rather than inside `clearLocalStorageAndCookies` so
 * that dashboard-helpers.js — which nearly every dashboard file imports
 * — takes no dialog dependency.
 * @returns {Promise<void>}
 */
export async function confirmClearStorage() {
  const ok = await confirmViaDialog("tplClearStorageConfirmModal", {
    overlayId: "clearStorageConfirmModal",
  });
  if (ok) clearLocalStorageAndCookies();
}

/**
 * Wire each menu item to its dialog and each dialog's Close button.
 *
 * Lives here rather than in dashboard-events.js so this module owns its
 * three dialogs end to end — and because folding seven more `_click` calls
 * into that file pushed it past the 500-line ceiling. Extracted, not
 * compacted.
 *
 * The Save buttons are deliberately NOT wired here: dashboard-events.js
 * binds them, with every other button's handler.
 * @returns {void}
 */
export function bindSettingsDialogEvents() {
  const pairs = [
    ["privacySettingsBtn", openPrivacyModal],
    ["privacyCloseBtn", closePrivacyModal],
    ["priceServicesBtn", openPriceServicesModal],
    ["priceServicesCloseBtn", closePriceServicesModal],
    ["gasFeeSettingsBtn", openGasFeeModal],
    ["gasFeeCloseBtn", closeGasFeeModal],
    ["clearStorageBtn", confirmClearStorage],
  ];
  for (const [id, fn] of pairs) {
    const el = g(id);
    if (el) el.addEventListener("click", fn);
  }
  // The first set-up's dialog has the button on each of its three tabs.
  for (const btn of document.querySelectorAll(".setupPriceServicesBtn"))
    btn.addEventListener("click", openPriceServicesFromSetup);
}
