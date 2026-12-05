"use strict";

/**
 * @file src/bot/rebalance-activity-figures.js
 * @module rebalance-activity-figures
 * @description
 * The figures a Rebalance entry in the Activity Log keeps on its event
 * record: the position's own coins before the rebalance's swaps and after
 * them (`beforeRebalance`, `afterRebalance`), those that left between two
 * of its tries (`leftBetweenTries`), and the impermanent loss or gain the
 * swaps left, as a percent of the position, at the rebalance's own prices
 * (`historical`). The dashboard shows that stored percent as Historical,
 * and works out Current from the same coins at today's prices
 * (`rebalanceIlPct`, src/lib/coin-value.js).
 *
 * **Where the coins come from.** The position's LP Position Accounting
 * Ledger (src/bot/rebalance-ledger-coins.js). A rebalance mints with the
 * wallet's whole balance of its pool's two coins, and the wallet can hold
 * a deposit that waits and, of a coin two positions hold, the other
 * position's coins. The ledger holds the position's own and no other. It
 * holds every swap made on them since coins last went into the position,
 * so a rebalance that took more than one try, or that the owner finished
 * by hand, counts each try's swaps. No reading of the wallet is used.
 *
 * **Finishing an entry.** A Rebalance event waiting for its figures
 * carries `figuresDue: true`: one the bot made, from the moment it
 * succeeds, and one the event scanner read fresh from the chain, after a
 * Reload or on a position's first scan (src/bot/event-scanner.js). A scan
 * pass builds the wallet's ledgers, and `finishRebalanceFigures` works
 * each waiting event out right after:
 *
 * - its coins come from the ledger, once the ledger is built to the
 *   event's mint block. Until then the event stays due;
 * - its prices come from this install's rebalance log, with the
 *   operator's price overrides applied, else from the historical-price
 *   lookup at the new NFT's mint block, which the epoch rebuild has
 *   usually already cached.
 *
 * A rebalance stores no Historical figure as it is made: the ledger
 * holds its swaps only once the scan that follows has read them. A
 * ledger built past the mint that holds no mint of the new NFT, or a
 * price that does not come back, finishes the entry with those figures
 * null, which the dashboard shows as dashes, rather than asking again on
 * every pass. Reload Current Position reads every event again, so each
 * is due once more, and is worked out again from the ledger that reload
 * builds.
 */

const { rebalanceIlPct, isPositiveNumber } = require("../lib/coin-value");
const { sameHex } = require("./nft-move-rules");
const { applyPriceOverrides, pricesOrZero } = require("./price-overrides");
const { isPlainObject } = require("../lib/plain-object");
const { rebalanceCoinsFromLedger } = require("./rebalance-ledger-coins");

/**
 * The Activity Log field a rebalance result hands on to its event
 * record: the marker that its figures are still to be finished
 * (`figuresDue`, set as the rebalance is recorded, src/bot/bot-cycle.js).
 * The bot's own event list and the pool's event cache both build their
 * record of a new rebalance with it, so the two agree. Empty for a result
 * that carries none.
 *
 * @param {object} result  A rebalance result.
 * @returns {object}  The fields to spread into the event record.
 */
function activityFieldsOf(result) {
  return result?.figuresDue === true ? { figuresDue: true } : {};
}

/**
 * What this install's rebalance log holds of each rebalance, by new NFT,
 * for one chain, position manager and wallet. Entries for another scope,
 * entries the test suite wrote (another wallet), and anything that is not
 * an entry are skipped, so a damaged log costs only its damaged entries.
 *
 * Each holds the prices the rebalance was recorded at, and what started
 * it (`trigger`), which a rebuild of the event list from the chain cannot
 * know: the finished record takes it back, so its Activity Log entry
 * names it again.
 *
 * @param {Array} entries  The log, as `readLog` returns it.
 * @param {{chain: string, contract: string, wallet: string}} scope
 * @returns {Map<string, {prices: {price0: number, price1: number},
 *   trigger: string|null}>}
 */
function loggedRebalanceFigures(entries, scope) {
  const out = new Map();
  if (!Array.isArray(entries)) return out;
  for (const e of entries) {
    if (!isPlainObject(e) || e.chain !== scope.chain) continue;
    if (
      !sameHex(e.contract, scope.contract) ||
      !sameHex(e.wallet, scope.wallet)
    )
      continue;
    if (e.newTokenId === undefined || e.newTokenId === null) continue;
    out.set(String(e.newTokenId), {
      prices: { price0: e.token0UsdPrice, price1: e.token1UsdPrice },
      trigger: typeof e.trigger === "string" ? e.trigger : null,
    });
  }
  return out;
}

/**
 * The rebalance's prices: the ones its log entry recorded, with the
 * operator's overrides applied, else the historical price at its mint
 * block.
 */
async function _pricesFor(ev, logged, ctx) {
  if (logged !== undefined) {
    const used = applyPriceOverrides(
      pricesOrZero(logged.prices),
      ctx.getConfig,
    );
    if (isPositiveNumber(used.price0) && isPositiveNumber(used.price1))
      return used;
  }
  return ctx.historicalPrices(ev);
}

/**
 * An event record with finished figures put in and its due marker taken
 * away. The bot's own event list and the pool's event cache each keep a
 * record of every rebalance, so both take a finished entry's figures
 * through this.
 *
 * A finished record always holds a `historical` object, its percent null
 * when not known. That object is how the dashboard tells a finished
 * entry, which shows a dash for each unknown figure, from one written
 * before the figures existed, which reads "Old Log: Unavailable"
 * (`_rebalanceView`, src/client/web/js/dashboard-activity-figures.js).
 *
 * @param {object} entry  The record to finish.
 * @param {object} figures  `beforeRebalance`, `afterRebalance` and
 *   `leftBetweenTries`, each null when unknown or, for the coins that
 *   left, when there are none; `historical`, `{impermanentLossGainPct}`,
 *   left out when the percent is not known; and `trigger`, what started
 *   the rebalance, put in when it is known.
 * @returns {object}  A new record; `entry` is left as it was.
 */
function withFinishedFigures(entry, figures) {
  const merged = {
    ...entry,
    beforeRebalance: figures.beforeRebalance ?? null,
    afterRebalance: figures.afterRebalance ?? null,
    leftBetweenTries: figures.leftBetweenTries ?? null,
    historical: figures.historical ?? { impermanentLossGainPct: null },
  };
  if (typeof figures.trigger === "string") merged.trigger = figures.trigger;
  delete merged.figuresDue;
  return merged;
}

/**
 * What started a rebalance: as its own record says, else as this
 * install's log does, for an event a rebuild read from the chain.
 * @returns {string|null|undefined}
 */
function _triggerOf(ev, logged) {
  return ev.trigger ?? logged?.trigger;
}

/**
 * Work out one due event's figures, or answer null to leave it due: the
 * position has no ledger yet, or its ledger is not built to the event's
 * mint.
 * @returns {Promise<object|null>}  The finished event record.
 */
async function _finishOne(ev, ctx) {
  const ledger = ctx.ledger;
  if (!isPlainObject(ledger) || ledger.lastBlock < ev.blockNumber) return null;
  const logged = ctx.logged.get(String(ev.newTokenId));
  const coins = rebalanceCoinsFromLedger(ledger.entries, {
    newTokenId: ev.newTokenId,
    token0: ctx.token0,
    token1: ctx.token1,
    decimals0: ctx.decimals0,
    decimals1: ctx.decimals1,
  });
  if (coins === null) {
    ctx.onNoMint?.(ev);
    return withFinishedFigures(ev, { trigger: _triggerOf(ev, logged) });
  }
  const prices = await _pricesFor(ev, logged, ctx);
  const impermanentLossGainPct = rebalanceIlPct(
    coins.beforeRebalance,
    coins.afterRebalance,
    prices?.price0,
    prices?.price1,
    coins.leftBetweenTries,
  );
  return withFinishedFigures(ev, {
    ...coins,
    historical: { impermanentLossGainPct },
    trigger: _triggerOf(ev, logged),
  });
}

/**
 * Finish the Rebalance events still waiting for their figures.
 *
 * @param {object[]} events  The position's rebalance events.
 * @param {object} ctx
 * @param {string} ctx.token0  The position's first coin.
 * @param {string} ctx.token1  The position's second coin.
 * @param {number} ctx.decimals0  Token0's decimals.
 * @param {number} ctx.decimals1  Token1's decimals.
 * @param {{lastBlock: number, entries: object[]}|null} ctx.ledger  The
 *   position's LP Position Accounting Ledger, or null when it has none
 *   yet.
 * @param {Map} ctx.logged  From `loggedRebalanceFigures`.
 * @param {(ev: object) => Promise<{price0: number, price1: number}>}
 *   ctx.historicalPrices  The two coins' prices at an event's mint.
 * @param {Function} [ctx.getConfig]  The position's settings, for the
 *   price overrides.
 * @param {Function} [ctx.onNoMint]  Told of each event whose mint the
 *   ledger, built past it, does not hold.
 * @param {Function} [ctx.onFinishFailure]  Told of each event a failure
 *   left due, such as a price lookup that threw.
 * @returns {Promise<Map<string, object>>}  Finished records by
 *   transaction hash; an event left out stays due.
 */
async function finishRebalanceFigures(events, ctx) {
  const finished = new Map();
  for (const ev of Array.isArray(events) ? events : []) {
    if (!isPlainObject(ev) || ev.figuresDue !== true) continue;
    /*-
     *  Each event on its own, so one whose working out throws stays due
     *  for the next pass without holding back the others.
     */
    try {
      const done = await _finishOne(ev, ctx);
      if (done !== null) finished.set(ev.txHash, done);
    } catch (err) {
      ctx.onFinishFailure?.(ev, err);
    }
  }
  return finished;
}

module.exports = {
  activityFieldsOf,
  withFinishedFigures,
  loggedRebalanceFigures,
  finishRebalanceFigures,
};
