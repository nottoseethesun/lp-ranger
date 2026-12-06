/**
 * @file dashboard-populate-history.js
 * @description Populates the Activity Log with historical events on cold
 *   load.  Two entrypoints, one per event type, both share the same
 *   shape: fire once per position-view, sorted ascending, gated on a
 *   server-side scan-complete flag when the position is running
 *   (`rebalanceScanComplete` for rebalances, `lifetimeScanComplete` for
 *   compounds).  A managed position's pass also waits for its second data
 *   load (`canDrawPositionEntries`, `dashboard-activity-figures.js`), the
 *   answer that carries its pool key: as the server starts a position,
 *   its loop is not yet running, so the scan gate alone would let the
 *   pass draw entries that no pool key files.
 *
 *   `populateRebalanceHistoryOnce`  — iterates `data.rebalanceEvents[]`.
 *   `populateCompoundHistoryOnce`   — iterates `data.compoundHistory[]`.
 *
 *   Position switch / wallet switch / hard-reset flows call
 *   `resetPopulateHistoryFlags()` (wired via `resetHistoryFlag()` in
 *   `dashboard-data.js`) so each newly-viewed position gets a fresh
 *   populate pass on its own cold load. So does the end of each scan of
 *   the position on screen (`_onScanFinished`, `dashboard-data.js`),
 *   once the log has taken that position's entries off: the pass then
 *   draws them again from the records the scan left, so an amount, a
 *   mark or a figure the scan changed shows without a page reload.
 *
 *   Each Rebalance entry reads as `formatRebalanceEntry` words it
 *   (`dashboard-rebalance-log.js`), what started it included, the same
 *   as the live check's.
 *
 *   The pass draws only the position on screen, so each entry is filed
 *   under that position's pool: the pool key its status names, or, for a
 *   status that names none, as an unmanaged position's does when the
 *   browser's rebalance cache gives it entries, the pool on screen
 *   (`_filedUnder`). The Activity Log's "Current Pair Only" box shows
 *   entries by it (`dashboard-activity-filter.js`).
 *
 *   Extracted from `dashboard-data.js` for line-count compliance.
 */

import { act, ACT_ICONS } from "./dashboard-helpers.js";
import { formatCompoundHistoryEntry } from "./dashboard-compound-log.js";
import { formatRebalanceEntry } from "./dashboard-rebalance-log.js";
import {
  rebalanceFigures,
  compoundFigures,
  canDrawPositionEntries,
} from "./dashboard-activity-figures.js";
import { activityPoolInView } from "./dashboard-activity-filter.js";

let _rebalanceHistoryPopulated = false;
let _compoundHistoryPopulated = false;

/**
 * The state the pass's entries are drawn and filed with: the position's
 * own, with the pool on screen as its pool key when it names none.
 * @param {object} data  Flattened `/api/status` response for the active
 *   position.
 * @returns {object}
 */
function _filedUnder(data) {
  if (typeof data.poolKey === "string" && data.poolKey !== "") return data;
  const pool = activityPoolInView();
  return pool === null ? data : { ...data, poolKey: pool };
}

/** Reset both latches — called on position-switch and wallet-switch. */
export function resetPopulateHistoryFlags() {
  _rebalanceHistoryPopulated = false;
  _compoundHistoryPopulated = false;
}

/**
 * Populate historical rebalance rows into the Activity Log.
 * One-shot per viewed position (latch = `_rebalanceHistoryPopulated`).
 *
 * @param {object} data      Flattened `/api/status` response for the
 *                           active position.
 * @param {string} [posLabel] Position-context label (from
 *                           `_posLabel()`).  Appended as a "\n"-prefixed
 *                           suffix in each Activity Log row.
 */
export function populateRebalanceHistoryOnce(data, posLabel) {
  if (_rebalanceHistoryPopulated || !data.rebalanceEvents?.length) return;
  if (!canDrawPositionEntries(data)) return;
  if (data.running && data.rebalanceScanComplete !== true) return;
  _rebalanceHistoryPopulated = true;
  const ctx = posLabel ? "\n" + posLabel : "";
  const st = _filedUnder(data);
  const _s = [...data.rebalanceEvents].sort(
    (a, b) => a.timestamp - b.timestamp,
  );
  for (const ev of _s) {
    const { when, detail } = formatRebalanceEntry(ev, ctx);
    act(
      ACT_ICONS.lasso,
      "fee",
      "Rebalance",
      detail,
      when,
      ev.txHash,
      rebalanceFigures(ev, st),
    );
  }
}

/**
 * Populate historical compound rows into the Activity Log.
 * One-shot per viewed position (latch = `_compoundHistoryPopulated`).
 * Shaped like `populateRebalanceHistoryOnce`, with three differences: a
 * running position waits for `lifetimeScanComplete`, an entry
 * `formatCompoundHistoryEntry` cannot word is skipped, and an entry with
 * no `tokenId` takes `fallbackTokenId`.
 *
 * @param {object} data              Flattened `/api/status` response.
 * @param {string} [posLabel]        Position-context label.
 * @param {string|number} [fallbackTokenId]  Used when an event lacks its
 *                                   own `tokenId`.
 */
export function populateCompoundHistoryOnce(data, posLabel, fallbackTokenId) {
  if (_compoundHistoryPopulated || !data.compoundHistory?.length) return;
  if (!canDrawPositionEntries(data)) return;
  if (data.running && data.lifetimeScanComplete !== true) return;
  _compoundHistoryPopulated = true;
  const ctx = posLabel ? "\n" + posLabel : "";
  const st = _filedUnder(data);
  const _s = [...data.compoundHistory].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
  for (const ev of _s) {
    const entry = formatCompoundHistoryEntry(ev, ctx, fallbackTokenId);
    if (!entry) continue;
    act(
      ACT_ICONS.acorn,
      entry.type,
      entry.title,
      entry.detail,
      entry.when,
      entry.txHash,
      compoundFigures(ev, st),
    );
  }
}
