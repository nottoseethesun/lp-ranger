/**
 * @file dashboard-activity-filter.js
 * @description
 * The Activity Log's "Current Pair Only" box, in its title row beside the
 * circle-i. Ticked, the log shows only the Rebalance and Compound entries
 * of the pair of the position on screen: its two coins and its fee tier,
 * across its whole chain of positions, so the losses its rebalances took
 * and the gains its compounds made can be read together. Every other
 * entry hides: another pair's, one about no pair (such as Dashboard
 * Ready), and one about the pair that is no rebalance or compound (such
 * as a switch to one of its positions). Unticked, the log shows every
 * entry.
 *
 * An entry's pair is the pool the log filed it under to keep its figures
 * up to date (`activityEntriesOfPool`, dashboard-activity-figures.js). The
 * pool of the position on screen comes from the entry point
 * (`injectActivityPoolInView`, dashboard-init.js): `act()`
 * (dashboard-helpers.js) loads this module, and the position store loads
 * `act()`, so this module cannot load the store itself. Whether the box
 * is ticked is kept here, and in the browser, so a reload shows the log
 * as it was left.
 *
 * `act()` hides a new entry as it draws it (`activityPairFilterHides`),
 * and each status answer shows and hides the whole log again
 * (`applyActivityPairFilter`, dashboard-data.js), so it follows a switch
 * to a position in another pool. A hidden entry stays in the log and
 * counts toward its cap (`activityLogMaxEntries`). While the box is
 * ticked, the cap trims the oldest entry of another pair first
 * (`activityEntryToTrim`), so the pair on screen keeps its history; its
 * own oldest entry goes only when no other is left.
 */

import { activityEntriesOfPool } from "./dashboard-activity-figures.js";

/** The browser's key for whether the box is ticked: "1" or "0". */
const _LS_KEY = "9mm_activity_pair_only";

/** Whether the box is ticked. */
let _pairOnly = false;

/** The pool key of the position on screen, or null, from the entry point. */
let _poolInView = () => null;

/**
 * Give the filter the pool of the position on screen.
 * @param {() => (string|null)} poolInView  The pool key of the position
 *   on screen (`_poolKeyOf`, dashboard-manage-ui.js), or null when there
 *   is none or its pool is not known yet.
 */
export function injectActivityPoolInView(poolInView) {
  _poolInView = poolInView;
}

/**
 * The pool key of the position on screen, or null.
 * @returns {string|null}
 */
export function activityPoolInView() {
  const key = _poolInView();
  return typeof key === "string" && key !== "" ? key : null;
}

/** The entries the box leaves in view while ticked. */
function _shown() {
  return activityEntriesOfPool(activityPoolInView());
}

/**
 * Whether the box hides an entry: it is ticked, and the entry is no
 * Rebalance or Compound entry of the pair on screen.
 * @param {Element} entryEl  An entry of the log.
 * @returns {boolean}
 */
export function activityPairFilterHides(entryEl) {
  return _pairOnly && !_shown().has(entryEl);
}

/**
 * Show and hide every entry of the log as the box says.
 */
export function applyActivityPairFilter() {
  const list = document.getElementById("actList");
  if (list === null) return;
  const shown = _pairOnly ? _shown() : null;
  for (const el of list.children) el.hidden = shown !== null && !shown.has(el);
}

/**
 * The entry the log's cap trims next: its oldest, but while the box is
 * ticked the oldest of another pair, and the pair on screen's own oldest
 * only when no other is left.
 * @param {Element} list  The log.
 * @returns {Element}  An entry of it; the log holds one at least.
 */
export function activityEntryToTrim(list) {
  if (!_pairOnly) return list.lastElementChild;
  const shown = _shown();
  for (
    let el = list.lastElementChild;
    el !== null;
    el = el.previousElementSibling
  )
    if (!shown.has(el)) return el;
  return list.lastElementChild;
}

/** Tick or untick the box: keep the choice, and show the log to match. */
function _setPairOnly(on) {
  _pairOnly = on;
  try {
    localStorage.setItem(_LS_KEY, on ? "1" : "0");
  } catch {
    /* The browser keeps no storage; the choice lasts until a reload. */
  }
  applyActivityPairFilter();
}

/**
 * Bind the box's change handler.
 */
export function bindActivityPairFilter() {
  const box = document.getElementById("actPairOnly");
  if (box !== null)
    box.addEventListener("change", (e) => _setPairOnly(e.target.checked));
}

/**
 * Tick the box as it was left, from the browser, and show the log to
 * match. Unticked when the browser holds no choice.
 */
export function restoreActivityPairFilter() {
  let stored = null;
  try {
    stored = localStorage.getItem(_LS_KEY);
  } catch {
    /* The browser keeps no storage; the box starts unticked. */
  }
  _pairOnly = stored === "1";
  const box = document.getElementById("actPairOnly");
  if (box !== null) box.checked = _pairOnly;
  applyActivityPairFilter();
}
