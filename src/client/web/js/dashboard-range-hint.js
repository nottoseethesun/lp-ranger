/**
 * @file dashboard-range-hint.js
 * @description The hover texts on the bar of a position's price range,
 *   at a click or a tap: a touch screen has no hover.
 *
 *   Five parts of the bar carry a hover text, each in its `title`: the
 *   current price's figure and the two ends' figures, whose texts are
 *   the price in full, and the two rebalance triggers, whose texts say
 *   where each is. Each of the five is a button. A click on one shows its
 *   text on a small card by it; so does Enter or the space bar, with the
 *   button holding the keyboard. The card closes at a second click on the
 *   same part, at its own close button, at Escape and at a click anywhere
 *   else. A click on another part moves the card to that one.
 *
 *   The card shows the part's own `title`, so the click and the hover
 *   say the same thing. dashboard-data-range.js writes those titles and
 *   tells this module when it has written one anew
 *   (`rangeHintTextChanged`), so an open card follows the figures as they
 *   come in, and when it has taken parts off the bar
 *   (`rangeHintPartsHidden`), as it does for a full-range position, which
 *   closes a card about one of them.
 *
 *   The card's place is the stylesheet's work: this module only names the
 *   part the card is about (`data-about`), and the rules in
 *   9mm-pos-mgr.css put the card by that part from the same percents
 *   that place the part itself.
 */

import { g } from "./dashboard-helpers.js";

/** The ids of the five parts of the bar that carry a hover text. */
export const RANGE_HINT_PARTS = Object.freeze([
  "pmlabel",
  "rlL",
  "rlR",
  "rangeLnL",
  "rangeLnR",
]);

/*-
 *  The part the card is about, by its id, or null while the card is
 *  closed.
 */
let _about = null;

/** Close the card. */
export function closeRangeHint() {
  _about = null;
  g("rangeHint").hidden = true;
}

/**
 * Show a part's hover text on the card, by that part. A part with no
 * hover text, as before any position is on the bar, shows nothing.
 *
 * @param {string} id  The part's id.
 */
function _show(id) {
  const text = g(id).title;
  if (text === "") {
    closeRangeHint();
    return;
  }
  const hint = g("rangeHint");
  g("rangeHintText").textContent = text;
  hint.dataset.about = id;
  hint.hidden = false;
  _about = id;
}

/**
 * A part's hover text was written anew: a card that is showing that
 * part's text shows it as it now is.
 *
 * @param {string} id  The part's id.
 */
export function rangeHintTextChanged(id) {
  if (_about === id) _show(id);
}

/**
 * Parts were taken off the bar: a card about one of them closes.
 *
 * @param {string[]} ids  The ids of the parts no longer shown.
 */
export function rangeHintPartsHidden(ids) {
  if (_about !== null && ids.includes(_about)) closeRangeHint();
}

/** A click or a tap on a part: show its text, or close a card showing it. */
function _onPart(event) {
  const id = event.currentTarget.id;
  if (_about === id) closeRangeHint();
  else _show(id);
}

/**
 * Close the card at the reader's own word, its close button or Escape,
 * and leave the keyboard with the part it was about: the close button
 * may have held the keyboard, and it is hidden with the card. The page
 * is not scrolled to the part, which the reader was just at.
 */
function _dismiss() {
  if (_about === null) return;
  const part = g(_about);
  closeRangeHint();
  part.focus({ preventScroll: true });
}

/** A click anywhere: one outside the card and the five parts closes it. */
function _onClickAnywhere(event) {
  if (_about === null) return;
  if (g("rangeHint").contains(event.target)) return;
  if (RANGE_HINT_PARTS.some((id) => g(id).contains(event.target))) return;
  closeRangeHint();
}

/** A key pressed anywhere: Escape closes an open card. */
function _onKey(event) {
  if (event.key === "Escape") _dismiss();
}

/**
 * Have the five parts, the card's close button and the page answer.
 * Called once, as the dashboard starts.
 */
export function bindRangeHint() {
  for (const id of RANGE_HINT_PARTS) g(id).addEventListener("click", _onPart);
  g("rangeHintClose").addEventListener("click", _dismiss);
  document.addEventListener("click", _onClickAnywhere);
  document.addEventListener("keydown", _onKey);
}
