"use strict";

/**
 * @file src/bot/bot-rebalance-figures.js
 * @module bot-rebalance-figures
 * @description
 * At the end of a scan pass, finish the Activity Log figures of the
 * position's Rebalance events that are still waiting for them.
 *
 * A Rebalance event waits for its figures, marked `figuresDue`, from the
 * moment the bot makes the rebalance, and from the moment the event
 * scanner first reads one from the chain. Its coins come from the
 * position's LP Position Accounting Ledger, which the pass has just
 * brought up to the chain's head
 * (src/bot/lp-position-accounting-ledger-build.js); so the pass finishes
 * its waiting events last. The rules for the figures themselves are in
 * src/bot/rebalance-activity-figures.js. This module gathers what they
 * need, and writes the result back:
 *
 * - the position's ledger, read once for all the waiting events
 *   (src/lib/lp-position-accounting-ledger-files.js); a ledger marked to
 *   be built again counts as none;
 * - what this install's rebalance log holds of its own rebalances: the
 *   prices each was recorded at, and what started it (`readLog`,
 *   src/bot/rebalance-log.js, handed in by the scan pass,
 *   src/bot/bot-recorder.js);
 * - historical prices at the rebalance's mint, asked for only when the
 *   log holds no record of the rebalance, or holds one whose two prices,
 *   with the operator's own prices applied, are not both above zero.
 *
 * The finished records go into the pool's event cache
 * (`updateCachedEvents`), into the bot's own list of the position's
 * events, and out to the dashboard as `rebalanceEvents`. Nothing here may
 * stop the pass: a failure is logged, and the events stay due for the
 * next pass to try again. An event whose mint the ledger is not built to
 * yet stays due too: the wallet's ledgers wait while a managed position
 * has no records yet, and write nothing when a file changed while they
 * were built, and the timer that starts a position's scan again runs one
 * while an event waits (`_needsLifetimeRescan`, src/bot/bot-loop.js).
 */

const config = require("../lib/config");
const { log } = require("../lib/log");
const { compositeKey } = require("../lib/bot-config-v2");
const { readLedger } = require("../lib/lp-position-accounting-ledger-files");
const { emojiId, scanLogCtx } = require("./logger");
const _epochCache = require("./epoch-cache");
const { updateCachedEvents } = require("./pool-scanner");
const { fetchHistoricalPriceGecko } = require("./price-fetcher");
const {
  finishRebalanceFigures,
  loggedRebalanceFigures,
} = require("./rebalance-activity-figures");

/** The position's two coins, as its log lines name them. */
function _label(position) {
  const ctx = scanLogCtx(position);
  return ctx.t0Sym + "/" + ctx.t1Sym;
}

/**
 * The position's LP Position Accounting Ledger, or null when it has none
 * yet, or has one marked to be built again (`rebuildRequested`): figures
 * are never finished from a ledger that is to be built anew. Its file is
 * named for the NFT the position has now.
 *
 * @param {object} o  `finishPassRebalanceFigures`' options.
 * @returns {{lastBlock: number, entries: object[]}|null}
 */
function _ledgerOf(o) {
  const tokenId = o.botState?.activePosition?.tokenId ?? o.position.tokenId;
  const ledger = readLedger(
    compositeKey(
      config.CHAIN_NAME,
      o.address,
      config.POSITION_MANAGER,
      tokenId,
    ),
  );
  return ledger?.rebuildRequested === true ? null : ledger;
}

/** What `finishRebalanceFigures` reads, from the pass and `app-data/`. */
function _context(o, label) {
  const { position, address } = o;
  const logged = loggedRebalanceFigures(o.readLog(), {
    chain: config.CHAIN_NAME,
    contract: config.POSITION_MANAGER,
    wallet: address,
  });
  const known = o.epochKey !== null && o.epochKey !== undefined;
  const lifetimeHodl = known
    ? _epochCache.getCachedLifetimeHodl(o.epochKey)
    : null;
  const poolAddress = lifetimeHodl?.poolAddress ?? o.botState?.poolAddress;
  return {
    token0: position.token0,
    token1: position.token1,
    decimals0: position.decimals0,
    decimals1: position.decimals1,
    ledger: _ledgerOf(o),
    logged,
    historicalPrices: (ev) =>
      fetchHistoricalPriceGecko(poolAddress, ev.timestamp, {
        token0Address: position.token0,
        token1Address: position.token1,
        blockNumber: ev.blockNumber,
      }),
    getConfig: o.botState?._getConfig,
    onNoMint: (ev) =>
      log.warn(
        "[bot] %s NFT #%s → #%s %s: the position's LP Position Accounting Ledger is built past this rebalance and holds no mint of NFT #%s, so its Activity Log figures stay unknown",
        label,
        ev.oldTokenId,
        ev.newTokenId,
        emojiId(String(ev.newTokenId)),
        ev.newTokenId,
      ),
    onFinishFailure: (ev, err) =>
      log.warn(
        "[bot] %s NFT #%s → #%s %s: Activity Log figures not finished this pass, left for the next: %s",
        label,
        ev.oldTokenId,
        ev.newTokenId,
        emojiId(String(ev.newTokenId)),
        err.message,
      ),
  };
}

/** One log line for each finished event, with its figures. */
function _logFinished(finished, label) {
  for (const done of finished.values()) {
    const pct = done.historical?.impermanentLossGainPct;
    log.info(
      "[bot] %s NFT #%s → #%s %s: Activity Log figures finished from the position's ledger: before %s, after %s, left between tries %s, Historical %s",
      label,
      done.oldTokenId,
      done.newTokenId,
      emojiId(String(done.newTokenId)),
      JSON.stringify(done.beforeRebalance),
      JSON.stringify(done.afterRebalance),
      done.leftBetweenTries === null
        ? "none"
        : JSON.stringify(done.leftBetweenTries),
      typeof pct === "number" ? pct.toFixed(4) + "%" : "unknown",
    );
  }
}

/**
 * Finish this pass's waiting Rebalance events, and publish the result.
 *
 * @param {object} o
 * @param {object[]} o.events  The bot's own list of the position's
 *   rebalance events; finished records replace the waiting ones in it.
 * @param {object} o.position  The live position: tokens and decimals.
 * @param {string} o.address  The wallet.
 * @param {object|null} o.epochKey  The pool's epoch-cache key.
 * @param {object} [o.botState]  For the NFT the position has now, its
 *   price overrides, and the pool's address when the epoch cache lacks
 *   it.
 * @param {Function} o.updateState  Publishes a bot-state patch.
 * @param {Function} o.readLog  Reads the rebalance log.
 * @returns {Promise<void>}
 */
async function finishPassRebalanceFigures(o) {
  const label = _label(o.position);
  try {
    const due = o.events.filter((e) => e?.figuresDue === true);
    if (due.length === 0) return;
    const ctx = _context(o, label);
    const finished = await finishRebalanceFigures(due, ctx);
    const waiting = due.filter(
      (e) => ctx.ledger === null || ctx.ledger.lastBlock < e.blockNumber,
    ).length;
    if (waiting > 0)
      log.info(
        "[bot] %s: %d Rebalance entr%s still wait%s for Activity Log figures: the position's LP Position Accounting Ledger is not built to %s mint yet. The next scan pass tries again.",
        label,
        waiting,
        waiting === 1 ? "y" : "ies",
        waiting === 1 ? "s" : "",
        waiting === 1 ? "its" : "their",
      );
    if (finished.size === 0) return;
    await updateCachedEvents(o.position, o.address, finished);
    o.events.forEach((e, i) => {
      const done = finished.get(e.txHash);
      if (done !== undefined) o.events[i] = done;
    });
    o.updateState({ rebalanceEvents: [...o.events] });
    _logFinished(finished, label);
  } catch (err) {
    log.warn(
      "[bot] %s: Activity Log figures not finished this pass, left for the next: %s",
      label,
      err.message,
    );
  }
}

module.exports = { finishPassRebalanceFigures };
