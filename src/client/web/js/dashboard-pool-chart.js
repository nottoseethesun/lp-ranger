/**
 * @file dashboard-pool-chart.js
 * @description The chart under Position Stats, Your Position in the
 *   Entire Pool: when the bot is asked for it, and which of its parts the
 *   page shows.
 *
 *   The chart is of the position on screen. The dashboard's own answers
 *   about that position say when to ask: a managed position's status
 *   answer (dashboard-data.js), an unmanaged position's details
 *   (dashboard-unmanaged.js) and a closed position's view
 *   (dashboard-closed-pos.js) each call `showPoolChart` with the position
 *   and with when its pool was read for them. The bot is asked once for
 *   each such reading. A status answer comes every few seconds and
 *   repeats the bot's last reading until its next poll, so a managed
 *   position's chart is read again only when the bot has read the pool
 *   again. While one position stays on screen, the page waits for one
 *   request's answer before it sends the next. After a switch it asks
 *   for the new position's chart at once, and throws away the earlier
 *   position's answer when it comes. A tab no one is at keeps the chart
 *   it has (dashboard-idle.js), since a chart nobody sees is worth no
 *   read of the chain.
 *
 *   What shows is one of four things, named on the chart's item as
 *   `data-state`: a line saying the pool is being read, a line saying it
 *   could not be read, a line saying there is nothing to chart (a closed
 *   position, which the bot answers without reading the pool), or the
 *   chart. A chart on screen stays while its pool is read again. A change
 *   of the position on screen takes the chart away at once
 *   (`clearPoolChart`), and the item then keeps its height and shows
 *   nothing until that position's own first answer asks for its chart.
 *
 *   The drawing is dashboard-pool-chart-draw.js's, made for the width the
 *   page gives it and again whenever that width changes. The details of a
 *   bar are dashboard-pool-chart-details.js's.
 */

import { log } from "./dashboard-log.js";
import {
  g,
  fetchWithCsrf,
  compositeKey,
  emojiId,
} from "./dashboard-helpers.js";
import { activeChainId } from "./dashboard-chain.js";
import { isBrowserPaused } from "./dashboard-idle.js";
import { coinSymbol } from "./dashboard-token-logos.js";
import {
  layoutPoolChart,
  drawPoolChart,
  drawMeasures,
} from "./dashboard-pool-chart-draw.js";
import {
  bindBarDetails,
  closeBarDetails,
  refreshBarDetails,
} from "./dashboard-pool-chart-details.js";

/** The longest a coin's name is written on the chart. */
const NAME_MAX = 12;

/*-
 *  The chart of the position on screen, or null while there is none:
 *  `key`, the position; `readAt`, the reading of its pool the bot was
 *  last asked at; `pending`, whether that request is still out; `view`,
 *  the chart shown (the bot's answer, the two coins' names and their
 *  $usd prices), or null while a line of text shows instead; `layout`,
 *  where its bars are drawn, or null while it is not drawn.
 */
let _now = null;

/** A position's key, or null for one the bot cannot be asked about. */
function _keyOf(pos) {
  return compositeKey(
    activeChainId(),
    pos.walletAddress,
    pos.contractAddress,
    pos.tokenId,
  );
}

/**
 * The two coins' names on the chart: each coin's symbol from the token
 * lists or, for a coin no list names, the dashboard's own name for it,
 * cut to fit; and which coin it is for one with neither.
 *
 * @param {object} pos  The position's entry in the position store.
 * @returns {{t0: string, t1: string}}
 */
function _namesOf(pos) {
  return {
    t0: coinSymbol(pos.token0, pos.token0Symbol, NAME_MAX) ?? "Token 0",
    t1: coinSymbol(pos.token1, pos.token1Symbol, NAME_MAX) ?? "Token 1",
  };
}

/**
 * Write the two coins' names where the chart shows them outside its
 * bars' details: beside the two colors of its legend, in the line that
 * says what its prices are in, and under its two measuring lines.
 */
function _showNames() {
  const { answer, names } = _now.view;
  g("poolChartKey0").textContent = names.t0;
  g("poolChartKey1").textContent = names.t1;
  g("poolChartAxisTitle").textContent = `Price: ${names.t1} per ${names.t0}`;
  drawMeasures(answer, `${names.t0} $usd price`);
}

/** Show the one part of the chart's item that `state` names. */
function _setState(state) {
  g("poolChart").dataset.state = state;
}

/** The size the page gives the drawing, in pixels. */
function _sizeOfDrawing() {
  const box = g("poolChartSvg").getBoundingClientRect();
  return { width: box.width, height: box.height };
}

/**
 * Draw the chart shown, for the size the page gives it now. The bars are
 * then others, so the details of a bar go to the one that now stands for
 * their tick. While the drawing has no size, as in a page not laid out
 * yet, nothing is drawn, and the change of size that follows draws it.
 */
function _draw() {
  const size = _sizeOfDrawing();
  if (!(size.width > 0 && size.height > 0)) {
    _now.layout = null;
    closeBarDetails();
    return;
  }
  _now.layout = layoutPoolChart(_now.view.answer, size);
  drawPoolChart(_now.layout);
  refreshBarDetails();
  const note = g("poolChartGrouped");
  note.hidden = _now.layout.ticksPerBar <= 1;
  note.textContent =
    "This pool has more ticks than the chart has room for, so each bar " +
    `shows the fullest of up to ${_now.layout.ticksPerBar} ticks.`;
}

/** The drawing changed size: draw the chart shown again, for the new one. */
function _onResize() {
  if (_now === null || _now.view === null) return;
  const size = _sizeOfDrawing();
  const drawn = _now.layout;
  if (
    drawn !== null &&
    drawn.width === size.width &&
    drawn.height === size.height
  )
    return;
  _draw();
}

/**
 * Show the bot's answer: the chart, or the line of text that says why
 * there is none.
 *
 * @param {object} answer  The bot's answer, or `{ok: false, error}` for
 *   a request that got none.
 * @param {object} pos  The position asked about.
 * @param {object} figures  What `showPoolChart` was called with.
 */
function _showAnswer(answer, pos, figures) {
  if (answer.ok !== true || answer.position === null) {
    _now.view = null;
    _now.layout = null;
    closeBarDetails();
    _setState(answer.ok === true ? "nothing" : "failed");
    return;
  }
  _now.view = {
    answer,
    names: _namesOf(pos),
    prices: { price0: figures.price0, price1: figures.price1 },
  };
  _showNames();
  _setState("chart");
  _draw();
}

/**
 * Name the two coins of the chart on screen again. The dashboard calls it
 * once the token lists are read, which may be after a chart is shown: until
 * then a coin goes by the dashboard's own name for it, and from then on
 * by its symbol. A chart of another position, or no chart, is left as it
 * is.
 *
 * @param {object|null} pos  The position on screen, as the store holds
 *   it, or null.
 */
export function renamePoolChartCoins(pos) {
  if (_now === null || _now.view === null) return;
  if (pos === null || pos === undefined || _keyOf(pos) !== _now.key) return;
  _now.view.names = _namesOf(pos);
  _showNames();
  refreshBarDetails();
}

/**
 * Ask the bot for the chart of a position, and show its answer if the
 * request is still the one the chart on screen waits for.
 *
 * @param {object} mine  The chart on screen as this request made it.
 * @param {object} pos   The position.
 * @param {object} figures  What `showPoolChart` was called with.
 * @returns {Promise<void>}  Settled once the answer is shown or dropped.
 */
async function _read(mine, pos, figures) {
  const started = Date.now();
  let answer;
  try {
    const response = await fetchWithCsrf("/api/position/pool-liquidity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tokenId: pos.tokenId,
        token0: pos.token0,
        token1: pos.token1,
        fee: pos.fee,
        tickLower: pos.tickLower,
        tickUpper: pos.tickUpper,
        liquidity: String(pos.liquidity ?? 0),
      }),
    });
    answer = await response.json();
  } catch (err) {
    answer = { ok: false, error: err.message };
  }
  const took = Date.now() - started;
  const id = `#${pos.tokenId} ${emojiId(pos.tokenId)}`;
  if (_now !== mine) {
    log.info(
      "[lp-ranger] [pool-chart] %s answer dropped: no longer on screen (%dms)",
      id,
      took,
    );
    return;
  }
  mine.pending = false;
  if (answer.ok !== true)
    log.warn(
      "[lp-ranger] [pool-chart] %s the pool could not be read: %s (%dms)",
      id,
      answer.error,
      took,
    );
  else if (answer.position === null)
    log.info("[lp-ranger] [pool-chart] %s nothing to chart (%dms)", id, took);
  else
    log.info(
      "[lp-ranger] [pool-chart] %s pool read at block %d: %d bar(s) (%dms)",
      id,
      answer.block,
      answer.bars.length,
      took,
    );
  _showAnswer(answer, pos, figures);
}

/**
 * Show the chart of the position on screen, asking the bot for it when
 * its pool has been read again since the chart was last asked for.
 *
 * @param {object} pos  The position's entry in the position store.
 * @param {object} figures  From the caller's own answer about the
 *   position.
 * @param {number} figures.readAt  When the pool was read for that
 *   answer, in milliseconds. The chart is asked for once for each.
 * @param {number} [figures.price0]  The first coin's $usd price.
 * @param {number} [figures.price1]  The second coin's $usd price.
 * @returns {Promise<void>}  Settled once an answer the call asked for is
 *   shown or dropped; at once when the call asks for none.
 */
export async function showPoolChart(pos, figures) {
  if (g("poolChart") === null) return;
  const key = _keyOf(pos);
  if (key === null) {
    clearPoolChart();
    return;
  }
  const same = _now !== null && _now.key === key;
  if (same && (_now.pending || _now.readAt === figures.readAt)) return;
  if (same && isBrowserPaused()) return;
  const mine = {
    key,
    readAt: figures.readAt,
    pending: true,
    view: same ? _now.view : null,
    layout: same ? _now.layout : null,
  };
  _now = mine;
  if (mine.view === null) {
    closeBarDetails();
    _setState("reading");
  }
  await _read(mine, pos, figures);
}

/**
 * Take the chart off the page: the position on screen has changed, or
 * there is none. An answer still on its way is then for no chart, and is
 * dropped.
 */
export function clearPoolChart() {
  const item = g("poolChart");
  if (item === null) return;
  _now = null;
  closeBarDetails();
  item.removeAttribute("data-state");
}

/**
 * Have the chart draw itself again whenever the page gives it another
 * width, and have its bars answer the pointer and the keyboard. Called
 * once, as the dashboard starts.
 */
export function bindPoolChart() {
  bindBarDetails(() =>
    _now === null || _now.layout === null
      ? null
      : { layout: _now.layout, view: _now.view },
  );
  new ResizeObserver(_onResize).observe(g("poolChartSvg"));
}
