/**
 * @file dashboard-sync-decisions.js
 * @description Pure decisions extracted from `src/client/web/js/dashboard-data.js`
 *   so they can be tested directly (no posStore / wallet / view-mode
 *   singleton setup) and to keep `dashboard-data.js` under its 500-loc
 *   cap.  The exported functions are called from the thin adapters
 *   `_syncStatus` and `_resolveManagedTid` in `dashboard-data.js`.
 */

"use strict";

/**
 * The badge while the server starts the positions saved as managed, one
 * at a time after a launch or a wallet import, or while it imports a
 * wallet; null at any other time. Asked before anything about the
 * position on screen, since the whole app is still syncing then; the
 * Syncing state also keeps Manage and Stop Managing disabled, so nothing
 * changes the list the server is working through, or starts a position
 * under the wallet being swapped out. The start-up's progress is named
 * when there is one, since an import ends with a start-up.
 * @param {{done:number,total:number}|null|undefined} progress
 * @param {boolean} [importing]  Whether a wallet import is under way.
 * @returns {{complete:boolean, label:string, tip:string}|null}
 */
function _startUpSyncStatus(progress, importing) {
  if (progress !== null && progress !== undefined)
    return {
      complete: false,
      label: "Syncing…",
      tip: `Starting the managed positions: ${progress.done} of ${progress.total}`,
    };
  if (importing === true)
    return { complete: false, label: "Syncing…", tip: "Importing the wallet" };
  return null;
}

/**
 * Whether the scan that fills this browser's list of positions is over.
 *
 * The status is the server's, kept from its latest scan for any browser,
 * and a scan it answers from its cache leaves it as it was. So to a page
 * whose own scan is still out, "ready" says nothing yet. Otherwise "ready"
 * and "error" are both terminal: the scan is not coming back with more.
 * Only "idle" (never started) and "scanning" mean wait. Treating an
 * errored scan as pending would leave the badge pulsing and the panels
 * blurred with nothing left to arrive.
 * @param {object|null} positionScan  The server's scan status.
 * @param {boolean} [scanOut]  Whether a scan this page asked for is out.
 * @returns {boolean}
 */
function _isScanOver(positionScan, scanOut) {
  if (scanOut === true) return false;
  const st = positionScan?.status;
  return st === "ready" || st === "error";
}

/**
 * Pure sync-status decision.  See docs in the caller (`_syncStatus`
 * in `dashboard-data.js`) for the composed adapter that resolves the
 * singletons and delegates here.
 * @param {object} inputs
 * @param {object|null} inputs.active                Active posStore entry (or null).
 * @param {string|null|undefined} inputs.walletAddress
 * @param {number} inputs.positionCount              posStore.count()
 * @param {boolean} inputs.positionManaged           isPositionManaged(tokenId)
 * @param {boolean} inputs.viewingClosed             isViewingClosedPos()
 * @param {object|null} inputs.positionScan          d._positionScan
 * @param {boolean} [inputs.scanOut]                 isScanOut()
 * @param {boolean} inputs.rebalanceScanComplete     d.rebalanceScanComplete
 * @param {boolean} inputs.lifetimeScanComplete      d.lifetimeScanComplete
 * @param {{done:number,total:number}|null} [inputs.startingPositions]
 *   The server's start-up progress while it starts the positions saved
 *   as managed; null at any other time.
 * @param {boolean} [inputs.importingWallet]  Whether the server is
 *   importing a wallet.
 * @returns {{complete:boolean, label:string, tip?:string}}
 */
export function _computeSyncStatus(inputs) {
  const {
    active,
    walletAddress,
    positionCount,
    positionManaged,
    viewingClosed,
    positionScan,
    scanOut,
    rebalanceScanComplete,
    lifetimeScanComplete,
    startingPositions,
    importingWallet,
  } = inputs;
  const startUp = _startUpSyncStatus(startingPositions, importingWallet);
  if (startUp !== null) return startUp;
  /*- Order matters: this branch must precede the `!active` check.  A
   *  wallet with no positions yet is still loading them, which is
   *  genuinely syncing.  Answering `complete: true` there paints the
   *  badge with the `done` class — green, no pulse — while the empty
   *  label falls back to the text "Syncing…", so the badge reads one
   *  way and looks another for the whole of startup. */
  if (walletAddress && positionCount === 0) {
    /*- Zero positions means one of two very different things, and the
     *  scan is what separates them.  One still to come means we do not
     *  know yet — still loading.  One that is over found none: this
     *  wallet genuinely holds no LP positions, which is an answer;
     *  pulsing at the operator forever would be a lie in the other
     *  direction. */
    return _isScanOver(positionScan, scanOut)
      ? { complete: true, label: "Synced" }
      : { complete: false, label: "Syncing…" };
  }
  /*- No wallet and nothing selected: there is nothing to sync, so the
   *  badge is honestly done.  Labelled explicitly — an empty label here
   *  is what allowed the text and the style to disagree. */
  if (!active) return { complete: true, label: "Synced" };
  if (!positionManaged && viewingClosed)
    return { complete: true, label: "Synced" };
  if (positionScan && positionScan.status === "scanning") {
    const p = positionScan.progress;
    const tip = p?.total > 0 ? p.done + "/" + p.total + " positions" : "";
    return { complete: false, label: "Syncing…", tip };
  }
  /*- `lifetimeScanComplete` gates only when the active position is
   *  managed.  Unmanaged positions don't render a Lifetime panel, so
   *  the flag is structurally irrelevant on their state — checking it
   *  would leave their badge stuck on "Syncing…" forever.  See
   *  server-routes._syncLifetimeState for the matching server-side
   *  decision. */
  if (!rebalanceScanComplete || (positionManaged && !lifetimeScanComplete))
    return { complete: false, label: "Syncing…" };
  return { complete: true, label: "Synced" };
}

/**
 * Pure rebalance-follow decision: whether the position on screen has been
 * rebalanced into a managed position's new NFT, so the screen should
 * follow it.  Nothing to follow when the NFT on screen is itself one of
 * the managed positions.  Otherwise the first managed position whose
 * rebalance events show a rebalance from the NFT on screen to its own NFT
 * is followed, and `_resolveManagedTid` in `dashboard-data.js` moves the
 * position store's entry to it.
 * @param {{tokenId:string|number}} a
 * @param {Array<{tokenId:string|number, key:string}>} mp
 * @param {Record<string, {rebalanceEvents?:Array}>} states
 * @returns {{migrateTo: string|null}}
 */
export function _computeRebalanceFollow(a, mp, states) {
  const tid = String(a.tokenId);
  if (mp.some((p) => String(p.tokenId) === tid)) return { migrateTo: null };
  for (const p of mp) {
    const events = states[p.key]?.rebalanceEvents || [];
    const hit = events.some(
      (e) =>
        String(e.oldTokenId) === tid &&
        String(e.newTokenId) === String(p.tokenId),
    );
    if (hit) return { migrateTo: String(p.tokenId) };
  }
  return { migrateTo: null };
}
