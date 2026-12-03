/**
 * @file dashboard-wallet.js
 * @description Core wallet state, generate flow, unlock,
 * tab switching, and utility functions for the LP Ranger
 * dashboard.
 *
 * The import flows (seed, private key), the key-reveal modal and the
 * wallet clear live in dashboard-wallet-import.js, and are imported from
 * there.
 *
 * Depends on the modules it imports below, a list kept nowhere else.
 *
 * NOTE: Positions (updatePosStripUI, scanPositions, posStore) are not
 * imported: dashboard-init.js hands them in through `injectWalletDeps`
 * once every module has loaded, which keeps wallet and positions from
 * importing each other in a circle.
 */

import { g, act, ACT_ICONS, fetchWithCsrf } from "./dashboard-helpers.js";
import { rpcUrlReady } from "./dashboard-rpc-endpoints.js";
import {
  flushPendingPriceServices,
  validateKeysAfterUnlock,
} from "./dashboard-price-services.js";
import { flushPendingTelegramConfig } from "./dashboard-telegram.js";
import { ethers } from "./ethers-adapter.js";
import * as unlockLog from "./dashboard-unlock-log.js";
import { paintManageUI } from "./dashboard-manage-ui.js";
import { paintUnlockButton } from "./dashboard-unlock-button.js";
import { withUiSettings } from "./dashboard-ui-settings.js";
import { pageReloadedByBrowser } from "./dashboard-idle.js";
import {
  noteWalletImportStarted,
  noteWalletImportEnded,
} from "./dashboard-wallet-change.js";

// ── Late-bound deps ───────────────────────────────────────

// Populated by dashboard-init.js after all modules load.
let _updatePosStripUI = null;
let _scanPositions = null;
let _posStore = null;
let _updateRouteForWallet = null,
  _syncRouteToState = null;
let _resolvePendingRoute = null;
let _clearPositionDisplay = null;
let _resetPollingState = null;
let _clearHistory = null;
let _getPendingRouteWallet = null;
let _dropPendingRoute = null;
let _flushPendingUnmanagedFetch = null;
let _walletGoneAtUnlock = null;
let _startRefusalShown = null;

/**
 * Inject position-module references. Called once from
 * dashboard-init.js. `walletGoneAtUnlock` is what an unlock does when
 * the server answers that it holds no wallet
 * (src/client/web/js/dashboard-wallet-import.js); `startRefusalShown`
 * says whether the tab has shown the server's refusal to start
 * (src/client/web/js/dashboard-start-refusal.js).
 */
export function injectWalletDeps(deps) {
  _updatePosStripUI = deps.updatePosStripUI;
  _scanPositions = deps.scanPositions;
  _posStore = deps.posStore;
  if (deps.updateRouteForWallet)
    _updateRouteForWallet = deps.updateRouteForWallet;
  if (deps.syncRouteToState) _syncRouteToState = deps.syncRouteToState;
  if (deps.resolvePendingRoute) _resolvePendingRoute = deps.resolvePendingRoute;
  if (deps.clearPositionDisplay)
    _clearPositionDisplay = deps.clearPositionDisplay;
  if (deps.resetPollingState) _resetPollingState = deps.resetPollingState;
  if (deps.clearHistory) _clearHistory = deps.clearHistory;
  if (deps.getPendingRouteWallet)
    _getPendingRouteWallet = deps.getPendingRouteWallet;
  if (deps.dropPendingRoute) _dropPendingRoute = deps.dropPendingRoute;
  if (deps.flushPendingUnmanagedFetch)
    _flushPendingUnmanagedFetch = deps.flushPendingUnmanagedFetch;
  if (deps.walletGoneAtUnlock) _walletGoneAtUnlock = deps.walletGoneAtUnlock;
  if (deps.startRefusalShown) _startRefusalShown = deps.startRefusalShown;
}

// ── Wallet state ──────────────────────────────────────────

/**
 * Active wallet data. Mutated by import flows. No key or seed phrase:
 * only the server signs, so the tab keeps neither once the server holds
 * them (`_forgetSecrets`).
 */
export const wallet = {
  address: null,
  source: null,
};

/**
 * Set of lowercase wallet addresses seen in this browser
 * session. Populated from posStore entries on load and from
 * each successful import. Also populated by on-chain
 * activity detection.
 */
export const knownWallets = new Set();

/**
 * Register an address as known. Accepts any casing.
 * @param {string} address  Checksummed or lowercased.
 */
export function markWalletKnown(address) {
  if (address) knownWallets.add(address.toLowerCase());
}

/**
 * Return true if the address has been seen (session or
 * on-chain).
 * @param {string} address
 * @returns {boolean}
 */
export function isKnownWallet(address) {
  return address ? knownWallets.has(address.toLowerCase()) : false;
}

// ── Internal position-state helpers ───────────────────────

/** Reset display, polling, and history state. */
function _resetDisplayState() {
  if (_clearPositionDisplay) _clearPositionDisplay();
  if (_resetPollingState) _resetPollingState();
  if (_clearHistory) _clearHistory();
}

/**
 * Remove positions from other wallets and reset display if
 * any were purged.
 */
function _purgeOtherWalletPositions(address) {
  if (!_posStore || !address) return false;
  const addr = address.toLowerCase();
  let purged = false;
  for (let i = _posStore.count() - 1; i >= 0; i--) {
    if (_posStore.entries[i].walletAddress.toLowerCase() !== addr) {
      _posStore.remove(i);
      purged = true;
    }
  }
  if (purged) _resetDisplayState();
  return purged;
}

/**
 * Clear all positions and reset all wallet-specific
 * display state. Exposed for the import module.
 */
export function clearAllPositionState() {
  if (_posStore) {
    while (_posStore.count() > 0) _posStore.remove(0);
  }
  _resetDisplayState();
}

/**
 * Return the late-bound _updateRouteForWallet callback.
 * Used by the import module for wallet clear.
 * @returns {Function|null}
 */
export function getUpdateRouteForWallet() {
  return _updateRouteForWallet;
}

// ── RPC URL ───────────────────────────────────────────────

/**
 * Get the server's configured primary rpc endpoint, waiting for the
 * endpoint list if it is still loading (`rpcUrlReady`,
 * dashboard-rpc-endpoints.js).
 *
 * Async on purpose.  There is no hardcoded URL here any more — the
 * shipped list in chains.json is the only place that value exists — so
 * the answer has to come from the server, and early in page load it has
 * not arrived yet.  A synchronous version returned "" during that window,
 * and the one caller built an ethers provider from it, whose every call
 * then threw.
 *
 * Returns "" only if the endpoint request itself failed. Callers must
 * treat that as "unknown", never as an answer.
 * @returns {Promise<string>}
 */
export async function getRpcUrl() {
  return await rpcUrlReady();
}

// ── Tab switcher ──────────────────────────────────────────

/**
 * Switch the active tab inside the wallet modal.
 * @param {string} t  Tab key: 'generate' | 'seed' | 'key'
 */
export function wTab(t) {
  ["generate", "seed", "key"].forEach((k) => {
    g("wtab-" + k).className = "modal-tab" + (k === t ? " active" : "");
    g("wpanel-" + k).className = "modal-panel" + (k === t ? " active" : "");
  });
}

// ── Server wallet sync ────────────────────────────────────

/**
 * Send the wallet to the server for encrypted storage.
 * @param {object} w        Wallet data.
 * @param {string} password Session password.
 * @returns {Promise<boolean>} True if accepted.
 */
async function sendWalletToServer(w, password) {
  try {
    const res = await fetchWithCsrf("/api/wallet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address: w.address,
        privateKey: w.privateKey,
        mnemonic: w.mnemonic || null,
        source: w.source,
        password,
      }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    return true;
  } catch (e) {
    act(ACT_ICONS.warn, "alert", "Server Sync Failed", e.message);
    return false;
  }
}

/** Map password field prefix to its import button ID. */
const _PW_BTN_MAP = {
  gen: "genConfirmBtn",
  seed: "seedImportBtn",
  key: "keyImportBtn",
};

/**
 * Check password match, update hint label, and
 * enable/disable import button.
 */
export function checkPasswordMatch(prefix) {
  const pw = g(prefix + "Password");
  const conf = g(prefix + "PasswordConfirm");
  const hint = g(prefix + "PwMatch");
  const btn = g(_PW_BTN_MAP[prefix]);
  if (!pw || !conf || !hint) return;

  const a = pw.value;
  const b = conf.value;
  const match = a && b && a === b;

  // Button requires both matching passwords AND valid
  // wallet credentials
  if (btn) btn.disabled = !match || !wallet._pending;

  if (!a && !b) {
    hint.textContent = "";
    return;
  }
  if (a && !b) {
    hint.textContent = "Please confirm your password";
    hint.style.color = "var(--warn)";
    return;
  }
  if (match) {
    hint.textContent = "\u2713 Passwords match";
    hint.style.color = "var(--accent3)";
  } else {
    hint.textContent = "\u2717 Passwords do not match";
    hint.style.color = "var(--danger)";
  }
}

/**
 * Read the session password from the active wallet tab
 * (empty if mismatched).
 */
function getActivePassword() {
  const prefixes = ["gen", "seed", "key"];
  for (const prefix of prefixes) {
    const el = g(prefix + "Password");
    const conf = g(prefix + "PasswordConfirm");
    if (el && el.offsetParent !== null && el.value.trim()) {
      if (!conf || conf.value !== el.value) return "";
      return el.value.trim();
    }
  }
  return "";
}

// ── Generate ──────────────────────────────────────────────

/** Generate a new random wallet and display the result. */
export async function generateWallet() {
  try {
    const w = ethers.Wallet.createRandom();
    g("genAddr").textContent = w.address;
    g("genMnemonic").textContent = w.mnemonic.phrase;
    g("genKey").textContent = w.privateKey;
    g("genResult").style.display = "block";
    g("genConfirmBtn").style.display = "block";
    const _kf = g("genOptionalSetupField");
    if (_kf) _kf.style.display = "block";
    g("genPwField").style.display = "block";
    g("genBtn").textContent = "Regenerate";
    wallet._pending = {
      address: w.address,
      privateKey: w.privateKey,
      mnemonic: w.mnemonic.phrase,
      source: "generated",
    };
  } catch (e) {
    alert("Error: " + e.message);
  }
}

/*-
 *  The fields of the setup dialog that hold a wallet's secrets: the
 *  seed phrase or key typed in, the password, and the key and seed
 *  phrase a generated wallet shows to be written down.
 */
const _SECRET_FIELDS = Object.freeze([
  "seedInput",
  "keyInput",
  "genPassword",
  "genPasswordConfirm",
  "seedPassword",
  "seedPasswordConfirm",
  "keyPassword",
  "keyPasswordConfirm",
]);
const _SECRET_TEXT = Object.freeze(["genKey", "genMnemonic"]);

/**
 * Clear the setup dialog's secrets, once the server holds the wallet.
 * Only the server signs, so the tab has no further use for them; the
 * key and seed phrase can be shown again from the server, by Reveal Key.
 */
function _forgetSecrets() {
  for (const id of _SECRET_FIELDS) {
    const el = g(id);
    if (el) el.value = "";
  }
  for (const id of _SECRET_TEXT) {
    const el = g(id);
    if (el) el.textContent = "—";
  }
}

/**
 * Confirm the pending wallet — encrypts on server, copies
 * _pending into the active wallet, updates the UI, and
 * closes the modal. Once the server holds it, the tab forgets the
 * key, the seed phrase and the password.
 */
export async function confirmWallet() {
  const p = wallet._pending;
  if (!p) return;

  const password = getActivePassword();
  if (!password) {
    alert(
      "Please set a session password and confirm it " +
        "(both fields must match).",
    );
    return;
  }

  /*-
   *  The server takes this wallet before it answers, so a status answer
   *  naming it can come first. It is this tab's own import, not another
   *  tab's change to reload for (dashboard-wallet-change.js), until the
   *  answer is in and the tab holds the wallet.
   */
  noteWalletImportStarted();
  let ok;
  try {
    ok = await sendWalletToServer(p, password);
    if (ok) {
      wallet.address = p.address;
      wallet.source = p.source;
    }
  } finally {
    noteWalletImportEnded();
  }
  if (!ok) {
    alert("Failed to sync wallet to server. " + "Check the activity log.");
    return;
  }

  _walletUnlocked = true;
  delete wallet._pending;
  /*- The import hands the server the key. Unlock Wallet, which a tab
   *  left in View-Only enables, is disabled. */
  paintUnlockButton("unlocked");

  const revealBtn = g("wsRevealBtn");
  if (revealBtn) revealBtn.style.display = "inline-block";
  const clearBtn = g("wsClearBtn");
  if (clearBtn) clearBtn.style.display = "inline-block";

  /*-
   *  Save what the Price Services dialog kept during the setup: the
   *  order chosen, and each key typed, which needed the wallet's
   *  password.
   */
  await flushPendingPriceServices(password);

  // Flush Telegram config stashed during the setup dialog
  // (deferred because the wallet password wasn't set yet).
  await flushPendingTelegramConfig(password);
  // The last use of the password: the server holds the wallet now.
  _forgetSecrets();

  clearAllPositionState();
  applyWalletUI();
  closeWalletModal();

  const routeResolved = _resolvePendingRoute ? _resolvePendingRoute() : false;
  if (!routeResolved && _updateRouteForWallet)
    _updateRouteForWallet(wallet.address);

  // Auto-scan for positions after wallet import
  if (_scanPositions) {
    act(
      ACT_ICONS.scan,
      "start",
      "Auto-Scanning",
      "Looking for LP positions\u2026",
    );
    _scanPositions();
  }
}

// ── Apply & close ─────────────────────────────────────────

/**
 * Update the wallet strip and header with the current
 * wallet state. Registers the address as known for future
 * import checks.
 */
export function applyWalletUI() {
  if (!wallet.address) {
    g("wsAddr").textContent = "No Wallet Loaded";
    g("wsBadge").textContent = "NOT SET";
    g("wsBadge").className = "ws-badge none";
    g("headerWalletLabel").textContent = "Set Wallet";
    if (_updatePosStripUI) _updatePosStripUI();
    return;
  }
  const addr = wallet.address;
  g("wsAddr").textContent = addr;
  const cpIcon = g("wsAddrCopy");
  if (cpIcon) cpIcon.style.display = "inline";
  g("wsBadge").textContent =
    wallet.source === "generated"
      ? "GENERATED"
      : wallet.source === "seed"
        ? "SEED IMPORT"
        : "KEY IMPORT";
  g("wsBadge").className =
    "ws-badge " + (wallet.source === "key" ? "imp" : "gen");
  g("headerWalletLabel").textContent = "Change Wallet Address";

  const revealBtn = g("wsRevealBtn");
  if (revealBtn) revealBtn.style.display = "inline-block";
  const clrBtn = g("wsClearBtn");
  if (clrBtn) clrBtn.style.display = "inline-block";

  markWalletKnown(addr);
  const shortAddr = addr.slice(0, 8) + "\u2026" + addr.slice(-6);
  act(
    ACT_ICONS.diamond,
    "wallet",
    "Wallet Loaded",
    shortAddr + " (" + wallet.source + ")",
  );
  if (_updatePosStripUI) _updatePosStripUI();
  // Sync URL with restored position (restoreLastPosition
  // runs before wallet loads)
  const active = _posStore?.getActive?.();
  if (active && _syncRouteToState) _syncRouteToState(active);
}

/** Open the wallet modal. */
export function openWalletModal() {
  g("walletModal").className = "modal-overlay";
}

/** Close the wallet modal. */
export function closeWalletModal() {
  g("walletModal").className = "modal-overlay hidden";
}

/**
 * Copy the text content of an element to the clipboard.
 * @param {string} id  Element id whose textContent to copy.
 */
export function copyText(id) {
  const el = g(id);
  if (!el) return;
  navigator.clipboard.writeText(el.textContent).catch(() => {});
  const btn = el.parentElement.querySelector(".copy-btn");
  if (btn) {
    btn.textContent = "copied!";
    /*-
     *  For `copyFeedbackMs`, a setting the server sends; a click before
     *  it has keeps "copied!" until it has.
     */
    withUiSettings((settings) =>
      setTimeout(() => {
        btn.textContent = "copy";
      }, settings.copyFeedbackMs),
    );
  }
}

// ── Init: check server wallet status on load ──────────────

/**
 * Restore a server-persisted wallet, unless the page's address names
 * another wallet that takes priority.
 *
 * The page's address takes priority, however the browser came to it:
 * typed, from a bookmark or a link, or by Back or Forward (the user's
 * ruling, 2026-11-25). The server's wallet is not loaded, and the wallet
 * dialog asks for the address's, after whose import the server holds it
 * and other tabs follow (dashboard-wallet-change.js). Only a page the
 * browser reloaded on its own, after unloading the tab to save memory
 * (`pageReloadedByBrowser`, dashboard-idle.js), goes on as if it had
 * stayed open instead: it forgets the address and takes the server's
 * wallet, as a tab that stayed open does.
 * @param {{address: string, source: string}} data  The server's wallet.
 */
function _restoreServerWallet(data) {
  const pendingWallet = _getPendingRouteWallet
    ? _getPendingRouteWallet()
    : null;
  if (pendingWallet && pendingWallet !== data.address.toLowerCase()) {
    if (!pageReloadedByBrowser()) {
      clearAllPositionState();
      applyWalletUI();
      openWalletModal();
      return;
    }
    if (_dropPendingRoute) _dropPendingRoute();
  }

  wallet.address = data.address;
  wallet.source = data.source;
  const revealBtn = g("wsRevealBtn");
  if (revealBtn) revealBtn.style.display = "inline-block";
  const clearBtn = g("wsClearBtn");
  if (clearBtn) clearBtn.style.display = "inline-block";

  _purgeOtherWalletPositions(data.address);
  applyWalletUI();
  const routeResolved = _resolvePendingRoute ? _resolvePendingRoute() : false;
  // Don't navigate to posStore's active position here —
  // it may be stale (e.g. a closed NFT from
  // localStorage). The polling loop's
  // setBotActiveTokenId will navigate to the bot's real
  // active position.
  const _active = _posStore?.getActive?.();
  if (!routeResolved && !_active && _updateRouteForWallet) {
    _updateRouteForWallet(data.address);
  }
}

/**
 * On page load, check if the server already has a wallet
 * loaded (e.g. from a previous session before page
 * refresh).
 */
export async function checkServerWalletStatus() {
  unlockLog.logInfo("checkServerWalletStatus: fetching status");
  try {
    const res = await fetch("/api/wallet/status");
    const data = await res.json();
    unlockLog.logStatus("checkServerWalletStatus", data);
    if (data.loaded && data.address) {
      _restoreServerWallet(data);
    } else {
      paintUnlockButton("none");
      clearAllPositionState();
      applyWalletUI();
      openWalletModal();
    }
  } catch (err) {
    // Server not available yet — leave current state as-is
    unlockLog.logWarn("checkServerWalletStatus failed", err);
  }
}

/**
 * Get the current wallet address (convenience accessor).
 * @returns {string|null}
 */
export function getCurWalletAddress() {
  return wallet.address;
}

// ── Wallet unlock (password-security) ─────────────────────

let _viewOnly = false;
let _walletUnlocked = false;

/** @returns {boolean} True if in view-only mode. */
export function isViewOnly() {
  return _viewOnly;
}

/** @returns {boolean} True if the wallet has been unlocked this session. */
export function isWalletUnlocked() {
  return _walletUnlocked;
}

/**
 * Whether `address` is the wallet this page holds, in any letter case.
 * @param {string|null|undefined} address
 * @returns {boolean}
 */
function _isPageWallet(address) {
  if (typeof wallet.address !== "string" || typeof address !== "string")
    return false;
  return address.toLowerCase() === wallet.address.toLowerCase();
}

/**
 * Close the Unlock dialog, emptying its password box and hiding what is
 * typed there again: once the server holds the key, another wallet took
 * over, or the server refused to start (dashboard-start-refusal.js), the
 * tab keeps no copy of a password typed but never sent.
 */
export function closeUnlockDialog() {
  const m = g("walletUnlockModal");
  if (m) m.classList.add("hidden");
  const pw = g("unlockPassword");
  if (pw) {
    pw.value = "";
    pw.type = "password";
  }
}

/**
 * Show the unlock dialog, with no error left from an earlier try: an
 * error shown when the dialog was dismissed would otherwise greet the
 * next unlock.
 */
export function showUnlockDialog() {
  const m = g("walletUnlockModal");
  if (m) m.classList.remove("hidden");
  const errEl = g("unlockError");
  if (errEl) errEl.classList.add("hidden");
}

/**
 * Check if the wallet is locked and show unlock modal. A locked answer
 * changes nothing once the page shows the wallet unlocked: a status
 * answer can have shown it so while this check was out.
 */
export async function checkWalletLocked() {
  unlockLog.logInfo("checkWalletLocked: fetching status");
  try {
    const s = await (await fetch("/api/wallet/status")).json();
    unlockLog.logStatus("checkWalletLocked", s);
    if (s.locked && _walletUnlocked) {
      unlockLog.logInfo("locked answer after the page showed it unlocked");
    } else if (
      s.locked &&
      _startRefusalShown !== null &&
      _startRefusalShown()
    ) {
      /*- The server cannot start and is stopping, so no Unlock dialog
       *  opens. The Unlock Wallet button is painted as for any locked
       *  answer: the server refuses a click until it is started again,
       *  and then the click unlocks. */
      unlockLog.logInfo("the server cannot start: no Unlock dialog");
      paintUnlockButton(_isPageWallet(s.address) ? "locked" : "none");
    } else if (s.locked && s.address && !_isPageWallet(s.address)) {
      /*- The server's wallet is locked, and the page holds another wallet,
       *  or none, as when its address names another
       *  (`_restoreServerWallet`): it offers Wallet Setup alone, no
       *  Unlock dialog for a wallet it does not show. */
      unlockLog.logInfo("the server's wallet is not this page's: no unlock");
      paintUnlockButton("none");
    } else if (s.locked) {
      const m = g("walletUnlockModal");
      const pw = g("unlockPassword");
      unlockLog.logLockedBranch(m, pw);
      showUnlockDialog();
      if (pw) pw.focus();
      paintUnlockButton("locked");
      unlockLog.logInfo("modal shown; awaiting user submit of unlockForm");
    } else if (s.address && _walletUnlocked) {
      /*- A status answer already showed it unlocked
       *  (`showUnlockedIfServerIs`), the api keys' check and the held
       *  details request included: neither is made twice. */
      unlockLog.logInfo("unlocked answer after the page showed it unlocked");
    } else if (s.address) {
      // Wallet exists and is already unlocked (e.g. WALLET_PASSWORD env var).
      unlockLog.logInfo(
        "server reports already-unlocked wallet — skipping modal",
      );
      _walletUnlocked = true;
      validateKeysAfterUnlock();
      /*- Drain the pending unmanaged-details fetch recorded by the
       *  activation path while the wallet was still locked.  This is
       *  position-correct (the exact pos that was being viewed), unlike
       *  posStore.getActive() which can be null on cold loads or stale
       *  if route resolution hasn't fired yet. */
      if (_flushPendingUnmanagedFetch) _flushPendingUnmanagedFetch();
    } else {
      unlockLog.logInfo("no wallet loaded on server — nothing to do");
      paintUnlockButton("none");
    }
  } catch (err) {
    unlockLog.logWarn("checkWalletLocked failed", err);
  }
}

/**
 * Show the wallet unlocked on this page: the Unlock dialog closed,
 * View-Only left, the Unlock Wallet button disabled and the Manage
 * button repainted, then what waited for the api keys: the price
 * services' keys' check and an unmanaged position's details. Run by this page's own
 * unlock, and when a status answer says the server holds the key
 * (`showUnlockedIfServerIs`).
 * @param {string} detail  The Activity entry's detail.
 */
function _showWalletUnlocked(detail) {
  _viewOnly = false;
  _walletUnlocked = true;
  closeUnlockDialog();
  paintUnlockButton("unlocked");
  /*- Manage button is repainted by the single owner
   *  (paintManageUI in dashboard-manage-ui.js) — its compute reads
   *  isWalletUnlocked(), set to true above. */
  paintManageUI();
  act(ACT_ICONS.play, "wallet", "Wallet Unlocked", detail);
  // Check the price services' keys after unlock, and say which is refused
  validateKeysAfterUnlock();
  /*- Now that API keys are decrypted, drain the pending unmanaged
   *  fetch (deferred from initial activation — prices use the keys).
   *  See flushPendingUnmanagedFetch JSDoc. */
  if (_flushPendingUnmanagedFetch) _flushPendingUnmanagedFetch();
}

/**
 * Show the wallet unlocked once a status answer says the server holds a
 * wallet and its key (`walletUnlocked`, src/server/handle-api-status.js)
 * while this page, holding that same wallet, still shows it locked: its
 * Unlock dialog open, or View-Only. The page asks whether the wallet is
 * locked only as it loads (`checkWalletLocked`), and the server can take
 * the key a moment later: a launch with WALLET_PASSWORD takes it a second
 * or so after the server starts listening, and another tab can unlock it.
 * An answer about another wallet, as during an import in another tab,
 * changes nothing here.
 * @param {boolean|undefined} serverUnlocked  The answer's `walletUnlocked`.
 * @param {string|null|undefined} serverWallet  The answer's
 *   `walletAddress`: the wallet the server holds.
 */
export function showUnlockedIfServerIs(serverUnlocked, serverWallet) {
  if (serverUnlocked !== true || _walletUnlocked) return;
  if (!_isPageWallet(serverWallet)) return;
  _showWalletUnlocked(
    "Position management enabled: the server holds the wallet's key",
  );
}

/** Submit the unlock password to the server. */
export async function submitUnlock(e) {
  const m = g("walletUnlockModal");
  const pw = g("unlockPassword");
  unlockLog.logSubmitEntry(e, m, pw);
  if (e) e.preventDefault();
  if (!pw) {
    unlockLog.logSubmitAbort("password field missing");
    return;
  }
  const errEl = g("unlockError");
  try {
    unlockLog.logSubmitPost(pw);
    const res = await fetchWithCsrf("/api/wallet/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: pw.value }),
    });
    const d = await res.json();
    unlockLog.logSubmitResponse(d);
    if (d.ok) {
      _showWalletUnlocked("Position management enabled");
    } else if (d.walletReplaced === true) {
      /*- Another tab's import replaced the wallet during the decrypt:
       *  nothing is wrong, and this tab follows the new wallet once the
       *  import has finished (dashboard-wallet-change.js). No error. */
      unlockLog.logInfo("unlock overtaken by another wallet's import");
      closeUnlockDialog();
    } else if (res.status === 404 && _walletGoneAtUnlock !== null) {
      // The server holds no wallet, as after a Clear in another tab.
      pw.value = "";
      _walletGoneAtUnlock();
    } else if (errEl) {
      errEl.textContent = d.error || "Wrong password";
      errEl.classList.remove("hidden");
    }
  } catch {
    if (errEl) {
      errEl.textContent = "Server unreachable";
      errEl.classList.remove("hidden");
    }
  }
}

/** Dismiss the unlock modal and enter view-only mode. */
export function dismissToViewOnly() {
  _viewOnly = true;
  const m = g("walletUnlockModal");
  if (m) m.classList.add("hidden");
  paintUnlockButton("locked");
  /*- Manage button repainted via the single owner — paintManageUI's
   *  compute sees isWalletUnlocked()=false (view-only mode keeps the
   *  flag false) and renders the locked-state tooltip. */
  paintManageUI();
}
