/**
 * @file dashboard-pool-chart-draw.js
 * @description Draws the chart under Position Stats, Your Position in the
 *   Entire Pool, from the bot's answer about a pool
 *   (`POST /api/position/pool-liquidity`, src/bot/pool-liquidity.js).
 *
 *   Across, the chart is the pool's prices, a tick taking the same width
 *   anywhere on it, so a step of price is the same percent wherever it
 *   is. A bar is one tick of the pool's spacing, as high as the coins in
 *   it are worth, so the highest bar is the tick holding the most. The
 *   entire pool's bars are drawn faded, in the pool's two colors, and the
 *   position's own over them in the position's two, so a position that
 *   is a small part of its pool shows against it. In each pair the second
 *   coin is left of the current price and the first coin right of it,
 *   since a pool holds only its second coin below its price and only its
 *   first above. The colors are the stylesheet's
 *   (src/client/web/css/9mm-pos-mgr.css), by the class of each of the
 *   four paths in index.html. One height scale serves both, and a bar of
 *   the position's is never lower than `OWN_MIN_PX`, since a position is
 *   often too small a part of a tick to show otherwise. A light band
 *   marks where the position starts and stops. The current price is a
 *   dashed line over a dark stripe, which keeps the dashes clear of the
 *   bars' own colors.
 *
 *   The bars touch: each ends where the next starts, as prices run on
 *   with no break between two ticks. A gap between two bars would be one
 *   of the page's pixels, which is less than one of the screen's in a
 *   browser zoomed out, and the screen then draws some of the gaps and
 *   not others.
 *
 *   A screen has fewer pixels across than a pool can have ticks. The
 *   answer's bars are then grouped once more, for the width there is to
 *   draw in, and each group is drawn as its fullest bar
 *   (src/lib/fullest-bars.js, the rule the bot grouped them by).
 *
 *   `layoutPoolChart` works out where everything goes, with no page
 *   involved. `drawPoolChart` puts that on the page's own elements, which
 *   are all in index.html but the prices under the bars, which d3-axis
 *   makes. `drawMeasures` places the two measuring lines under the chart,
 *   each from an edge of the position to the edge of the entire pool on
 *   that side, in percent of the chart's width, so they need no drawing
 *   again when the width changes. The stylesheet puts each line's label
 *   under it by the same two figures: the lower line's starts where its
 *   line starts, and the upper line's ends where its line ends.
 *   dashboard-pool-chart.js calls the three.
 */

import { scaleLinear, scaleLog } from "d3-scale";
import { select } from "d3-selection";
import { axisBottom } from "d3-axis";
import { g, fmtNum } from "./dashboard-helpers.js";
import { coinsToUsd } from "../../../lib/coin-value.js";
import { fullestBars } from "../../../lib/fullest-bars.js";

/** The room under the bars for the prices, in pixels. */
const AXIS_BAND_PX = 30;

/** The room over the highest bar. */
const TOP_PAD_PX = 6;

/** The narrowest a bar is drawn. */
const MIN_BAR_PX = 2;

/** The least height of a bar of the position's. */
const OWN_MIN_PX = 3;

/** The least distance between two prices under the bars. */
const PRICE_LABEL_GAP_PX = 175;

/*-
 *  A chart too narrow for this many prices at that distance takes this
 *  part of its own width as the distance instead, so a narrow chart
 *  still has prices enough to read its scale by.
 */
const PRICE_LABELS_ACROSS = 4;

/** How far a price under the bars stays from either end of the chart. */
const PRICE_LABEL_EDGE_PX = 40;

/**
 * One bar as it is drawn: a group of the answer's bars, shown as its
 * fullest.
 *
 * @param {{from: number, to: number, fullest: number}} group  From
 *   `fullestBars`.
 * @param {object} answer  The bot's answer.
 * @param {object} s  The scales: `px`, a tick's place across; `up`, a
 *   worth's place from the top; `worthOf`, what coins are worth;
 *   `plotHeight`.
 * @returns {{left: number, right: number, top: number, ownTop: number,
 *   fromTick: number, toTick: number, ticks: number, bar: object}}  The
 *   two sides, where the pool's bar and the position's reach up to
 *   (`plotHeight` for none), the ticks the bar stands for, from the first
 *   up to but not the last, how many of the pool's spacing that is, and
 *   the answer's bar it shows.
 */
function _drawnBar(group, answer, s) {
  const first = answer.bars[group.from];
  const last = answer.bars[group.to - 1];
  const bar = answer.bars[group.fullest];
  const left = s.px(first.fromTick);
  const worth = s.worthOf(bar.pool);
  const own = bar.own === null ? 0 : s.worthOf(bar.own);
  return {
    left,
    right: Math.max(s.px(last.toTick), left + 1),
    top:
      worth > 0
        ? Math.min(Math.round(s.up(worth)), s.plotHeight - 1)
        : s.plotHeight,
    ownTop:
      own > 0
        ? Math.min(Math.round(s.up(own)), s.plotHeight - OWN_MIN_PX)
        : s.plotHeight,
    fromTick: first.fromTick,
    toTick: last.toTick,
    ticks: (last.toTick - first.fromTick) / answer.tickSpacing,
    bar,
  };
}

/**
 * Where everything on the chart goes, for one size of drawing.
 *
 * @param {object} answer  The bot's answer with a chart in it
 *   (`poolBars`, src/bot/pool-bars.js).
 * @param {{width: number, height: number}} size  The drawing's size in
 *   pixels.
 * @returns {{width: number, height: number, plotHeight: number,
 *   priceX: number, prices: Function, band: object, bars: object[],
 *   ticksPerBar: number}}  `width` and `height`, the size laid out for.
 *   `plotHeight`, the height the bars have, the prices going under it.
 *   `priceX`, where the current price is. `prices`, the scale from a
 *   price to its place across. `band`, the position's `left` and `right`,
 *   and whether it has an edge on each side (`hasLower`, `hasUpper`): a
 *   side with none runs off the chart. `bars`, each as `_drawnBar` gives
 *   it, left to right. `ticksPerBar`, the most ticks any one of them
 *   stands for.
 */
export function layoutPoolChart(answer, size) {
  const { chart, position, bars } = answer;
  const plotHeight = size.height - AXIS_BAND_PX;
  const across = scaleLinear()
    .domain([chart.tickLower, chart.tickUpper])
    .range([0, size.width]);
  const prices = scaleLog()
    .domain([chart.priceLower, chart.priceUpper])
    .range([0, size.width]);
  const worthOf = (coins) => coinsToUsd(coins, answer.price, 1);
  const groups = fullestBars({
    count: bars.length,
    most: Math.max(1, Math.floor(size.width / MIN_BAR_PX)),
    worthAt: (bar) => worthOf(bars[bar].pool),
    breaks: [
      bars.findIndex((b) => b.fromTick >= position.tickLower),
      bars.findIndex((b) => b.fromTick >= position.tickUpper),
    ],
  });
  const most = groups.reduce(
    (highest, group) => Math.max(highest, worthOf(bars[group.fullest].pool)),
    0,
  );
  const scales = {
    px: (tick) => Math.round(across(tick)),
    up: scaleLinear().domain([0, most]).range([plotHeight, TOP_PAD_PX]),
    worthOf,
    plotHeight,
  };
  const drawn = groups.map((group) => _drawnBar(group, answer, scales));
  return {
    width: size.width,
    height: size.height,
    plotHeight,
    priceX: Math.round(prices(answer.price)),
    prices,
    band: {
      left: Math.max(0, scales.px(position.tickLower)),
      right: Math.min(size.width, scales.px(position.tickUpper)),
      hasLower: answer.toEdgePct.lower !== null,
      hasUpper: answer.toEdgePct.upper !== null,
    },
    bars: drawn,
    ticksPerBar: drawn.reduce((most, bar) => Math.max(most, bar.ticks), 1),
  };
}

/**
 * One coin's bars as the shape of a path: each bar a box from the bottom
 * of the plot up to its top, as much of it as lies between two places
 * across. The current price is one of the two, so a bar the price is in
 * is cut there, the second coin's color to its left and the first's to
 * its right.
 *
 * @param {object} layout  From `layoutPoolChart`.
 * @param {(bar: object) => number} topOf  Where a bar reaches up to.
 * @param {number} from  The leftmost place this coin is drawn at.
 * @param {number} to    The rightmost.
 * @returns {string}
 */
function _boxes(layout, topOf, from, to) {
  const bottom = layout.plotHeight;
  let shape = "";
  for (const bar of layout.bars) {
    const top = topOf(bar);
    const left = Math.max(bar.left, from);
    const right = Math.min(bar.right, to);
    if (top >= bottom || left >= right) continue;
    shape += `M${left},${bottom}V${top}H${right}V${bottom}Z`;
  }
  return shape;
}

/** Set attributes of one of the drawing's elements. */
function _set(id, attributes) {
  const el = g(id);
  for (const [name, value] of Object.entries(attributes))
    el.setAttribute(name, value);
}

/** An upright line the height of the plot, or none where `shown` is false. */
function _upright(id, x, plotHeight, shown) {
  _set(id, { x1: x, x2: x, y1: 0, y2: shown ? plotHeight : 0 });
}

/**
 * A price under the bars: the figure the app shows a price as, without
 * the zeros that only end it ("2.5" for "2.500000", "3e-9" for
 * "3.00000e-9").
 *
 * @param {number} price
 * @returns {string}
 */
function _priceLabel(price) {
  const [figure, exponent] = fmtNum(price).split("e");
  const short = figure.includes(".")
    ? figure.replace(/0+$/, "").replace(/\.$/, "")
    : figure;
  return exponent === undefined ? short : `${short}e${exponent}`;
}

/**
 * The prices that could be written under the bars, the roundest first:
 * the powers of ten between the chart's two ends, then twice and five
 * times each, then their other whole multiples, and last the even steps
 * d3 picks, which serve a chart whose ends are too near each other to
 * have enough of the others between them.
 *
 * @param {number} low   The price at the chart's left end.
 * @param {number} high  The price at its right end.
 * @param {number} steps  About how many even steps to add.
 * @returns {number[]}
 */
function _roundPrices(low, high, steps) {
  const byRoundness = [[], [], []];
  const last = Math.ceil(Math.log10(high));
  for (let power = Math.floor(Math.log10(low)); power <= last; power++)
    for (let times = 1; times < 10; times++) {
      const price = Number(`${times}e${power}`);
      if (price < low || price > high) continue;
      const roundness = times === 1 ? 0 : times === 2 || times === 5 ? 1 : 2;
      byRoundness[roundness].push(price);
    }
  const even = scaleLinear().domain([low, high]).ticks(steps);
  return [...byRoundness.flat(), ...even];
}

/**
 * The prices to write under the bars: the roundest there is room for, no
 * two closer than `PRICE_LABEL_GAP_PX` (less on a narrow chart,
 * `PRICE_LABELS_ACROSS`), and none so near an end that its figure would
 * leave the chart.
 *
 * @param {object} layout  From `layoutPoolChart`.
 * @returns {number[]}  Lowest first.
 */
function _pricesShown(layout) {
  const { prices, width } = layout;
  const gap = Math.min(PRICE_LABEL_GAP_PX, width / PRICE_LABELS_ACROSS);
  const [low, high] = prices.domain();
  const shown = [];
  for (const price of _roundPrices(low, high, Math.floor(width / gap))) {
    const at = prices(price);
    if (at < PRICE_LABEL_EDGE_PX || at > width - PRICE_LABEL_EDGE_PX) continue;
    if (shown.some((other) => Math.abs(prices(other) - at) < gap)) continue;
    shown.push(price);
  }
  return shown.sort((a, b) => a - b);
}

/**
 * Put a layout on the page: the four shapes of the bars, the position's
 * band and its two edges, the line the bars stand on, the current price,
 * and the prices under the bars.
 *
 * @param {object} layout  From `layoutPoolChart`.
 */
export function drawPoolChart(layout) {
  const { plotHeight, priceX, band, width } = layout;
  const pool = (bar) => bar.top;
  const own = (bar) => bar.ownTop;
  _set("poolChartPool1", { d: _boxes(layout, pool, -Infinity, priceX) });
  _set("poolChartPool0", { d: _boxes(layout, pool, priceX, Infinity) });
  _set("poolChartOwn1", { d: _boxes(layout, own, -Infinity, priceX) });
  _set("poolChartOwn0", { d: _boxes(layout, own, priceX, Infinity) });
  _set("poolChartBand", {
    x: band.left,
    y: 0,
    width: Math.max(0, band.right - band.left),
    height: plotHeight,
  });
  _upright("poolChartBandLower", band.left, plotHeight, band.hasLower);
  _upright("poolChartBandUpper", band.right, plotHeight, band.hasUpper);
  _set("poolChartBaseline", {
    x1: 0,
    x2: width,
    y1: plotHeight,
    y2: plotHeight,
  });
  // The dark stripe under the price's dashes, then the dashes.
  _upright("poolChartPriceCasing", priceX, plotHeight, true);
  _upright("poolChartPrice", priceX, plotHeight, true);
  const axis = axisBottom(layout.prices)
    .tickValues(_pricesShown(layout))
    .tickFormat(_priceLabel)
    .tickSizeOuter(0);
  select(g("poolChartAxis"))
    .attr("transform", `translate(0,${plotHeight})`)
    .call(axis);
}

/**
 * One measuring line: from the lower of two ticks to the higher, in
 * percent of the chart's width, with the percent the price moves along
 * it.
 */
function _measure(answer, poolTick, ownTick, pct) {
  const { tickLower, tickUpper } = answer.chart;
  const at = (tick) => ((tick - tickLower) / (tickUpper - tickLower)) * 100;
  const from = Math.min(poolTick, ownTick);
  const to = Math.max(poolTick, ownTick);
  return { from, to, leftPct: at(from), widthPct: at(to) - at(from), pct };
}

/**
 * Whether two measuring lines go side by side, in one row. The lower
 * line's label starts where its line starts and the upper line's ends
 * where its line ends, so the two labels are apart, each in its own half
 * of the chart, when the lower line starts at the chart's left end and
 * the upper line ends at its right end. A chart that starts or ends at a
 * current price outside both the pool's range and the position has a
 * line that does not, and its label could reach the other's. Two lines
 * that cross, as they do for a position wholly outside the range holding
 * the pool's coins, would be drawn over each other.
 *
 * @param {object|null} lower  From `_measure`, or null for no line.
 * @param {object|null} upper
 * @param {{tickLower: number, tickUpper: number}} chart  The chart's ends.
 * @returns {boolean}  True also when there is only one line, or none.
 */
function _sideBySide(lower, upper, chart) {
  if (lower === null || upper === null) return true;
  return (
    lower.from === chart.tickLower &&
    upper.to === chart.tickUpper &&
    lower.to <= upper.from
  );
}

/**
 * The two measuring lines of an answer: each from an edge of the position
 * to the edge of the entire pool on that side.
 *
 * @param {object} answer  The bot's answer with a chart in it.
 * @returns {{lower: object|null, upper: object|null, rows: number}}
 *   Each line as `{from, to, leftPct, widthPct, pct}`, null on a side
 *   where the position has no edge. `rows` is 2 when the two do not go
 *   side by side (`_sideBySide`), and the second then goes under the
 *   first.
 */
export function measuresOf(answer) {
  const { pool, position, toEdgePct } = answer;
  const lower =
    toEdgePct.lower === null
      ? null
      : _measure(answer, pool.tickLower, position.tickLower, toEdgePct.lower);
  const upper =
    toEdgePct.upper === null
      ? null
      : _measure(answer, pool.tickUpper, position.tickUpper, toEdgePct.upper);
  return {
    lower,
    upper,
    rows: _sideBySide(lower, upper, answer.chart) ? 1 : 2,
  };
}

/**
 * How far the price moves along a measuring line, in words: "38.21%
 * drop", "64.90% increase", or "0%" for a line with no length. The
 * thousands are separated, as in "23,878.10% increase": from a narrow
 * position to the far edge of a pool with liquidity over the full range,
 * the move is often that large.
 *
 * @param {number} pct  Below zero for a drop.
 * @returns {string}
 */
export function moveLabel(pct) {
  if (pct === 0) return "0%";
  const figure = Math.abs(pct).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${figure}% ${pct < 0 ? "drop" : "increase"}`;
}

/**
 * Show one measuring line where it belongs, or hide it. Where its line
 * starts and how long it is go to the stylesheet as two figures of its
 * own (`--measure-from`, `--measure-length`), which place the line and
 * the label under it.
 */
function _showMeasure(side, measure, whose) {
  const el = g("poolChartMeasure" + side);
  el.hidden = measure === null;
  if (measure === null) return;
  el.style.setProperty("--measure-from", measure.leftPct + "%");
  el.style.setProperty("--measure-length", measure.widthPct + "%");
  g(`poolChartMeasure${side}Pct`).textContent = moveLabel(measure.pct);
  g(`poolChartMeasure${side}Of`).textContent = whose;
}

/**
 * Place the two measuring lines under the chart, each with its percent
 * and whose price that is. A position with no edge on either side has
 * neither line, and their row then takes no room.
 *
 * @param {object} answer  The bot's answer with a chart in it.
 * @param {string} whose   Whose price the percents are of, as the page
 *   words it ("PLSX $usd price").
 */
export function drawMeasures(answer, whose) {
  const measures = measuresOf(answer);
  _showMeasure("Lower", measures.lower, whose);
  _showMeasure("Upper", measures.upper, whose);
  const row = g("poolChartMeasures");
  row.hidden = measures.lower === null && measures.upper === null;
  row.dataset.rows = String(measures.rows);
}
