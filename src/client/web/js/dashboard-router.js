/**
 * @file dashboard-router.js
 * @description Client-side URL routing for the LP Ranger dashboard.
 * Uses Navigo v8 for pushState-based routing so that positions are bookmarkable
 * and shareable via URL paths like /pulsechain/:wallet/:contract/:tokenId.
 * The first segment is the active chain (`activeChainId()`), so a testnet
 * install's urls start /pulsechain-testnet/.
 *
 * ## Navigo architecture
 *
 * Navigo (root: '/') owns all URL state.  Three routes are registered:
 *   - /<chain>/:wallet/:contract/:tokenId  — deep-link to a specific NFT position
 *   - /<chain>/:wallet                     — wallet loaded, no position selected
 *   - /                                    — root, no URL-driven state
 *
 * Route handlers fire on initial resolve() and on popstate (back/forward).
 * Navigo's `navigate()` API is used for all URL updates with two modes:
 *   - pushState (default) — explicit user actions (position browser selection)
 *   - replaceState (via `historyAPIMethod: 'replaceState'`) — automatic flows
 *     and wallet-level changes that should not pollute browser history
 *
 * `getCurrentLocation().url` is used instead of `window.location.pathname`
 * to read the current route through Navigo's API.  Paths are built without
 * leading slashes (Navigo normalises them internally).
 *
 * `navigate({ callHandler: false })` updates the URL bar without re-firing
 * route handlers, used when the app already applied the state change and
 * only needs the URL to reflect it.
 *
 * ## bfcache support
 *
 * Full-page navigations (user typing a URL) create browser history entries
 * that restore via bfcache on back/forward.  Navigo's popstate listener does
 * not fire for bfcache restores, and its "already" hook blocks re-resolution
 * of the same URL.  A `pageshow` listener clears Navigo's `lastResolved`
 * state via `_setCurrent(null)` and calls `resolve()` to re-fire the route
 * handler, which puts the position the url names back on screen via
 * activateByTokenId.  That happens in the browser only: the server keeps
 * no position on screen.
 *
 * ## URL update contract
 *
 * The router is the single authority on URL state.  Other modules call
 * updateRouteForPosition when a position is put on screen (position
 * selection, deep link, the position restored at page load) and
 * updateRouteForWallet when the wallet changes (import, clear, restore).
 * syncRouteToState, called when the wallet strip shows a wallet and when a
 * rebalance moves the position on screen to its new NFT, leaves a position
 * url (4+ path segments) alone while it names the position's own token id,
 * and replaces it when it names another.  The router handles deep-link
 * resolution via pending route targets, and a link to a position the store
 * lacks scans the wallet and looks again once the scan finishes.  With
 * nothing in the store at all, startup stops at a position's url before
 * the router is there (dashboard-position-url-notice.js, which asks
 * urlNamesPosition), unless the server holds no wallet.
 *
 * Depends on: navigo (npm), dashboard-helpers.js (act).
 */

import { log } from "./dashboard-log.js";
import Navigo from "navigo";
import { ethers } from "./ethers-adapter.js";
import { act, ACT_ICONS } from "./dashboard-helpers.js";
import { _posLabel } from "./dashboard-data-status.js";
import { activeChainId } from "./dashboard-chain.js";

/**
 * The `:wallet` / `:contract` route segments arrive in whatever case
 * the link was written in: the app writes them checksummed, but a
 * bookmark made before it did, or an address typed by hand, can be all
 * lowercase. Server-side keys (composite key for /api/status,
 * bot-config.json) are built from on-chain reads that always return
 * EIP-55 checksum form, so a segment used as-is could miss every
 * server-side lookup. Normalize on entry through `ethers.getAddress`
 * (EIP-55 checksum); a segment that is not an address is logged as a
 * warning and returned as written, so the lookups built from it find
 * nothing. See
 * [[feedback_eip55_checksum_url_segments]].
 */
function _toChecksum(addr) {
  if (!addr) return addr;
  try {
    return ethers.getAddress(addr);
  } catch (err) {
    log.warn(
      "[lp-ranger] [router] invalid EVM address in URL segment: %s (%s)",
      addr,
      err.message,
    );
    return addr;
  }
}

/** @type {Navigo|null} Router instance. */
let _router = null;

// Late-bound deps injected from dashboard-init.js
let _posStore = null;
let _scanPositions = null;
let _wallet = null;
let _activateByTokenId = null;

/** Pending route target when wallet is not yet loaded. */
let _pendingRouteTarget = null;

/**
 * Inject references from other dashboard modules.
 * Called once from dashboard-init.js after all modules load.
 * @param {object} deps  { posStore, scanPositions, wallet, activateByTokenId }
 */
export function injectRouterDeps(deps) {
  _posStore = deps.posStore;
  _scanPositions = deps.scanPositions;
  _wallet = deps.wallet;
  _activateByTokenId = deps.activateByTokenId;
}

/**
 * Whether the page's url names a position: this install's chain, a wallet,
 * a position manager contract and a token id, each in its right form.
 * Startup asks this before the router exists, so the path is the
 * browser's own.
 * @returns {boolean}
 */
export function urlNamesPosition() {
  const segments = window.location.pathname.split("/").filter(Boolean);
  if (segments.length !== 4) return false;
  const [chain, walletAddr, contract, tokenId] = segments;
  return (
    chain === activeChainId() &&
    ethers.isAddress(walletAddr) &&
    ethers.isAddress(contract) &&
    /^\d+$/.test(tokenId)
  );
}

/**
 * Initialise the Navigo router, register routes, and resolve the initial URL.
 * Must be called after injectRouterDeps() and after checkServerWalletStatus().
 */
export function initRouter() {
  _router = new Navigo("/");

  /*-
   *  Registered after startup has read the active chain from the server,
   *  so the first segment is that chain's id.
   */
  const chain = activeChainId();
  _router
    .on("/" + chain + "/:wallet/:contract/:tokenId", ({ data }) => {
      _handlePositionRoute(data.wallet, data.contract, data.tokenId);
    })
    .on("/" + chain + "/:wallet", ({ data }) => {
      _handleWalletRoute(data.wallet);
    })
    .on("/", () => {
      // Root — no URL-driven state
    });

  _router.resolve();

  // Handle bfcache restoration (back/forward from full page navigations).
  // When the browser restores a page from bfcache, scripts don't re-run,
  // but the URL may have changed and the server's active position may differ.
  // Clear Navigo's lastResolved so the "already" hook doesn't block, then
  // re-resolve to fire the route handler and re-sync server state.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      _router._setCurrent(null);
      _router.resolve();
    }
  });
}

/**
 * Handle a deep-link to a specific position.
 * @param {string} walletAddr  Wallet address from URL.
 * @param {string} contract    NFT contract address from URL.
 * @param {string} tokenId     Token ID from URL.
 */
function _handlePositionRoute(walletAddr, contract, tokenId) {
  if (!_posStore || !_wallet) return;
  /*- Checksum URL segments on entry — see header comment on _toChecksum
   *  for why this is critical (every downstream composite-key lookup
   *  matches server-side keys built from on-chain checksummed reads). */
  walletAddr = _toChecksum(walletAddr);
  contract = _toChecksum(contract);
  /*-
   *  With no positions saved, startup lets a position's url come this far
   *  only when the server holds no wallet, or when the url is malformed
   *  (dashboard-position-url-notice.js). Nothing can show such a position,
   *  so its url leaves the address bar: kept, it would wait for a wallet
   *  the operator may never import.
   */
  if (!_wallet.address && _posStore.count() === 0) {
    _router.navigate("", {
      callHandler: false,
      historyAPIMethod: "replaceState",
    });
    return;
  }

  if (
    _wallet.address &&
    _wallet.address.toLowerCase() === walletAddr.toLowerCase()
  ) {
    _tryActivatePosition(tokenId);
    return;
  }

  _pendingRouteTarget = { wallet: walletAddr, contract, tokenId };
}

/**
 * Handle a wallet-only route (no specific position).
 * @param {string} walletAddr  Wallet address from URL.
 */
function _handleWalletRoute(walletAddr) {
  walletAddr = _toChecksum(walletAddr);
  if (!_wallet) return;

  if (
    !_wallet.address ||
    _wallet.address.toLowerCase() !== walletAddr.toLowerCase()
  ) {
    _pendingRouteTarget = {
      wallet: walletAddr,
      contract: null,
      tokenId: null,
    };
  }
}

/** Activate the stored NFT position `tokenId`; false when the store lacks it. */
function _activateIfStored(tokenId) {
  const idx = _posStore.entries.findIndex(
    (e) => e.positionType === "nft" && String(e.tokenId) === String(tokenId),
  );
  if (idx < 0) return false;
  if (_activateByTokenId) _activateByTokenId(tokenId);
  act(
    ACT_ICONS.link,
    "start",
    "Position Loaded from URL",
    "NFT #" + tokenId + (_posLabel() ? "\n" + _posLabel() : ""),
  );
  return true;
}

/**
 * Activate the position a deep link names.
 *
 * A link can name a position the store has never seen, such as one
 * minted since this browser's last scan. Then the wallet is scanned and
 * the store asked once more when the scan has finished; a position that
 * scan does not find is not in this wallet. The server answers a scan
 * that is already running with that scan's result, so a scan started
 * elsewhere at the same moment is waited for rather than raced.
 *
 * @param {string} tokenId  Token ID to find and activate.
 * @returns {boolean}  True if the position was found and activated synchronously.
 */
function _tryActivatePosition(tokenId) {
  if (!_posStore) return false;
  if (_activateIfStored(tokenId)) return true;
  if (_scanPositions) _scanPositions().then(() => _activateIfStored(tokenId));
  return false;
}

/**
 * Whether the router has a pending deep-link target awaiting resolution.
 * @returns {boolean}
 */
export function hasPendingRoute() {
  return _pendingRouteTarget !== null;
}

/**
 * Return the wallet address from the pending route target, if any.
 * Used by checkServerWalletStatus to detect URL/server wallet mismatches
 * before accepting the server's wallet state.
 * @returns {string|null}  Lowercase wallet address, or null.
 */
export function getPendingRouteWallet() {
  return _pendingRouteTarget ? _pendingRouteTarget.wallet.toLowerCase() : null;
}

/**
 * Forget the pending route target: the page follows the server's wallet
 * instead of the address it loaded at (dashboard-wallet.js, for a page
 * the browser reloaded on its own).
 */
export function dropPendingRoute() {
  _pendingRouteTarget = null;
}

/**
 * Check and resolve any pending route target after wallet loads.
 * @returns {boolean}  True if a pending route was resolved synchronously.
 */
export function resolvePendingRoute() {
  if (!_pendingRouteTarget || !_wallet || !_wallet.address) return false;
  const target = _pendingRouteTarget;

  if (_wallet.address.toLowerCase() !== target.wallet.toLowerCase()) {
    // Keep pending — the right wallet hasn't loaded yet
    return false;
  }

  _pendingRouteTarget = null;

  if (target.tokenId) {
    return _tryActivatePosition(target.tokenId);
  }
  return false;
}

/**
 * Get the current URL path from Navigo (no leading slash, root-stripped).
 * @returns {string}  Current path, e.g. "pulsechain/0xabc/0xdef/123".
 */
function _currentPath() {
  return _router.getCurrentLocation().url;
}

/**
 * Build the URL path for a given position (no leading slash, for Navigo).
 * @param {object} active  Position entry from posStore.
 * @returns {string|null}  URL path, or null if insufficient data.
 */
function _buildPositionPath(active) {
  if (!active || !_wallet || !_wallet.address) return null;
  /*-
   *  EIP-55 checksummed, as every address the app shows is
   *  ([[feedback_eip55_checksum_url_segments]]).
   */
  const w = _toChecksum(_wallet.address);
  const contract = _toChecksum(active.contractAddress || "");
  const tokenId = active.tokenId;
  if (active.positionType === "nft" && tokenId && contract) {
    return activeChainId() + "/" + w + "/" + contract + "/" + tokenId;
  }
  return activeChainId() + "/" + w;
}

/**
 * Update the URL bar to reflect the active position.
 * Uses pushState (creates a history entry).
 * Called for every position put on screen through `_activateCore`
 * (position browser selection, deep-link activation, the position
 * restored at page load).
 * @param {object|null} active  Active position entry from posStore.
 */
export function updateRouteForPosition(active) {
  if (!_router) return;
  const target = _buildPositionPath(active);
  if (!target) {
    updateRouteForWallet(null);
    return;
  }

  if (_currentPath().toLowerCase() === target.toLowerCase()) return;

  _router.navigate(target, { callHandler: false });
}

/**
 * Update the URL bar for wallet-level state (no specific position).
 * Uses replaceState to avoid polluting browser history.
 * @param {string|null} address  Wallet address, or null to reset to root.
 */
export function updateRouteForWallet(address) {
  if (!_router) return;
  const target = address ? activeChainId() + "/" + _toChecksum(address) : "";
  if (_currentPath().toLowerCase() === target.toLowerCase()) return;

  _router.navigate(target, {
    callHandler: false,
    historyAPIMethod: "replaceState",
  });
}

/**
 * Set the URL to reflect the current app state without creating a history entry.
 * Used by flows the operator did not click (the wallet strip showing a wallet,
 * a rebalance moving the position on screen to its new NFT).  A position url
 * naming the position's own token id is left alone; one naming another is
 * replaced, as after that rebalance.
 * @param {object|null} active  Active position entry from posStore.
 */
export function syncRouteToState(active) {
  const curPath = _currentPath();
  log.info(
    "%c[lp-ranger] [dash] syncRouteToState: active=#%s contract=%s router=%s wallet=%s cur=%s",
    "color:#c8f",
    active?.tokenId,
    active?.contractAddress || "none",
    !!_router,
    _wallet?.address?.slice(0, 10) || "none",
    curPath,
  );
  if (!_router || !_wallet || !_wallet.address) return;

  // Only overwrite a full position URL if the tokenId has changed (e.g. after rebalance).
  const segments = curPath.split("/").filter(Boolean);
  if (
    segments.length >= 4 &&
    active.tokenId &&
    segments[3] === String(active.tokenId)
  )
    return;

  const target = _buildPositionPath(active);
  if (!target) return;
  if (curPath.toLowerCase() === target.toLowerCase()) return;

  log.info(
    "%c[lp-ranger] [dash] syncRouteToState: navigating to %s",
    "color:#c8f",
    target,
  );
  _router.navigate(target, {
    callHandler: false,
    historyAPIMethod: "replaceState",
  });
}
