/**
 * @file dashboard-pool-chart-details.js
 * @description The details of one bar of the chart under Position Stats,
 *   Your Position in the Entire Pool: which bar they are about, and what
 *   they say.
 *
 *   The whole height of the plot over a bar answers for it, so a bar too
 *   low to point at is as easy to pick as the highest. Pointing at a bar
 *   shows its details for as long as the pointer is there. A click or a
 *   tap keeps them, on that bar, until another bar is clicked, the same
 *   one is clicked again, the card's close button is clicked or Escape is
 *   pressed, which is how a touch screen reads a bar. With the plot
 *   holding the keyboard, the left and right arrow keys step from bar to
 *   bar, starting at the bar the current price is in, and Home and End go
 *   to the first and the last.
 *
 *   The close button, at the card's top right, shows only on details
 *   that are kept: details that follow the pointer move away as the
 *   pointer goes for it, and close by themselves when the pointer leaves.
 *
 *   The details are the bar's ticks and prices, the entire pool's coins
 *   in that tick with their $usd worth and their percent of the pool, and
 *   the position's own coins there with their $usd worth and their
 *   percent of the tick, or that it has none. A bar standing for several
 *   ticks shows its fullest and says so. The percents are worked out from
 *   the coins at the pool's own price, so they show whether or not the
 *   two coins have a $usd price; the $usd figures show a dash without
 *   one. The position's own amounts carry the marks Privacy Mode blurs.
 *
 *   The details are text in a card over the plot, beside the bar on the
 *   side with more room; on a narrow page the stylesheet puts the card
 *   under the plot instead. The card is announced as it changes, so the
 *   arrow keys read the chart out.
 *
 *   The chart itself is dashboard-pool-chart.js's, which hands this
 *   module a way to ask what is drawn (`bindBarDetails`). When it draws
 *   the chart again, for another width or from another reading of the
 *   pool, the details stay on their tick, with its figures as they now
 *   are (`refreshBarDetails`).
 */

import { g, fmtNum } from "./dashboard-helpers.js";
import { _fmtUsd } from "./dashboard-fmt-usd.js";
import { reapplyPrivacyBlur } from "./dashboard-events-manage.js";
import { coinsToUsd, isPositiveNumber } from "../../../lib/coin-value.js";

const DASH = "\u2014";

/*-
 *  The bar the details are about: `index`, its place among the bars
 *  drawn; `tick`, the first tick of the bar they show, by which that bar
 *  is found again once the chart is drawn anew; `kept`, whether a click
 *  or a key is keeping the details there. Null while no details show.
 */
let _selected = null;

/** Asks dashboard-pool-chart.js what is drawn; set by `bindBarDetails`. */
let _drawnNow = () => null;

/**
 * A percent in words: two decimals, and "less than 0.01%" for a part too
 * small to show in two.
 *
 * @param {number} part
 * @param {number} whole
 * @returns {string}  A dash when there is no whole to be a part of.
 */
function _percentOf(part, whole) {
  if (!isPositiveNumber(whole)) return DASH;
  const pct = (part / whole) * 100;
  if (pct > 0 && pct < 0.01) return "less than 0.01%";
  return pct.toFixed(2) + "%";
}

/** What coins are worth in $usd, or a dash while a coin has no price. */
function _usdOf(coins, prices) {
  if (!isPositiveNumber(prices.price0) || !isPositiveNumber(prices.price1))
    return DASH;
  return _fmtUsd(coinsToUsd(coins, prices.price0, prices.price1));
}

/** Set the text of one of the card's elements. */
function _text(id, text) {
  g(id).textContent = text;
}

/**
 * Write a bar's details into the card.
 *
 * @param {{bar: object, ticks: number}} drawn  The bar as drawn
 *   (`layoutPoolChart`, dashboard-pool-chart-draw.js).
 * @param {{answer: object, names: object, prices: object}} view  The
 *   chart on screen: the bot's answer, the two coins' names and their
 *   $usd prices.
 */
function _write(drawn, view) {
  const { bar, ticks } = drawn;
  const { answer, names, prices } = view;
  const worthOf = (coins) => coinsToUsd(coins, answer.price, 1);
  _text("poolChartDetTicks", `Ticks ${bar.tickLower} to ${bar.tickUpper}`);
  g("poolChartDetGrouped").hidden = ticks <= 1;
  _text(
    "poolChartDetGrouped",
    `The fullest of the ${ticks} ticks this bar stands for`,
  );
  _text(
    "poolChartDetPrice",
    `${fmtNum(bar.priceLower)} to ${fmtNum(bar.priceUpper)} ` +
      `${names.t1} per ${names.t0}`,
  );
  _text("poolChartDetPool0", `${fmtNum(bar.pool.amount0)} ${names.t0}`);
  _text("poolChartDetPool1", `${fmtNum(bar.pool.amount1)} ${names.t1}`);
  _text("poolChartDetPoolUsd", _usdOf(bar.pool, prices));
  _text(
    "poolChartDetPoolPct",
    _percentOf(worthOf(bar.pool), worthOf(answer.poolCoins)),
  );
  const none = bar.own === null;
  g("poolChartDetOwnNone").hidden = !none;
  g("poolChartDetOwn").hidden = none;
  if (none) return;
  _text("poolChartDetOwn0", `${fmtNum(bar.own.amount0)} ${names.t0}`);
  _text("poolChartDetOwn1", `${fmtNum(bar.own.amount1)} ${names.t1}`);
  _text("poolChartDetOwnUsd", _usdOf(bar.own, prices));
  _text("poolChartDetOwnPct", _percentOf(worthOf(bar.own), worthOf(bar.pool)));
}

/**
 * Show the details of one bar: mark the bar, fill the card and put it
 * beside the bar, on the side with more room. The card's close button
 * shows when the details are kept.
 *
 * @param {number} index  The bar's place among those drawn.
 * @param {boolean} kept  Whether the details stay when the pointer
 *   leaves.
 * @param {{layout: object, view: object}} now  What is drawn.
 */
function _show(index, kept, now) {
  const drawn = now.layout.bars[index];
  const middle = (drawn.left + drawn.right) / 2;
  const mark = g("poolChartMark");
  mark.setAttribute("x", drawn.left);
  mark.setAttribute("y", 0);
  mark.setAttribute("width", Math.max(1, drawn.right - drawn.left));
  mark.setAttribute("height", now.layout.plotHeight);
  _write(drawn, now.view);
  const card = g("poolChartDetails");
  card.dataset.side = middle < now.layout.width / 2 ? "after" : "before";
  card.style.left = (middle / now.layout.width) * 100 + "%";
  card.hidden = false;
  g("poolChartDetClose").hidden = !kept;
  _selected = { index, tick: drawn.bar.fromTick, kept };
  reapplyPrivacyBlur();
}

/**
 * Close the details: no bar is marked, and the card is hidden.
 * dashboard-pool-chart.js calls it whenever it takes the chart off the
 * page.
 */
export function closeBarDetails() {
  _selected = null;
  const mark = g("poolChartMark");
  mark.setAttribute("width", 0);
  mark.setAttribute("height", 0);
  g("poolChartDetails").hidden = true;
}

/**
 * Close the details at the reader's own word, the card's close button or
 * Escape, and leave the keyboard with the plot. The close button may have
 * held the keyboard, and it is hidden with the card. The page is not
 * scrolled to the plot, which the reader was just at.
 */
function _dismiss() {
  closeBarDetails();
  g("poolChartPlot").focus({ preventScroll: true });
}

/**
 * The chart was drawn again, for another width or from another reading
 * of the pool, so its bars are others. The details go to the bar that now
 * stands for the tick they were about, with its figures as they now are,
 * and close when no bar does.
 */
export function refreshBarDetails() {
  const now = _drawnNow();
  if (_selected === null || now === null) {
    closeBarDetails();
    return;
  }
  const { tick, kept } = _selected;
  const index = now.layout.bars.findIndex(
    (drawn) => drawn.fromTick <= tick && tick < drawn.toTick,
  );
  if (index === -1) closeBarDetails();
  else _show(index, kept, now);
}

/**
 * The bar under a place across the drawing: the last one starting at or
 * before it.
 *
 * @param {object[]} bars  The bars drawn, left to right.
 * @param {number} x  Pixels from the drawing's left side.
 * @returns {number}  The bar's place among them.
 */
export function barAt(bars, x) {
  let low = 0;
  let high = bars.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (bars[mid].left <= x) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * The bar a pointer is over, or null when it is not over the plot's
 * bars: beside the drawing, or down among the prices.
 *
 * @param {PointerEvent|MouseEvent} event
 * @param {{layout: object}} now  What is drawn.
 * @returns {number|null}
 */
function _barUnder(event, now) {
  const box = g("poolChartSvg").getBoundingClientRect();
  const x = event.clientX - box.left;
  const y = event.clientY - box.top;
  if (x < 0 || x > now.layout.width || y < 0 || y > now.layout.plotHeight)
    return null;
  return barAt(now.layout.bars, x);
}

/** The pointer moved over the plot: its bar's details, unless one is kept. */
function _onMove(event) {
  const now = _drawnNow();
  if (now === null || (_selected !== null && _selected.kept)) return;
  const index = _barUnder(event, now);
  if (index === null) closeBarDetails();
  else if (_selected === null || _selected.index !== index)
    _show(index, false, now);
}

/** The pointer left the plot: details that were not kept close. */
function _onLeave() {
  if (_selected !== null && !_selected.kept) closeBarDetails();
}

/**
 * A click or a tap: keep the details on that bar, or let go of them when
 * it is the bar they are kept on already.
 */
function _onClick(event) {
  const now = _drawnNow();
  if (now === null) return;
  const index = _barUnder(event, now);
  if (index === null) return;
  const same =
    _selected !== null && _selected.kept && _selected.index === index;
  if (same) closeBarDetails();
  else _show(index, true, now);
}

/**
 * A click or a tap on the card's close button. The click goes no further:
 * the button is over the plot, which answers a click by keeping the
 * details of the bar under it.
 */
function _onClose(event) {
  event.stopPropagation();
  _dismiss();
}

/**
 * The bar a key goes to from the one selected: a step left or right, the
 * first or the last. With none selected, a step starts at the bar the
 * current price is in.
 *
 * @param {string} key  The key pressed.
 * @param {object} layout  What is drawn.
 * @returns {number|null}  Null for a key that moves nowhere.
 */
function _barForKey(key, layout) {
  const last = layout.bars.length - 1;
  const from =
    _selected === null ? barAt(layout.bars, layout.priceX) : _selected.index;
  if (key === "Home") return 0;
  if (key === "End") return last;
  if (_selected === null && (key === "ArrowLeft" || key === "ArrowRight"))
    return from;
  if (key === "ArrowLeft") return Math.max(0, from - 1);
  if (key === "ArrowRight") return Math.min(last, from + 1);
  return null;
}

/** A key pressed with the plot holding the keyboard. */
function _onKey(event) {
  const now = _drawnNow();
  if (now === null) return;
  if (event.key === "Escape") {
    _dismiss();
    return;
  }
  const index = _barForKey(event.key, now.layout);
  if (index === null) return;
  event.preventDefault();
  _show(index, true, now);
}

/**
 * Have the plot answer the pointer and the keyboard. Called once, as the
 * dashboard starts.
 *
 * @param {() => ({layout: object, view: object}|null)} drawnNow  Gives
 *   what is drawn at that moment: the layout and the chart it is of, or
 *   null while no chart is on the page.
 */
export function bindBarDetails(drawnNow) {
  _drawnNow = drawnNow;
  const plot = g("poolChartPlot");
  plot.addEventListener("pointermove", _onMove);
  plot.addEventListener("pointerleave", _onLeave);
  plot.addEventListener("click", _onClick);
  plot.addEventListener("keydown", _onKey);
  g("poolChartDetClose").addEventListener("click", _onClose);
}
