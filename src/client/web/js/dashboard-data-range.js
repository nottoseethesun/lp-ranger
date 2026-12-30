/**
 * @file dashboard-data-range.js
 * @description The bar of a position's price range: the position's range
 *   on a track with a handle at each end, the two rebalance triggers, the
 *   current price's line, the three prices (the current one over the bar,
 *   the two ends' under it) and the two percents below.
 *
 *   This module says where along the bar each mark is, as a percent of
 *   the bar's width. The marks on the bar itself are put there directly.
 *   The three prices are text, which must stay inside the bar and clear
 *   of each other at any width, so their percents go to the stylesheet as
 *   properties of the bar (`--range-low`, `--range-high`,
 *   `--range-price`), with the two triggers' (`--range-trigger-low`,
 *   `--range-trigger-high`), and its rules place each price from them
 *   (9mm-pos-mgr.css, Range Visual).
 *
 *   Each price shows to two decimal places, and in full in its hover
 *   text, with what it is in. That text also shows at a click
 *   (dashboard-range-hint.js), which is told of each one written here.
 */
import { g, botConfig, fmtNum, isFullRange } from "./dashboard-helpers.js";
import { posStore } from "./dashboard-positions-store.js";
import { rangeUnitText } from "./dashboard-token-logos.js";
import {
  rangeHintTextChanged,
  rangeHintPartsHidden,
} from "./dashboard-range-hint.js";

/*-
 *  The place of the figure inside each of the range bar's three labels:
 *  the current price's, the lower end's and the upper end's. Beside it,
 *  the label says what the price is in, which is painted for the position
 *  on screen (`paintRangeUnits`, dashboard-token-logos.js).
 */
const _FIGURE_OF = { pmlabel: "pmPrice", rlL: "rlLPrice", rlR: "rlRPrice" };

/** What a full-range position has no use for: its ends and its triggers. */
const _NOT_ON_FULL_RANGE = ["rlL", "rlR", "rangeLnL", "rangeLnR"];

/** A price below this would show as one digit, or none, in two decimals. */
const _SMALL_PRICE = 0.1;

/** A price from here up is too long to read with every digit. */
const _HUGE_PRICE = 1e12;

/**
 * A price as the range bar shows it: to two decimal places. Two decimal
 * places would leave a price under a tenth with one digit or none, so it
 * keeps its first two digits that are not zero instead, as 0.0046; a
 * price of a trillion or more is written with an exponent, as 1.23e+12.
 * @param {number} price
 * @returns {string}
 */
export function rangeBarFigure(price) {
  if (price >= _HUGE_PRICE) return price.toExponential(2);
  if (price > 0 && price < _SMALL_PRICE) return price.toPrecision(2);
  return price.toFixed(2);
}

/**
 * Show a price in one of the range bar's three labels: the figure to two
 * decimal places and, in the label's hover text, the price in full with
 * what it is in, as "0.6387547 WPLS / PLSX".
 * @param {"pmlabel"|"rlL"|"rlR"} id  The label's id.
 * @param {number} price
 * @param {object|null} position  The position the price is of, as the
 *   store holds it.
 */
export function showRangePrice(id, price, position) {
  const label = g(id),
    figure = g(_FIGURE_OF[id]);
  if (!label || !figure) return;
  figure.textContent = rangeBarFigure(price);
  label.title = price.toString() + " " + rangeUnitText(position);
  rangeHintTextChanged(id);
}

/**
 * Put the current price's line at a place along the bar, tell the
 * stylesheet the place for the price's figure, and show both. Neither
 * shows before there is a price.
 * @param {HTMLElement|null} rv  The range bar.
 * @param {string} at  The place, as a percent of the bar's width.
 */
function _placePrice(rv, at) {
  if (!(botConfig.price > 0)) return;
  const pm = g("pm"),
    label = g("pmlabel");
  if (rv) rv.style.setProperty("--range-price", at);
  if (pm) {
    pm.style.left = at;
    pm.style.visibility = "visible";
  }
  if (label) label.style.visibility = "visible";
}

function _showFullRange() {
  const _h = (id) => {
    const e = g(id);
    if (e) e.style.display = "none";
  };
  const ra = g("rangeActive");
  if (ra) {
    ra.style.left = "2%";
    ra.style.width = "96%";
  }
  _h("hl");
  _h("hr");
  _h("rangeStartLabel");
  _h("rangeEndLabel");
  _NOT_ON_FULL_RANGE.forEach(_h);
  rangeHintPartsHidden(_NOT_ON_FULL_RANGE);
  const rv = document.querySelector(".range-visual");
  if (rv) rv.style.marginBottom = "0";
  const fr = g("fullRangeLabels");
  if (fr) fr.hidden = false;
  _placePrice(rv, "50%");
  showRangePrice("pmlabel", botConfig.price, posStore.getActive());
  ["rangePctLower", "rangePctUpper"].forEach((id) => {
    const e = g(id);
    if (e) e.textContent = "Full range";
  });
}

/** Position range bar, handles, price marker. */
export function positionRangeVisual() {
  const lo = botConfig.lower,
    hi = botConfig.upper;
  if (!lo || !hi || lo >= hi) return;
  if (isFullRange(lo, hi)) {
    _showFullRange();
    return;
  }
  ["hl", "hr", "rangeLnL", "rangeLnR", "rlL", "rlR"].forEach((id) => {
    const e = g(id);
    if (e) {
      e.style.display = "";
      e.style.visibility = "";
      e.style.transform = "";
    }
  });
  ["rangeStartLabel", "rangeEndLabel"].forEach((id) => {
    const e = g(id);
    if (e) {
      e.style.display = "none";
      if (e.hidden !== undefined) e.hidden = true;
    }
  });
  /*-
   *  The row of a full-range position's "0" and "∞" is hidden by its
   *  attribute alone, which is all `_showFullRange` takes off to show it.
   */
  const fullRangeRow = g("fullRangeLabels");
  if (fullRangeRow) fullRangeRow.hidden = true;
  const rv = document.querySelector(".range-visual");
  if (rv) rv.style.marginBottom = "";
  /*- No literal fallback per feedback_one_literal_per_shipped_default:
   *  the shipped default for `rebalanceOutOfRangeThresholdPercent` lives
   *  only in bot-config-defaults.json.  If the AJAX-populated value
   *  hasn't arrived yet, skip the threshold-preview lines — the rest
   *  of the bar still renders. */
  if (botConfig.oorThreshold === undefined) return;
  const threshPct = botConfig.oorThreshold / 100;
  const rangeSpan = hi - lo;
  const previewLo = lo - rangeSpan * threshPct;
  const previewHi = hi + rangeSpan * threshPct;
  const pad = rangeSpan * Math.max(0.6, threshPct * 1.5);
  const vMin = Math.max(0, lo - pad),
    vMax = hi + pad,
    vSpan = vMax - vMin;
  const pct = (p) => (((p - vMin) / vSpan) * 100).toFixed(2) + "%";
  const ra = g("rangeActive");
  if (ra) {
    ra.style.left = pct(lo);
    ra.style.width = (((hi - lo) / vSpan) * 100).toFixed(2) + "%";
  }
  const hl = g("hl"),
    hr = g("hr");
  if (hl) hl.style.left = pct(lo);
  if (hr) hr.style.left = pct(hi);
  if (rv) {
    rv.style.setProperty("--range-low", pct(lo));
    rv.style.setProperty("--range-high", pct(hi));
    rv.style.setProperty("--range-trigger-low", pct(previewLo));
    rv.style.setProperty("--range-trigger-high", pct(previewHi));
  }
  const active = posStore.getActive();
  showRangePrice("rlL", lo, active);
  showRangePrice("rlR", hi, active);
  _placePrice(rv, pct(botConfig.price));
  const lnL = g("rangeLnL"),
    lnR = g("rangeLnR"),
    unit = rangeUnitText(active);
  if (lnL) {
    lnL.style.left = pct(previewLo);
    lnL.title =
      "Rebalance trigger: " +
      fmtNum(previewLo) +
      " " +
      unit +
      " (" +
      botConfig.oorThreshold +
      "% of the range's width below its lower bound)";
    rangeHintTextChanged("rangeLnL");
  }
  if (lnR) {
    lnR.style.left = pct(previewHi);
    lnR.title =
      "Rebalance trigger: " +
      fmtNum(previewHi) +
      " " +
      unit +
      " (" +
      botConfig.oorThreshold +
      "% of the range's width above its upper bound)";
    rangeHintTextChanged("rangeLnR");
  }
}

/** Update the range percentage labels below the visual bar. */
export function updateRangePctLabels(price, lower, upper) {
  const lo = g("rangePctLower"),
    hi = g("rangePctUpper");
  if (!lo || !hi || !price || price <= 0) return;
  if (isFullRange(lower, upper)) {
    lo.textContent = "Full range";
    hi.textContent = "Full range";
    return;
  }
  const loPct = ((lower - price) / price) * 100,
    hiPct = ((upper - price) / price) * 100;
  lo.textContent = loPct.toFixed(3) + "% below price";
  lo.title = loPct.toString() + "%";
  hi.textContent = "+" + hiPct.toFixed(3) + "% above price";
  hi.title = "+" + hiPct.toString() + "%";
}
