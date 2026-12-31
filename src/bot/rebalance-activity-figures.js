"use strict";

/**
 * @file src/bot/rebalance-activity-figures.js
 * @module rebalance-activity-figures
 * @description
 * The figures a Rebalance entry in the Activity Log keeps on its event
 * record: the impermanent loss or gain the rebalance crystallized, in
 * dollars and as a percent, at the rebalance's own prices (`historical`),
 * and the coins it is worked out from (`crystallizedIl`,
 * src/lib/coin-value.js). Those are every coin that went into the old NFT
 * and every coin its liquidity gave back (`oldNftCoinsIn`,
 * `oldNftCoinsOut`), and the position's own coins before the rebalance's
 * swaps and after them (`beforeRebalance`, `afterRebalance`), with those
 * that left between two of its tries (`leftBetweenTries`). The dashboard
 * shows the stored figure as Historical, and works out Current from the
 * same coins at today's prices.
 *
 * **Where the coins come from.** The coins around the swaps come from the
 * position's LP Position Accounting Ledger
 * (src/bot/rebalance-ledger-coins.js). A rebalance mints with the
 * wallet's whole balance of its pool's two coins, and the wallet can hold
 * a deposit that waits and, of a coin two positions hold, the other
 * position's coins. The ledger holds the position's own and no other. It
 * holds every swap made on them since coins last went into the position,
 * so a rebalance that took more than one try, or that the owner finished
 * by hand, counts each try's swaps. No reading of the wallet is used.
 * The coins into the old NFT come from the same ledger, for its mint and
 * each addition the position's own transactions made, and from the
 * Lifetime results for those another wallet paid for, such as the mint of
 * an NFT sent here (src/bot/lifetime-hodl.js). The coins out come from
 * the old NFT's closed period in the epoch cache, which the epoch rebuild
 * of the same scan pass reads from its DecreaseLiquidity events
 * (src/bot/epoch-reconstructor.js). Nothing here reads the chain.
 *
 * **Finishing an entry.** A Rebalance event waiting for its figures
 * carries `figuresDue: true`: one the bot made, from the moment it
 * succeeds, and one the event scanner read fresh from the chain, after a
 * Reload or on a position's first scan (src/bot/event-scanner.js). A scan
 * pass builds the wallet's ledgers, and `finishRebalanceFigures` works
 * each waiting event out right after:
 *
 * - its coins come from the ledger, once the ledger is built to the
 *   event's mint block, and from the old NFT's closed period, once the
 *   epoch rebuild has built it. Until then the event stays due;
 * - its prices come from this install's rebalance log, with the
 *   operator's price overrides applied, else from the historical-price
 *   lookup at the new NFT's mint block, which the epoch rebuild has
 *   usually already cached.
 *
 * A rebalance stores no Historical figure as it is made: the ledger
 * holds its swaps only once the scan that follows has read them. A
 * ledger built past the mint that holds no mint of the new NFT, an old
 * NFT's period that does not hold the coins its liquidity gave back, or
 * a price that does not come back, finishes the entry with those figures
 * null, which the dashboard shows as dashes, rather than asking again on
 * every pass. Reload Current Position reads every event again, so each
 * is due once more, and is worked out again from the ledger that reload
 * builds.
 *
 * **More than one position in the pool.** The figure compares what went
 * into the old NFT with what its liquidity gave back, which says what
 * the rebalance crystallized only while the position's coins are in one
 * NFT at a time. An NFT opened while the NFT before it still held its
 * coins shared the pool with it (`nftsOpenedBesideAnother`,
 * src/bot/rebalance-ledger-coins.js). An entry whose old NFT or new NFT
 * was opened that way is finished with no figure and the mark
 * `moreThanOnePositionInPool`, which the dashboard shows as
 * "(> 1 position per pool)" in place of a figure or a dash. The check
 * reads the ledger alone and nothing from the chain. It is made each
 * time the bot tries to work out an entry's figure: once for most
 * entries, and again for an entry whose figure could not be worked out
 * at the first try. The ledger is walked at most once in a pass, however
 * many entries are checked. An entry the check does not
 * catch keeps its figure as it is worked out, whatever its size: the
 * dashboard shows "(likely > 1 position per pool)" in place of a loss
 * of more than 10,000% (src/client/web/js/dashboard-activity-figures.js).
 */

const {
  crystallizedIl,
  coinsFromUnits,
  isPositiveNumber,
} = require("../lib/coin-value");
const { sameHex } = require("./nft-move-rules");
const { applyPriceOverrides, pricesOrZero } = require("./price-overrides");
const { isPlainObject } = require("../lib/plain-object");
const {
  rebalanceCoinsFromLedger,
  coinsIntoNft,
  nftsOpenedBesideAnother,
} = require("./rebalance-ledger-coins");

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
 * entry, which shows a dash for each unknown figure, from one whose
 * record holds no figures, which reads "Figures: Not Recorded"
 * (`_rebalanceView`, src/client/web/js/dashboard-activity-figures.js).
 *
 * @param {object} entry  The record to finish.
 * @param {object} figures  `oldNftCoinsIn`, `oldNftCoinsOut`,
 *   `beforeRebalance`, `afterRebalance` and `leftBetweenTries`, each null
 *   when unknown or, for the coins that left, when there are none;
 *   `historical`, `{impermanentLossGainPct, impermanentLossGainUsd}`,
 *   left out when the figure is not known; `trigger`, what started the
 *   rebalance, put in when it is known; and `moreThanOnePositionInPool`,
 *   true for an entry that gets no figure because one of its two NFTs
 *   was opened while the NFT before it still held its coins. The record
 *   holds that mark only when `figures` does.
 * @returns {object}  A new record; `entry` is left as it was.
 */
function withFinishedFigures(entry, figures) {
  const merged = {
    ...entry,
    oldNftCoinsIn: figures.oldNftCoinsIn ?? null,
    oldNftCoinsOut: figures.oldNftCoinsOut ?? null,
    beforeRebalance: figures.beforeRebalance ?? null,
    afterRebalance: figures.afterRebalance ?? null,
    leftBetweenTries: figures.leftBetweenTries ?? null,
    historical: figures.historical ?? {
      impermanentLossGainPct: null,
      impermanentLossGainUsd: null,
    },
  };
  if (typeof figures.trigger === "string") merged.trigger = figures.trigger;
  if (figures.moreThanOnePositionInPool === true)
    merged.moreThanOnePositionInPool = true;
  else delete merged.moreThanOnePositionInPool;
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
 * Every coin that went into the rebalance's old NFT and every coin its
 * liquidity gave back, as whole coins. In: its mint and each later
 * addition, those the position's own transactions made as its ledger
 * records them, and those another wallet paid for as the Lifetime
 * results keep them. Out: as the NFT's closed period keeps them.
 * @returns {{oldNftCoinsIn: object, oldNftCoinsOut: object}|null|undefined}
 *   Undefined while the epoch cache holds no closed period for the old
 *   NFT; null when its period does not hold the coins out.
 */
function _oldNftCoins(ev, ctx) {
  const drained = ctx.drainedOf(ev.oldTokenId);
  if (drained === undefined || drained === null) return drained;
  const into = coinsIntoNft(ctx.ledger.entries, ev.oldTokenId, ctx);
  for (const addition of ctx.paidElsewhereInto(ev.oldTokenId)) {
    into[0] += BigInt(addition.raw0);
    into[1] += BigInt(addition.raw1);
  }
  const whole = (u0, u1) =>
    coinsFromUnits(u0, u1, ctx.decimals0, ctx.decimals1);
  return {
    oldNftCoinsIn: whole(into[0], into[1]),
    oldNftCoinsOut: whole(drained.raw0, drained.raw1),
  };
}

/** The Historical figure: dollars and percent, each null when unknown. */
function _historical(coins, nft, prices) {
  const il = crystallizedIl(
    {
      coinsIn: nft.oldNftCoinsIn,
      coinsOut: nft.oldNftCoinsOut,
      beforeRebalance: coins.beforeRebalance,
      afterRebalance: coins.afterRebalance,
      leftBetweenTries: coins.leftBetweenTries,
    },
    prices?.price0,
    prices?.price1,
  );
  return {
    impermanentLossGainPct: il === null ? null : il.pct,
    impermanentLossGainUsd: il === null ? null : il.usd,
  };
}

/**
 * The NFTs of the position's ledger that were opened while the NFT
 * before still held its coins, found by one walk of the ledger the first
 * time they are asked for, and handed back as found after that: at most
 * one walk in a pass, however many events are checked, and none when no
 * due event's mint is within the ledger.
 * @returns {() => Map<string, string>}  See `nftsOpenedBesideAnother`.
 */
function _openedBesideOnce(ctx) {
  let beside = null;
  return () => {
    if (beside === null) beside = nftsOpenedBesideAnother(ctx.ledger.entries);
    return beside;
  };
}

/**
 * The NFT of a Rebalance event that was opened while the NFT before it
 * still held its coins, with that earlier NFT: the event's old NFT, else
 * its new one.
 * @returns {{opened: string, stillOpen: string}|null}  Null when neither
 *   was opened that way.
 */
function _openedBesideAnother(ev, beside) {
  for (const opened of [String(ev.oldTokenId), String(ev.newTokenId)]) {
    const stillOpen = beside.get(opened);
    if (stillOpen !== undefined) return { opened, stillOpen };
  }
  return null;
}

/**
 * Work out one due event's figures, or answer null to leave it due: the
 * position has no ledger yet, its ledger is not built to the event's
 * mint, or the old NFT has no closed period yet. An event with an NFT
 * opened while the NFT before it still held its coins is finished with
 * its mark and no figure, before anything else is worked out.
 * @returns {Promise<object|null>}  The finished event record.
 */
async function _finishOne(ev, ctx, openedBeside) {
  const ledger = ctx.ledger;
  if (!isPlainObject(ledger) || ledger.lastBlock < ev.blockNumber) return null;
  const logged = ctx.logged.get(String(ev.newTokenId));
  const trigger = _triggerOf(ev, logged);
  const besideAnother = _openedBesideAnother(ev, openedBeside());
  if (besideAnother !== null) {
    ctx.onMoreThanOnePosition?.(ev, besideAnother);
    return withFinishedFigures(ev, {
      trigger,
      moreThanOnePositionInPool: true,
    });
  }
  const coins = rebalanceCoinsFromLedger(ledger.entries, {
    newTokenId: ev.newTokenId,
    token0: ctx.token0,
    token1: ctx.token1,
    decimals0: ctx.decimals0,
    decimals1: ctx.decimals1,
  });
  if (coins === null) {
    ctx.onNoMint?.(ev);
    return withFinishedFigures(ev, { trigger });
  }
  const nft = _oldNftCoins(ev, ctx);
  if (nft === undefined) return null;
  if (nft === null) {
    ctx.onNoCoinsOut?.(ev);
    return withFinishedFigures(ev, { ...coins, trigger });
  }
  const prices = await _pricesFor(ev, logged, ctx);
  return withFinishedFigures(ev, {
    ...coins,
    ...nft,
    historical: _historical(coins, nft, prices),
    trigger,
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
 * @param {(tokenId: string) => ({raw0: string, raw1: string}|null|undefined)}
 *   ctx.drainedOf  The coins a closed NFT's liquidity gave back, as its
 *   period in the epoch cache keeps them: undefined while there is no
 *   period for it, null when its period does not hold them.
 * @param {(tokenId: string) => Array<{raw0: string, raw1: string}>}
 *   ctx.paidElsewhereInto  The additions to an NFT another wallet paid
 *   for, as the Lifetime results keep them.
 * @param {(ev: object) => Promise<{price0: number, price1: number}>}
 *   ctx.historicalPrices  The two coins' prices at an event's mint.
 * @param {Function} [ctx.getConfig]  The position's settings, for the
 *   price overrides.
 * @param {Function} [ctx.onNoMint]  Told of each event whose mint the
 *   ledger, built past it, does not hold.
 * @param {Function} [ctx.onNoCoinsOut]  Told of each event whose old
 *   NFT's period does not hold the coins its liquidity gave back.
 * @param {Function} [ctx.onMoreThanOnePosition]  Told of each event
 *   finished with no figure because one of its two NFTs was opened while
 *   the NFT before it still held its coins, with `{opened, stillOpen}`:
 *   that NFT, and the one that still held its coins.
 * @param {Function} [ctx.onFinishFailure]  Told of each event a failure
 *   left due, such as a price lookup that threw.
 * @returns {Promise<Map<string, object>>}  Finished records by
 *   transaction hash; an event left out stays due.
 */
async function finishRebalanceFigures(events, ctx) {
  const finished = new Map();
  const openedBeside = _openedBesideOnce(ctx);
  for (const ev of Array.isArray(events) ? events : []) {
    if (!isPlainObject(ev) || ev.figuresDue !== true) continue;
    /*-
     *  Each event on its own, so one whose working out throws stays due
     *  for the next pass without holding back the others.
     */
    try {
      const done = await _finishOne(ev, ctx, openedBeside);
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
