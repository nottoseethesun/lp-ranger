/**
 * @file dashboard-activity-figures.js
 * @description
 * The figures under the date of each Rebalance and Compound entry in the
 * Activity Log, and the one record of which of those entries the log
 * already shows.
 *
 * An entry's figures come from the record the server keeps for it, each
 * a percent and a dollar amount, written "0.5%/$3.81". A Rebalance
 * entry's event record holds the impermanent loss or gain the rebalance
 * crystallized, at its own prices, with the coins it is worked out from:
 * those that went into the old NFT and those its liquidity gave back, and
 * the position's own coins before the rebalance's swaps and after them.
 * A Compound entry's record holds the fee coins it collected, their share
 * of the position at that moment, and the prices of that moment. The
 * stored figure shows as Historical. Current is the same figure at
 * today's prices, worked out here from the stored coins with the bot's
 * own formulas (src/lib/coin-value.js, bundled in), using the prices the
 * server sends for the position (`pnlSnapshot.ilInputs`, the operator's
 * price overrides already applied). Percents show to one decimal place,
 * leaving room for the dollars. A Rebalance's figure carries its sign on
 * both parts, "-" for a loss and "+" for a gain, and a part that rounds
 * to zero shows no sign (`FIGURE_FORMAT`). A figure shows only when both
 * its parts are known, and a dash otherwise.
 *
 * An entry whose record holds none of these figures shows "Figures: Not
 * Recorded" until a scan gives its record figures: a rebuild of the
 * compound list, such as Re-scan Prices makes, works out from the chain
 * the figures of each compound that had none. When a scan
 * of the position on screen has finished, the log takes that position's
 * entries off (`removePositionActivityEntries`) and the history pass
 * draws them again from the records the scan left, so they show the
 * figures, and a Compound entry the amount and mark, the scan gave them.
 * The log finds them by the position's pool key, which the server sends
 * only with a managed position's second data load. The first brings the
 * position's saved records, as the server starts it; the second brings
 * its pair, fee tier and pool key, once the server has read it from the
 * blockchain. So the log draws none of a managed position's entries
 * before the second (`canDrawPositionEntries`), and each is drawn with
 * its position line and filed under its pool.
 * A Rebalance the server is still finishing (`figuresDue`) shows a dash
 * for each figure not yet known, and fills in when a later status answer
 * carries its record finished.
 *
 * A Rebalance whose record the server marked `moreThanOnePositionInPool`
 * has no figure: one of its two NFTs was opened while the NFT before it
 * still held its coins, so the pool held more than one of the wallet's
 * positions at once (src/bot/rebalance-activity-figures.js). Its entry
 * shows "(> 1 position per pool)" in place of its line of figures, and
 * no figure is worked out for it here. The server decides it; this
 * module only shows it.
 *
 * A Rebalance with a loss of more than 10,000%, which is a percent
 * below -10,000% (`LIKELY_MORE_THAN_ONE_LOSS_PCT`), shows "(likely > 1
 * position per pool)" in place of its line of figures: either of its
 * two figures, Current or Historical. A loss that size almost never
 * comes from one rebalance of one position, and the usual cause is a
 * pool that held more than one of the wallet's positions in a way the
 * server's check of the coin moves does not read. A gain keeps its
 * figure, whatever its size. This module decides it, from the two
 * percents it is about to show, each time it draws or refreshes an
 * entry. Nothing is stored for it, so it holds for a record of any age.
 * The Current percent follows today's prices, so an entry near the
 * limit can change between its figures and that text as prices move. A
 * figure that is not known is not beyond the limit: while today's
 * prices are missing, an entry that read that text for its Current
 * percent alone shows its line of figures.
 *
 * That is why the entries are kept track of here: `refreshActivityCurrent`
 * runs on every status answer, finds each entry's latest record by its
 * transaction, and rewrites the entry's figures when they change. Keeping
 * track also lets the log refuse to draw an entry it already shows
 * (`isActivityEntryDrawn`): the live event check and the history pass can
 * both reach the same rebalance or compound, and switching positions runs
 * the history pass again. The record is JavaScript state, never read back
 * from the page; the log forgets an entry when it trims it, and every
 * entry when it is cleared.
 */

import {
  crystallizedIl,
  shareOfValuePct,
  coinsToUsd,
  isCoinPair,
  isPositiveNumber,
} from "../../../lib/coin-value.js";
import { isPlainObject } from "../../../lib/plain-object.js";

/**
 * The label line over each kind of entry's figures. A Rebalance's says
 * which sign is a loss and which a gain, so no reader has to wonder.
 */
const LABELS = Object.freeze({
  rebalance: "Impermanent Loss (-)/Gain (+):",
  compound: "Gain/Loss for Position:",
});

/** What a figure that is not known shows. */
const DASH = "—";

/**
 * The Rebalance and Compound entries the log shows, by kind and
 * transaction; an entry with no transaction under a key of its own. Each
 * holds its page element, whether it reads "Figures: Not Recorded", its
 * position's pool key, its line of figures and the two lines that can
 * take its place ("(> 1 position per pool)" and "(likely > 1 position
 * per pool)"), which of the three it shows, the two figure elements, and
 * the texts last written to them.
 */
const _entries = new Map();

/**
 * The loss, in percent, beyond which a Rebalance entry shows no figure
 * and reads "(likely > 1 position per pool)": a percent below this one
 * with a minus sign. A gain has no such limit.
 */
export const LIKELY_MORE_THAN_ONE_LOSS_PCT = 10000;

/**
 * How each kind of entry's figures show: the percent's decimal places,
 * and whether a gain carries a plus sign. One decimal leaves room for the
 * dollars beside it, which say how much a figure under 0.1% is. A
 * Rebalance's figure is a loss or a gain, so it shows its sign either
 * way. The fees one compound collects are always a gain.
 */
const FIGURE_FORMAT = Object.freeze({
  rebalance: Object.freeze({ decimals: 1, signed: true }),
  compound: Object.freeze({ decimals: 1, signed: false }),
});

/** Whether `n` is a finite number. */
const _isFinite = (n) => typeof n === "number" && Number.isFinite(n);

/**
 * Whether a figure's percent is known and a loss of more than
 * `LIKELY_MORE_THAN_ONE_LOSS_PCT`. A gain never is.
 */
const _isLossBeyondLimit = (figure) =>
  isPlainObject(figure) &&
  _isFinite(figure.pct) &&
  figure.pct < -LIKELY_MORE_THAN_ONE_LOSS_PCT;

/**
 * A percent as the log shows it: to the given decimal places, a minus
 * sign for a loss, a plus sign for a gain when asked, and no sign on a
 * figure that rounds to zero, which is neither; a dash when it is not
 * known.
 * @param {*} pct  The percent.
 * @param {number} decimals  Decimal places.
 * @param {boolean} [signed]  Whether a gain shows a plus sign, as a
 *   Rebalance's does.
 * @returns {string}
 */
export function fmtPct(pct, decimals, signed = false) {
  if (!_isFinite(pct)) return DASH;
  const text = pct.toFixed(decimals);
  if (Number(text) === 0) return (0).toFixed(decimals) + "%";
  return (signed && pct > 0 ? "+" : "") + text + "%";
}

/**
 * A dollar amount as the log shows it: "$" and two decimal places, with
 * the thousands separated, its sign before the "$" by the rule of
 * `fmtPct`; a dash when it is not known. Plain "$" rather than the
 * "$usd" of the panels, for room.
 * @param {*} usd  The amount.
 * @param {boolean} [signed]  Whether a gain shows a plus sign.
 * @returns {string}
 */
export function fmtUsd(usd, signed = false) {
  if (!_isFinite(usd)) return DASH;
  const abs = Math.abs(usd);
  if (Number(abs.toFixed(2)) === 0) return "$0.00";
  const sign = usd < 0 ? "-" : signed ? "+" : "";
  const text = abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return sign + "$" + text;
}

/**
 * A figure as the log shows it: its percent and its dollars, "0.5%/$3.81",
 * each by the rules of `fmtPct` and `fmtUsd`; a dash unless both are
 * known, so no figure shows half of itself.
 * @param {{pct: number, usd: number}|null} figure
 * @param {number} decimals  The percent's decimal places.
 * @param {boolean} [signed]  Whether a gain shows a plus sign.
 * @returns {string}
 */
export function fmtFigure(figure, decimals, signed = false) {
  if (figure === null || figure === undefined) return DASH;
  if (!_isFinite(figure.pct) || !_isFinite(figure.usd)) return DASH;
  return (
    fmtPct(figure.pct, decimals, signed) + "/" + fmtUsd(figure.usd, signed)
  );
}

/** An entry's key: its kind and lower-cased transaction, or null. */
function _keyOf(kind, txHash) {
  if (typeof txHash !== "string" || txHash === "") return null;
  return kind + ":" + txHash.toLowerCase();
}

/** Today's prices for a position, as the server sends them, or null. */
function _prices(state) {
  const inputs = state?.pnlSnapshot?.ilInputs;
  return isPlainObject(inputs)
    ? { price0: inputs.price0, price1: inputs.price1 }
    : null;
}

/** What a Rebalance entry shows. */
function _rebalanceView(record, state) {
  if (record?.moreThanOnePositionInPool === true)
    return { notRecorded: false, moreThanOnePosition: true };
  const stored = isPlainObject(record?.historical);
  if (!stored && record?.figuresDue !== true) return { notRecorded: true };
  const p = _prices(state);
  const view = {
    notRecorded: false,
    historical: stored
      ? {
          pct: record.historical.impermanentLossGainPct,
          usd: record.historical.impermanentLossGainUsd,
        }
      : null,
    current:
      p === null
        ? null
        : crystallizedIl(
            {
              coinsIn: record.oldNftCoinsIn,
              coinsOut: record.oldNftCoinsOut,
              beforeRebalance: record.beforeRebalance,
              afterRebalance: record.afterRebalance,
              leftBetweenTries: record.leftBetweenTries,
            },
            p.price0,
            p.price1,
          ),
  };
  if (_isLossBeyondLimit(view.historical) || _isLossBeyondLimit(view.current))
    view.likelyMoreThanOnePosition = true;
  return view;
}

/**
 * Fee coins at a pair of prices, in dollars: null unless both prices are
 * above zero and the coins are a pair, since one coin's price alone
 * would value only the other coin.
 */
function _feesUsd(fees, price0, price1) {
  if (!isPositiveNumber(price0) || !isPositiveNumber(price1)) return null;
  return isCoinPair(fees) ? coinsToUsd(fees, price0, price1) : null;
}

/**
 * A Compound's Historical dollars: its fee coins at the prices of the
 * compound's moment, as its record stores them (`historical.feesUsd`).
 * A record the bot wrote as the compound happened, before records stored
 * them, holds those prices beside its coins (`price0`, `price1`), so its
 * fee coins are valued at them here.
 */
function _compoundHistoricalUsd(record) {
  const stored = record.historical.feesUsd;
  if (_isFinite(stored)) return stored;
  return _feesUsd(record.feesCollected, record.price0, record.price1);
}

/** What a Compound entry shows. */
function _compoundView(record, state) {
  if (!isPlainObject(record?.historical)) return { notRecorded: true };
  const p = _prices(state);
  const fees = record.feesCollected;
  return {
    notRecorded: false,
    historical: {
      pct: record.historical.percentGainForPosition,
      usd: _compoundHistoricalUsd(record),
    },
    current:
      p === null
        ? null
        : {
            pct: shareOfValuePct(
              fees,
              p.price0,
              p.price1,
              state?.pnlSnapshot?.currentValue,
            ),
            usd: _feesUsd(fees, p.price0, p.price1),
          },
  };
}

/**
 * What an entry shows, from its stored record and its position's state:
 * `notRecorded` when the record holds no figures; `moreThanOnePosition`
 * for a Rebalance the server marked as from a pool that held more than
 * one of the wallet's positions at once, which has no figure; otherwise
 * the Current and Historical figures, each its percent and dollars, null
 * when not known, with `likelyMoreThanOnePosition` for a Rebalance whose
 * percent, in either figure, is a loss of more than
 * `LIKELY_MORE_THAN_ONE_LOSS_PCT`, which shows no figure.
 * @param {string} kind  `"rebalance"` or `"compound"`.
 * @param {object} record  The entry's record from the server.
 * @param {object} state  Its position's state from the status answer.
 * @returns {{notRecorded: boolean, moreThanOnePosition?: boolean,
 *   likelyMoreThanOnePosition?: boolean,
 *   current?: {pct: number|null, usd: number|null}|null,
 *   historical?: {pct: number|null, usd: number|null}|null}}
 */
export function figuresView(kind, record, state) {
  return kind === "rebalance"
    ? _rebalanceView(record, state)
    : _compoundView(record, state);
}

/**
 * The figures a Rebalance entry draws with.
 * @param {object} ev  The rebalance's event record.
 * @param {object} st  Its position's state from the status answer.
 * @returns {{kind: string, key: string|null, record: object, state: object}}
 */
export function rebalanceFigures(ev, st) {
  return {
    kind: "rebalance",
    key: _keyOf("rebalance", ev?.txHash),
    record: ev,
    state: st,
  };
}

/**
 * The figures a Compound entry draws with.
 * @param {object} ev  The compound's record.
 * @param {object} st  Its position's state from the status answer.
 * @returns {{kind: string, key: string|null, record: object, state: object}}
 */
export function compoundFigures(ev, st) {
  return {
    kind: "compound",
    key: _keyOf("compound", ev?.txHash),
    record: ev,
    state: st,
  };
}

/**
 * Whether the log already shows the entry these figures are for.
 * @param {{key: string|null}} figures
 * @returns {boolean}
 */
export function isActivityEntryDrawn(figures) {
  return figures.key !== null && _entries.has(figures.key);
}

/**
 * Whether the log may draw a position's Rebalance and Compound entries
 * yet. A managed position reaches the page in two data loads: its saved
 * records come first, as the server starts it, and its pair, fee tier
 * and pool key once the server has read it from the blockchain. The log
 * waits for the second, so each entry is drawn with its position line
 * and filed under its pool, which is how the end of a scan finds the
 * position's entries to draw again. A position the bot does not manage
 * has no second data load to wait for.
 * @param {object} state  The position's state from the status answer.
 * @returns {boolean}
 */
export function canDrawPositionEntries(state) {
  if (!isPlainObject(state)) return false;
  if (state.status !== "running") return true;
  return typeof state.poolKey === "string" && state.poolKey !== "";
}

/**
 * The line an entry's record calls for: "(> 1 position per pool)" for a
 * record the server marked, "(likely > 1 position per pool)" for a
 * loss beyond the limit, else its line of figures.
 * @returns {Element}
 */
function _lineFor(item, view) {
  if (view.moreThanOnePosition === true) return item.moreThanOneEl;
  if (view.likelyMoreThanOnePosition === true) return item.likelyMoreThanOneEl;
  return item.figuresEl;
}

/**
 * Put the line an entry's record calls for on the page, in the place of
 * the line the entry shows. The entry holds one of its three lines at a
 * time; which one is kept on the entry, so the page is touched only when
 * it changes.
 * @returns {boolean}  Whether the entry shows its line of figures.
 */
function _showLine(item, view) {
  const wanted = _lineFor(item, view);
  if (wanted !== item.lineEl) {
    item.lineEl.replaceWith(wanted);
    item.lineEl = wanted;
  }
  return wanted === item.figuresEl;
}

/**
 * Write each figure that changed. A Current figure that turns unknown
 * keeps the last one shown, since the position's prices are missing only
 * for a moment, right after a rebalance. An entry that shows no figure,
 * for more than one position in its pool or for a loss beyond the
 * limit, shows that line and has no figure written.
 */
function _paint(item, view) {
  if (!_showLine(item, view)) return;
  const { decimals, signed } = FIGURE_FORMAT[item.kind];
  const cur = fmtFigure(view.current, decimals, signed);
  const keep = view.current === null && item.shown.current !== null;
  if (!keep && cur !== item.shown.current) {
    item.currentEl.textContent = cur;
    item.shown.current = cur;
  }
  const hist = fmtFigure(view.historical, decimals, signed);
  if (hist !== item.shown.historical) {
    item.historicalEl.textContent = hist;
    item.shown.historical = hist;
  }
}

/**
 * Fill a new entry's figures section, and keep track of the entry.
 * @param {Element} entryEl  The entry, cloned from `tplActItem`.
 * @param {{kind: string, key: string|null, record: object, state: object}}
 *   figures  From `rebalanceFigures` or `compoundFigures`.
 */
export function fillActivityFigures(entryEl, figures) {
  const fin = entryEl.querySelector('[data-tpl="fin"]');
  if (fin === null) return;
  fin.querySelector('[data-tpl="finLabel"]').textContent = LABELS[figures.kind];
  const view = figuresView(figures.kind, figures.record, figures.state);
  const figuresEl = fin.querySelector('[data-tpl="finFigures"]');
  const item = {
    el: entryEl,
    kind: figures.kind,
    notRecorded: view.notRecorded,
    poolKey: isPlainObject(figures.state) ? figures.state.poolKey : undefined,
    figuresEl,
    moreThanOneEl: fin.querySelector('[data-tpl="finMoreThanOne"]'),
    likelyMoreThanOneEl: fin.querySelector('[data-tpl="finLikelyMoreThanOne"]'),
    lineEl: figuresEl,
    currentEl: fin.querySelector('[data-tpl="finCurrent"]'),
    historicalEl: fin.querySelector('[data-tpl="finHistorical"]'),
    shown: { current: null, historical: null },
  };
  /*-
   *  The template holds every line an entry can show. The two lines that
   *  can take the place of the line of figures come off here, and
   *  `_paint` puts one of them there for a record that calls for it.
   */
  item.moreThanOneEl.remove();
  item.likelyMoreThanOneEl.remove();
  if (view.notRecorded) {
    item.figuresEl.remove();
  } else {
    fin.querySelector('[data-tpl="finNotRecorded"]').remove();
    _paint(item, view);
  }
  fin.hidden = false;
  /*-
   *  An entry with no transaction cannot be told from another, so none
   *  is refused as drawn already; it is kept all the same, under a key
   *  of its own, so it is forgotten when trimmed and taken off with its
   *  position's entries.
   */
  _entries.set(figures.key !== null ? figures.key : Symbol("entry"), item);
}

/**
 * The Rebalance and Compound entries the log shows of one pool, as page
 * elements: what the Activity Log's "Current Pair Only" box leaves in
 * view (dashboard-activity-filter.js).
 * @param {string|null} poolKey  The pool's key, as the server builds it
 *   (`poolKey`, src/lib/pool-key.js); null for none.
 * @returns {Set<Element>}  Empty for no pool.
 */
export function activityEntriesOfPool(poolKey) {
  const out = new Set();
  if (typeof poolKey !== "string" || poolKey === "") return out;
  for (const item of _entries.values())
    if (item.poolKey === poolKey) out.add(item.el);
  return out;
}

/**
 * Take every Rebalance and Compound entry of one position off the log,
 * so the history pass can draw them again from the records a scan left.
 * Entries of other positions, and every other kind of entry, stay.
 * @param {string} poolKey  The position's pool key (`poolKey` in its
 *   status answer), which a rebalance does not change.
 */
export function removePositionActivityEntries(poolKey) {
  if (typeof poolKey !== "string" || poolKey === "") return;
  for (const [key, item] of _entries) {
    if (item.poolKey !== poolKey) continue;
    item.el.remove();
    _entries.delete(key);
  }
}

/** Every position's records in a status answer, by entry key. */
function _recordsByKey(states) {
  const out = new Map();
  const add = (kind, list, state) => {
    for (const record of Array.isArray(list) ? list : []) {
      const key = _keyOf(kind, record?.txHash);
      if (key !== null) out.set(key, { record, state });
    }
  };
  for (const state of Object.values(states)) {
    if (!isPlainObject(state)) continue;
    add("rebalance", state.rebalanceEvents, state);
    add("compound", state.compoundHistory, state);
  }
  return out;
}

/**
 * Visit each entry the log shows whose record a status answer carries,
 * with what that record has the entry show.
 * @param {object} states  The answer's positions, by key.
 * @param {(item: object, view: object) => void} visit
 */
function _eachWithRecord(states, visit) {
  if (_entries.size === 0 || !isPlainObject(states)) return;
  const records = _recordsByKey(states);
  for (const [key, item] of _entries) {
    const found = records.get(key);
    if (found === undefined) continue;
    const view = figuresView(item.kind, found.record, found.state);
    visit(item, view);
  }
}

/**
 * Bring every entry's figures up to date from a status answer: today's
 * prices for Current, and any record the server has finished since the
 * entry was drawn. An entry drawn as "Figures: Not Recorded" stays so
 * until its position's entries are drawn again at the end of a scan.
 * @param {object} states  The answer's positions, by key
 *   (`data._allPositionStates`).
 */
export function refreshActivityCurrent(states) {
  _eachWithRecord(states, (item, view) => {
    if (!item.notRecorded) _paint(item, view);
  });
}

/**
 * Forget an entry the log has trimmed.
 * @param {Element} entryEl  The entry removed from the page.
 */
export function forgetActivityEntry(entryEl) {
  for (const [key, item] of _entries)
    if (item.el === entryEl) _entries.delete(key);
}

/** Forget every entry, when the log is cleared. */
export function clearActivityEntries() {
  _entries.clear();
}
