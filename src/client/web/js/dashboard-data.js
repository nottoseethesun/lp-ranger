/**
 * @file dashboard-data.js
 * @description Updates live UI elements from each answer to the
 * /api/status poll, which dashboard-data-poll.js makes.
 */
import { log } from "./dashboard-log.js";
import { g, botConfig } from "./dashboard-helpers.js";
import {
  posStore,
  updateManagedPositions,
  isPositionManaged,
  isPositionClosed,
  isScanOut,
} from "./dashboard-positions-store.js";
import { syncActivePosition } from "./dashboard-active-sync.js";
import { syncBotSettingsConfigInputs } from "./dashboard-bot-settings-sync.js";
import {
  updateHistoryFromStatus,
  updateHistorySyncLabels,
} from "./dashboard-history.js";
import {
  wallet,
  showUnlockedIfServerIs,
  isWalletUnlocked,
} from "./dashboard-wallet.js";
import { paintClearWalletButton } from "./dashboard-wallet-import.js";
import { paintImportButtons } from "./dashboard-import-buttons.js";
import { showStartRefusal } from "./dashboard-start-refusal.js";
import { reloadIfOnPriorWallet } from "./dashboard-wallet-change.js";
import {
  updateManageBadge,
  reapplyPrivacyBlur,
} from "./dashboard-events-manage.js";
import { paintReloadPositionButton } from "./dashboard-reload-flow.js";
import { paintRescanPricesButton } from "./dashboard-rescan-prices.js";
import { refreshDecimalsOverrideOnPoll } from "./dashboard-token-decimals.js";
import { paintManageUI } from "./dashboard-manage-ui.js";
import {
  isViewingClosedPos,
  refetchClosedPosHistory,
} from "./dashboard-closed-pos.js";
import {
  askDetailsIfOwed,
  flushPendingUnmanagedFetch,
} from "./dashboard-unmanaged.js";
import {
  isPositionDataStale,
  markPositionDataFresh,
  noteStatusAnswerFor,
  forgetFreshAnswer,
} from "./dashboard-stale-data.js";
import { updateILDebugData } from "./dashboard-il-debug.js";
import {
  _wireDepositKpis,
  loadInitialDeposit,
  refreshDepositLabel,
  refreshCurDepositDisplay,
  _poolKey,
} from "./dashboard-data-deposit.js";
import { _updateKpis, _updateLifetimeKpis } from "./dashboard-data-kpi.js";
import { checkHodlBaselineDialog } from "./dashboard-data-baseline.js";
import { showPoolChart } from "./dashboard-pool-chart.js";
import { updateTriggerDisplay } from "./dashboard-throttle.js";
import {
  populateConfigInputs,
  syncGlobalConfig,
  configInputDefaults,
  resetGlobalSynced,
} from "./dashboard-config-inputs.js";
import { resetSoundTrackers } from "./dashboard-sounds.js";
import { updateMissionStatusBadge } from "./dashboard-mission-badge.js";
import { updateGasStatusBadge } from "./dashboard-gas-badge.js";
import {
  logAllPositionEvents,
  resetEventLogTrackers,
} from "./dashboard-data-events.js";
import {
  refreshActivityCurrent,
  removePositionActivityEntries,
} from "./dashboard-activity-figures.js";
import { applyActivityPairFilter } from "./dashboard-activity-filter.js";
import {
  populateRebalanceHistoryOnce,
  populateCompoundHistoryOnce,
  resetPopulateHistoryFlags,
} from "./dashboard-populate-history.js";
import {
  _posLabel,
  _updateComposition,
  _updatePositionTicks,
  _updatePosStatus,
  _updatePriceMarker,
  _updateBotStatus,
  _updateThrottleKpis,
  _syncAutoCompound,
  _updateCompoundButton,
} from "./dashboard-data-status.js";
let _lastStatus = null,
  _configSynced = false;
/*- Single source of truth for "is the dashboard's view of the active
 *  position fully synced?".  Set by `_updateSyncBadge` from the same
 *  `_syncStatus(d)` compute that drives the badge text/class — so
 *  render and logic share one value, never re-read the DOM to
 *  recover state.  See [[feedback-no-classlist-for-state]] for the
 *  rationale.  null = not yet computed (no poll has landed). */
let _lastSyncComplete = null;
export function getLastStatus() {
  return _lastStatus;
}
/**
 * Whether the dashboard's view of the currently-active position is
 * fully synced (i.e. the sync badge would read "Synced").  Use this
 * everywhere you would otherwise be tempted to read
 * `syncBadge.classList.contains("done")`.  Returns null until the
 * first poll lands.
 */
export function isSyncComplete() {
  return _lastSyncComplete;
}
import {
  clearDirtyInputs,
  cacheRebalanceEvents,
  loadCachedRebalanceEvents,
} from "./dashboard-data-cache.js";

/**
 * Wire the deposit-module's live-status callbacks.  Extracted from a
 * top-level side effect because that top-level call tripped an ESM
 * temporal-dead-zone error when tests import `dashboard-data-deposit`
 * directly (its `let _lastStatusRef` had not initialized yet because
 * the circular graph was mid-evaluation).  Callers must invoke this
 * once at bootstrap — see `dashboard-init.js`.  Runtime behaviour
 * under the bundler is unchanged.
 */
export function initDataDepositWiring() {
  _wireDepositKpis(
    () => _lastStatus,
    (s) => _updateKpis(s),
  );
}

function _syncRebCache(d) {
  const e = d.rebalanceEvents;
  if (!e || !e.length) {
    const c = loadCachedRebalanceEvents();
    if (c?.length > 0) d.rebalanceEvents = c;
  } else cacheRebalanceEvents(e);
}
function _syncConfigFromServer(d) {
  // Skip until position-specific data is available (wallet may be locked,
  // so flattenV2Status can't match a position key). Re-syncs on switch.
  if (!d._hasPositionData) return;
  const posKey = posStore.getActive()?.tokenId;
  if (!posKey || _configSynced === posKey) return;
  _configSynced = posKey;
  populateConfigInputs(d);
  _syncAutoCompound(d);
  const dpk = _poolKey("9mm_deposit_pool_");
  if (dpk && d.initialDepositUsd > 0 && !loadInitialDeposit())
    try {
      localStorage.setItem(dpk, String(d.initialDepositUsd));
    } catch {
      /* */
    }
  refreshDepositLabel();
}
let _scanWasComplete = false;

/** Apply or remove blur — mirrors the sync badge state.
 *  @param {boolean} [force] Reset badge to Syncing and force blur on. */
export function applySyncBlur(force) {
  const badge = g("syncBadge");
  if (force && badge) {
    badge.textContent = "Syncing\u2026";
    badge.classList.remove("done");
    /*- Mirror the badge reset into the state variable so any reader
     *  (computeManageUI, click guards, this very function on a re-
     *  entrant call) sees the same answer.  Per
     *  [[feedback-no-classlist-for-state]] the state variable is the
     *  source of truth; the badge class is a projection. */
    _lastSyncComplete = false;
  }
  const synced = _lastSyncComplete === true;
  const cls = "9mm-pos-mgr-syncing-blur";
  for (const id of ["kpiGrid", "rangeRow", "historyRow"])
    g(id)?.classList.toggle(cls, !synced);
}

/**
 * Derive sync readiness from poll data.  The lifetime P&L scan is the
 * same work for managed and unmanaged-open positions — it is NOT a
 * bot-loop concern.  Both paths write rebalanceScanComplete to the
 * server state, so the poll is the single source of truth for those.
 *
 * Exception: unmanaged-closed positions.  Their detail fetch short-
 * circuits in phase 1 (drained detected → closed view, phase 2 skipped)
 * so the server never writes rebalanceScanComplete for them.  Treat the
 * closed view itself as the synced signal: once isViewingClosedPos()
 * returns true there is nothing else to sync.  Its history request may
 * still be out; the figures stay stale until it answers
 * (dashboard-stale-data.js).
 */
function _syncStatus(d) {
  const active = posStore.getActive();
  return _computeSyncStatus({
    active,
    walletAddress: wallet.address,
    positionCount: posStore.count(),
    positionManaged: active ? isPositionManaged(active.tokenId) : false,
    viewingClosed: isViewingClosedPos(),
    positionScan: d._positionScan,
    scanOut: isScanOut(),
    rebalanceScanComplete: d.rebalanceScanComplete,
    lifetimeScanComplete: d.lifetimeScanComplete,
    startingPositions: d._startingPositions,
    importingWallet: d._importingWallet,
  });
}
function _updateSyncBadge(d) {
  const badge = g("syncBadge");
  if (!badge) return;
  const { complete: c, label, tip } = _syncStatus(d);
  /*- Compare against the previous JS-state value, not the rendered
   *  badge class \u2014 per [[feedback-no-classlist-for-state]] the DOM is
   *  a one-way projection and must never feed back into logic.  Also
   *  serves as the transition-log gate so we log only when the value
   *  actually changes. */
  if (c !== _lastSyncComplete)
    log.info(
      `[lp-ranger] [sync-badge] ${c ? "Synced" : "Syncing"} active=#${posStore.getActive()?.tokenId} rsc=${d.rebalanceScanComplete} lsc=${d.lifetimeScanComplete} pscan=${d._positionScan?.status}`,
    );
  _lastSyncComplete = c;
  badge.textContent = label || "Syncing\u2026";
  badge.title = tip || "";
  badge.style.background = "";
  badge.classList.toggle("done", c);
  /*-
   *  LP Browser stays enabled even during sync: it only opens a modal
   *  over posStore.entries (localStorage-backed, zero on-chain calls),
   *  and "Select" flows through _activateCore, the safe way to switch.
   *  This lets the user open the browser and Remove a position that is
   *  stuck retrying a forced rebalance the gas guard keeps deferring —
   *  the only graceful halt for that short of a server restart.
   *
   *  The Manage button's sync gate is computeManageUI()'s
   *  (dashboard-manage-ui.js), which paintManageUI() runs every poll. The
   *  Rebalance button is set by `_updateRebalanceButtons` on each poll
   *  that names this tab's wallet, or no wallet, and its decision tree does not ask
   *  about Syncing: Rebalance Now stays enabled during Syncing, and the
   *  server refuses one it cannot make. A submit disables it until the
   *  next such poll (`_disableRebalanceButtonForInFlight`,
   *  dashboard-rebalance-confirm.js). A tab left on a wallet another tab
   *  replaced gets no such poll; it reloads once the import has finished
   *  (dashboard-wallet-change.js).
   */
  if (c && !_scanWasComplete) _onScanFinished(d);
  _scanWasComplete = c;
  applySyncBlur();
}

/**
 * The last step of a scan of the position on screen, taken on the status
 * answer that first says it has finished: a closed position's history is
 * asked for again, and the Activity Log takes the position's Rebalance
 * and Compound entries off. The history pass, which runs later on the
 * same answer, then draws them again from the records the scan left, so
 * each shows the amount, mark and figures the scan gave it.
 * @param {object} d  The status answer, flattened for the position on
 *   screen.
 */
function _onScanFinished(d) {
  if (isViewingClosedPos()) refetchClosedPosHistory();
  removePositionActivityEntries(d.poolKey);
  resetPopulateHistoryFlags();
}

/**
 * Update the "Route: ..." badge with the active chain's first
 * swap route, as the server names it (`swapRouteLabel`, from
 * chains.json). The badge is a live indicator, not a historical
 * summary: per-rebalance route detail lives in the Rebalance Events
 * table. It stays empty until the first poll lands.
 */
function _updateSwapSourcesBadge(d) {
  const badge = g("swapSourcesBadge");
  if (!badge) return;
  badge.textContent = "Route: " + d.swapRouteLabel;
}

import {
  BUILD_COMMIT,
  BUILD_COMMIT_DATE,
  BUILD_RELEASE_TAG,
  BUILD_PACKAGE_VERSION,
} from "./build-info.js";

/** Populate About dialog from build-time constants (one-shot on load). */
function _populateAboutInfo() {
  const commitKnown =
    BUILD_COMMIT && BUILD_COMMIT !== "unknown" && BUILD_COMMIT !== "—";
  /*- Version row is a FALLBACK shown only when commit info is missing
   *  (production tarballs built without .git available). In a normal
   *  dev/release build the commit hash uniquely identifies the running
   *  code, so showing "Version: X.Y.Z" above it would be redundant and
   *  change the long-established dev-mode About layout. */
  if (
    !commitKnown &&
    BUILD_PACKAGE_VERSION &&
    BUILD_PACKAGE_VERSION !== "unknown"
  ) {
    const row = g("aboutVersionRow");
    if (row) {
      row.textContent = "Version: " + BUILD_PACKAGE_VERSION;
      row.classList.remove("9mm-pos-mgr-hidden");
    }
  }
  if (BUILD_RELEASE_TAG) {
    const row = g("aboutReleaseRow");
    if (row) {
      row.textContent = "Release: " + BUILD_RELEASE_TAG;
      row.classList.remove("9mm-pos-mgr-hidden");
    }
  }
  if (commitKnown) {
    const commitRow = g("aboutCommitRow");
    if (commitRow) commitRow.classList.remove("9mm-pos-mgr-hidden");
    const c = g("aboutCommit");
    if (c) c.textContent = BUILD_COMMIT;
    const dt = g("aboutCommitDate");
    if (dt && BUILD_COMMIT_DATE !== "unknown")
      dt.textContent = new Date(BUILD_COMMIT_DATE).toLocaleDateString();
  }
  const row = g("aboutUpdateRow");
  if (row) {
    row.dataset.commitDate = BUILD_COMMIT_DATE;
    row.dataset.packageVersion = BUILD_PACKAGE_VERSION || "";
  }
}
_populateAboutInfo();

const _REB_HELP =
  "LP Ranger is currently submitting transactions to rebalance this LP Position.";
const _REB_MANUAL =
  "Manually force a rebalance. Automatic rebalancing stays in effect.";
function _setBtn(el, disabled, title) {
  if (!el) return;
  el.disabled = disabled;
  el.title = title;
}
function _updateRebalanceButtons(d) {
  const on = !!d.rebalanceInProgress;
  const rb = g("rebalanceWithRangeBtn");
  /*-
   *  The Rebalance button's decision tree. The Manage button is not
   *  touched here: paintManageUI() (dashboard-manage-ui.js) owns it, and
   *  updateDashboardFromStatus paints it twice a poll while a position is
   *  on screen. Each branch below sets ONLY rb.
   */
  const active = posStore.getActive();
  if (!active) {
    _setBtn(rb, true, "Select a position first");
  } else if (isPositionClosed(active)) {
    _setBtn(
      rb,
      true,
      'Cannot Rebalance a closed position — click "Manage" to re-open.',
    );
  } else if (on) {
    _setBtn(rb, true, _REB_HELP);
  } else {
    _setBtn(rb, false, _REB_MANUAL);
  }
  updateMissionStatusBadge(d);
  updateGasStatusBadge(d);
  _updateCompoundButton(d, on);
}

export function resetHistoryFlag() {
  resetPopulateHistoryFlags();
  _configSynced = false;
  resetGlobalSynced();
}
export function resetPollingState() {
  _lastStatus = null;
  // No answer is kept, so none is on screen.
  forgetFreshAnswer();
  resetHistoryFlag();
  resetEventLogTrackers();
  resetSoundTrackers();
  _scanWasComplete = false;
  refreshCurDepositDisplay(0);
  const dd = g("lifetimeDepositDisplay");
  if (dd) dd.textContent = "\u2014";
  const dl = g("initialDepositLabel");
  if (dl) dl.textContent = "Edit Total Lifetime Deposit for This Pool";
}
function _resolveManagedTid(a, mp, states) {
  const { migrateTo } = _computeRebalanceFollow(a, mp, states);
  if (migrateTo !== null) {
    posStore.updateActiveTokenId(migrateTo);
    return migrateTo;
  }
  return String(a.tokenId);
}
/*- Mirror the OOR threshold into botConfig so range-visual + display
 *  code can read a single source.  Prefer the per-position server
 *  value when present (data.rebalanceOutOfRangeThresholdPercent);
 *  otherwise fall back to the shipped default populated by the
 *  /api/bot-config-defaults AJAX into _CONFIG_INPUT_DEFAULTS.  No
 *  literal fallback per feedback_one_literal_per_shipped_default —
 *  remains undefined until either source resolves. */
function _syncOorThreshold(data) {
  const perPos = data.rebalanceOutOfRangeThresholdPercent;
  if (typeof perPos === "number" && perPos > 0) {
    botConfig.oorThreshold = perPos;
    return;
  }
  if (botConfig.oorThreshold !== undefined) return;
  const def = configInputDefaults().rebalanceOutOfRangeThresholdPercent;
  if (typeof def === "number" && def > 0) botConfig.oorThreshold = def;
}

function _syncManagedAndGlobals(data) {
  if (data._managedPositions) {
    updateManagedPositions(data._managedPositions, data._allPositionStates);
    const a = posStore.getActive();
    if (a)
      updateManageBadge(
        data._managedPositions,
        _resolveManagedTid(a, data._managedPositions, data._allPositionStates),
        data.rebalanceInProgress,
      );
  }
  const _a = posStore.getActive();
  if (!_a || isPositionManaged(_a.tokenId)) updateILDebugData(data, posStore);
  if (data.withinThreshold !== undefined)
    botConfig.withinThreshold = data.withinThreshold;
  botConfig.oorSince = data.oorSince || null;
  botConfig.residualCleanupInProgress = !!data.residualCleanupInProgress;
  botConfig.pmName = data.positionManagerName;
  botConfig.errorLogPath = data.errorLogPath;
  if (data.compoundMinFeeUsd > 0)
    botConfig.compoundMinFee = data.compoundMinFeeUsd;
  if (data.compoundDefaultThresholdUsd > 0)
    botConfig.compoundDefaultThreshold = data.compoundDefaultThresholdUsd;
  _syncOorThreshold(data);
  /*- Per-poll so it retries on the "Manage on unmanaged position"
   *  flow.  Each sync inside `syncBotSettingsConfigInputs`, but
   *  `syncRangeOverride`, self-throttles internally against dirty
   *  inputs and the last-seen posKey — cadence rationale in
   *  `dashboard-data-range-width.js`'s file header. */
  syncBotSettingsConfigInputs(data);
}
const _LC = "color:#7df;background:#112;padding:1px 4px;border-radius:2px";
const _LW = "color:#ff0;background:#620;padding:1px 4px;border-radius:2px";
const _LO = "color:#0f0;background:#012;padding:1px 4px;border-radius:2px";
/**
 * While the figures on screen are stale, ask again for the answer that
 * makes them fresh, in case its request went unanswered or was never
 * sent: a closed position's history, an unmanaged one's details. The
 * details are never sent at a switch when the managed list kept from a
 * previous visit says the position is managed and this answer says it is
 * not. Neither is asked while one about the same position is out, nor the
 * details while the wallet is locked. An open managed position's answer
 * is this status answer itself, marked fresh once its figures are painted.
 */
function _askOwedAnswer() {
  const a = posStore.getActive();
  if (a === null || a === undefined || !isPositionDataStale()) return;
  if (isViewingClosedPos()) refetchClosedPosHistory();
  else if (!isPositionManaged(a.tokenId)) askDetailsIfOwed(a);
}

/**
 * The chart of a managed position in its pool, under Position Stats: read
 * again each time the bot has read the pool again (`poolState.readAt`),
 * and shown with the $usd prices the position's own figures use. Nothing
 * is asked until the bot has read the pool once.
 * @param {object} data  The status answer, flattened.
 */
function _showManagedPoolChart(data) {
  if (data.poolState === null || data.poolState === undefined) return;
  const prices = data.pnlSnapshot?.ilInputs;
  showPoolChart(posStore.getActive(), {
    readAt: data.poolState.readAt,
    price0: prices?.price0,
    price1: prices?.price1,
  });
}

function _applyManagedUpdates(data, managed) {
  if (!managed) return;
  syncActivePosition(data);
  _updatePositionTicks(data);
  _updateComposition(data);
  checkHodlBaselineDialog(data);
  _showManagedPoolChart(data);
}

function updateDashboardFromStatus(data) {
  _lastStatus = data;
  // Read for the position on screen, it replaces any other position's.
  noteStatusAnswerFor(posStore.getActive());
  /*-
   *  The first of a poll's Manage-UI paints; `_syncManagedAndGlobals`
   *  paints again below, once the managed list is updated, while a
   *  position is on screen. This one runs
   *  BEFORE any branch that may return early (the cross-wallet skip
   *  below, say), so the button follows the server every poll, even when
   *  the rest of the dashboard skips this one. Both read `isSyncComplete()`,
   *  which `_updateSyncBadge` sets further down, so that input is one
   *  poll behind the badge. It reads the state through the injected
   *  getLastStatus and posStore (dashboard-manage-ui.js), so `data` need
   *  not be threaded through.
   */
  paintManageUI();
  /*- Reload Current Position: reflect the active position's live
   *  rebalance/compound-in-progress flags so the button in Settings
   *  disables with a tooltip while either operation is running.  Same
   *  poll frequency as the Manage button — the two surfaces should
   *  always agree.  Cheap DOM read + write, safe even when the
   *  Settings popover is hidden. */
  paintReloadPositionButton();
  paintRescanPricesButton(getLastStatus());
  /*- Pool Details' token-decimals forms follow the Synced state in both
   *  directions; no-op unless the dialog is open and that state moved. */
  refreshDecimalsOverrideOnPoll();
  log.debug(
    "%c[lp-ranger] [poll] #%s hasPosData=%s stats=%s pool=%s",
    _LC,
    posStore.getActive()?.tokenId,
    data._hasPositionData,
    !!data.positionStats,
    !!data.poolState,
  );
  _syncManagedAndGlobals(data);
  // The route is the chain's, not a wallet's, so it is shown whoever's is loaded.
  _updateSwapSourcesBadge(data);
  logAllPositionEvents(data);
  refreshActivityCurrent(data._allPositionStates);
  /*- The "Current Pair Only" box follows the position on screen, which a
   *  switch to another pool changes. */
  applyActivityPairFilter();
  _updateBotStatus(data);
  _updateThrottleKpis(data);
  updateTriggerDisplay(data);
  const sw = data.walletAddress || data.wallet || "";
  if (
    sw &&
    (!wallet.address || wallet.address.toLowerCase() !== sw.toLowerCase())
  )
    return;
  syncGlobalConfig(data);
  _syncConfigFromServer(data);
  _syncAutoCompound(data);
  _syncRebCache(data);
  _updateSyncBadge(data);
  _updateRebalanceButtons(data);
  updateHistorySyncLabels(data);
  const _pl = _posLabel();
  populateRebalanceHistoryOnce(data, _pl);
  populateCompoundHistoryOnce(data, _pl, posStore.getActive()?.tokenId);
  updateHistoryFromStatus(data);
  _updatePriceMarker(data);
  _askOwedAnswer();
  if (isViewingClosedPos()) return;
  const _a2 = posStore.getActive();
  const _managed = _a2 && isPositionManaged(_a2.tokenId);
  if (!_managed && !data._hasPositionData) {
    log.debug("%c[lp-ranger] [skip] #%s no data yet", _LW, _a2?.tokenId);
    return;
  }
  log.debug(
    "%c[lp-ranger] [update] #%s managed=%s comp=%s",
    _LO,
    _a2?.tokenId,
    _managed,
    data.positionStats?.compositionRatio,
  );
  _updateLifetimeKpis(data);
  _updatePosStatus(data, _scanWasComplete);
  _updateKpis(data);
  _applyManagedUpdates(data, _managed);
  reapplyPrivacyBlur();
  clearDirtyInputs();
  // An open managed position's figures are this answer's, now painted.
  if (_managed && data._hasPositionData) markPositionDataFresh(_a2);
}
import {
  _computeSyncStatus,
  _computeRebalanceFollow,
} from "./dashboard-sync-decisions.js";
import { initDataPoll, pollNow } from "./dashboard-data-poll.js";
import { announceRefill } from "./dashboard-config-save.js";

/**
 * Each status answer: a tab left on a wallet the server no longer holds
 * reloads and does nothing more with it (dashboard-wallet-change.js).
 * Any other tab first shows the server's refusal to start, if it carries
 * one (dashboard-start-refusal.js). Then it shows the answer, read before
 * the rest, so what follows decides on it: the wallet shown unlocked once
 * the server holds its key, should the tab still show it locked
 * (dashboard-wallet.js); Clear Wallet and the Import Wallet buttons held
 * to the answer's `clearWalletRefusal` and `importWalletRefusal`
 * (dashboard-wallet-import.js, dashboard-import-buttons.js); and, once
 * the wallet is unlocked, the
 * details request a locked page held back, sent only now that an answer
 * says whether the bot manages the position (dashboard-unmanaged.js).
 * @param {object} data  The status answer, flattened.
 */
function _statusAnswered(data) {
  if (reloadIfOnPriorWallet(data, wallet.address)) return;
  showStartRefusal(data.startRefusal);
  updateDashboardFromStatus(data);
  showUnlockedIfServerIs(data.walletUnlocked, data.walletAddress);
  paintClearWalletButton(data.clearWalletRefusal);
  paintImportButtons(data.importWalletRefusal);
  if (isWalletUnlocked()) flushPendingUnmanagedFetch();
}

initDataPoll(_statusAnswered);

/**
 * Ask the server about the position on screen and fill the Bot Settings
 * boxes from its answer, as when the position came on screen; a box
 * still being edited keeps its text. Announced to
 * dashboard-config-save.js, which empties a box whose value the server
 * refused and has it filled this way.
 *
 * @returns {Promise<void>}  Settled once the answer is applied; at once,
 *   with nothing applied yet, when a status poll is already out, whose
 *   answer then fills the boxes; with nothing applied when the request
 *   gets no answer.
 */
function _refillFromServer() {
  _configSynced = false;
  resetGlobalSynced();
  return pollNow();
}
announceRefill(_refillFromServer);
