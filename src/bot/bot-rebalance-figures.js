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
 * - from the pool's epoch cache (src/bot/epoch-cache.js): each closed
 *   NFT's period, which the epoch rebuild earlier in this same pass has
 *   brought up to date, for the coins the old NFT's liquidity gave back;
 *   and the Lifetime results, for the additions to an NFT another wallet
 *   paid for, the mint of an NFT sent here among them;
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
 * while an event waits (`_needsLifetimeRescan`, src/bot/bot-loop.js). So
 * does an event whose old NFT has no closed period in the epoch cache
 * yet, as when the epoch rebuild could not read its history this pass.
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

/**
 * The coins a closed NFT's liquidity gave back, as its period in the
 * epoch cache keeps them (`drained`, src/bot/epoch-reconstructor.js):
 * undefined while the cache holds no period for the NFT, null when its
 * period does not hold them.
 */
function _drainedOf(epochs, tokenId) {
  const list = epochs?.closedEpochs;
  if (!Array.isArray(list)) return undefined;
  const period = list.find((e) => e?.tokenId === String(tokenId));
  if (period === undefined) return undefined;
  return period.drained ?? null;
}

/**
 * The additions to one NFT another wallet paid for, as the Lifetime
 * results keep them (src/bot/lifetime-hodl.js), each in the tokens'
 * smallest units.
 */
function _paidElsewhereInto(lifetimeHodl, tokenId) {
  const list = lifetimeHodl?.deposits;
  if (!Array.isArray(list)) return [];
  return list.filter((d) => String(d?.tokenId) === String(tokenId));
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
  const epochs = known ? _epochCache.getCachedEpochs(o.epochKey) : null;
  const poolAddress = lifetimeHodl?.poolAddress ?? o.botState?.poolAddress;
  return {
    token0: position.token0,
    token1: position.token1,
    decimals0: position.decimals0,
    decimals1: position.decimals1,
    ledger: _ledgerOf(o),
    logged,
    drainedOf: (tokenId) => _drainedOf(epochs, tokenId),
    paidElsewhereInto: (tokenId) => _paidElsewhereInto(lifetimeHodl, tokenId),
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
    onNoCoinsOut: (ev) =>
      log.warn(
        "[bot] %s NFT #%s → #%s %s: the epoch cache's period for NFT #%s does not hold the coins its liquidity gave back, so the rebalance's Activity Log figures stay unknown; Reload Current Position works them out",
        label,
        ev.oldTokenId,
        ev.newTokenId,
        emojiId(String(ev.newTokenId)),
        ev.oldTokenId,
      ),
    onMoreThanOnePosition: (ev, beside) =>
      log.info(
        '[bot] %s NFT #%s → #%s %s: no Activity Log figure, since the pool held more than one of the wallet\'s positions at once: NFT #%s was opened while NFT #%s still held its coins. The entry reads "(> 1 position per pool)".',
        label,
        ev.oldTokenId,
        ev.newTokenId,
        emojiId(String(ev.newTokenId)),
        beside.opened,
        beside.stillOpen,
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

/** A Historical figure for the log: percent and dollars, or "unknown". */
function _historicalText(historical) {
  const pct = historical?.impermanentLossGainPct;
  const usd = historical?.impermanentLossGainUsd;
  if (typeof pct !== "number" || typeof usd !== "number") return "unknown";
  return `${pct.toFixed(4)}% ($${usd.toFixed(2)})`;
}

/**
 * One log line for each finished event, with its figures. An event
 * finished with no figure because the pool held more than one of the
 * wallet's positions has its own line already (`onMoreThanOnePosition`).
 */
function _logFinished(finished, label) {
  for (const done of finished.values()) {
    if (done.moreThanOnePositionInPool === true) continue;
    log.info(
      "[bot] %s NFT #%s → #%s %s: Activity Log figures finished: old NFT's coins in %s, out %s; from the position's ledger, before the swaps %s, after %s, left between tries %s; crystallized impermanent loss/gain, Historical %s",
      label,
      done.oldTokenId,
      done.newTokenId,
      emojiId(String(done.newTokenId)),
      JSON.stringify(done.oldNftCoinsIn),
      JSON.stringify(done.oldNftCoinsOut),
      JSON.stringify(done.beforeRebalance),
      JSON.stringify(done.afterRebalance),
      done.leftBetweenTries === null
        ? "none"
        : JSON.stringify(done.leftBetweenTries),
      _historicalText(done.historical),
    );
  }
}

/**
 * One line for the events still waiting for one reason, when any are.
 * @param {string} label  The position, for the log.
 * @param {number} count  How many wait.
 * @param {(one: boolean) => string} why  The reason, for one event or
 *   for more than one.
 */
function _logStillWaiting(label, count, why) {
  if (count === 0) return;
  const one = count === 1;
  log.info(
    "[bot] %s: %d Rebalance entr%s still wait%s for Activity Log figures: %s. The next scan pass tries again.",
    label,
    count,
    one ? "y" : "ies",
    one ? "s" : "",
    why(one),
  );
}

/**
 * Say how many of the due events are left waiting, and for what: the
 * position's ledger, not built to their mint yet, or the old NFT's
 * closed period, which the epoch rebuild has not built yet.
 */
function _logWaiting(due, finished, ctx, label) {
  const built = (e) =>
    ctx.ledger !== null && ctx.ledger.lastBlock >= e.blockNumber;
  const noPeriod = (e) =>
    built(e) &&
    !finished.has(e.txHash) &&
    ctx.drainedOf(e.oldTokenId) === undefined;
  _logStillWaiting(
    label,
    due.filter((e) => !built(e)).length,
    (one) =>
      `the position's LP Position Accounting Ledger is not built to ${one ? "its" : "their"} mint yet`,
  );
  _logStillWaiting(
    label,
    due.filter(noPeriod).length,
    (one) =>
      `the epoch cache holds no closed period for ${one ? "its old NFT" : "their old NFTs"} yet`,
  );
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
    _logWaiting(due, finished, ctx, label);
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
