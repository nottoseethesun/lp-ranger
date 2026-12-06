"use strict";

/**
 * @file src/bot/event-scanner-cache.js
 * @module eventScannerCache
 * @description
 * The load of a pool's cached rebalance history, and the block the next
 * scan starts from (`loadCache`), for the event scanner
 * (src/bot/event-scanner.js), which sits at its `max-lines: 500` cap.
 *
 * A cached history is read on from the block after its `lastBlock`, so a
 * scan reads only what is new. Two kinds of cache are read again from the
 * start instead, since what they hold cannot be trusted:
 *
 * - one without `mintSchemaVersion: 2`, whose first-mint fields may miss
 *   an NFT sent to the wallet from another;
 * - one holding a rebalance record with no block, which cannot place its
 *   mint.
 *
 * A history read from the chain carries every record's block, so each is
 * read again once.
 */

const { log } = require("../lib/log");

/**
 * Load cached scan results and determine where to resume scanning.
 * @param {object|null} cache  The pool's cache store, or null for none.
 * @param {string}      cacheKey  The entry's key.
 * @param {number}      fromBlock  Where a scan from the start begins.
 * @returns {Promise<{cachedEvents: object[], scanFrom: number}>}  The
 *   cached rebalance records, with the first-mint fields hung on the
 *   array, and the block the scan starts from.
 */
async function loadCache(cache, cacheKey, fromBlock) {
  if (!cache) return { cachedEvents: [], scanFrom: fromBlock };
  const cached = await cache.get(cacheKey);
  if (cached && cached.events && cached.lastBlock) {
    /*- A cache without `mintSchemaVersion: 2` can carry a
     *  `firstMintTimestamp` that reflects only the earliest DIRECT mint
     *  and misses any NFT minted elsewhere that arrived by Transfer from
     *  another wallet. For a pool whose oldest resident NFT was minted
     *  elsewhere, `poolFirstMintDate` would then be the latest
     *  rebalance's arrival, and Lifetime Days would collapse to days for
     *  a year-old position. So the whole entry is dropped and the pool
     *  read again from `fromBlock`. Every cache written carries
     *  `mintSchemaVersion: 2`, so later runs read on from it. */
    if (cached.mintSchemaVersion !== 2) {
      log.info(
        "[event-scanner] the cached history has no mintSchemaVersion 2 (%s events, firstMintTs=%s), so the pool's history is read again from block %d",
        cached.events?.length ?? 0,
        cached.firstMintTimestamp ?? "null",
        fromBlock,
      );
      return { cachedEvents: [], scanFrom: fromBlock };
    }
    /*- A rebalance recorded with no block cannot place its mint. The
     *  check that the position's LP Position Accounting Ledger is built
     *  past its last move would pass that rebalance by (`lastMoveBlock`,
     *  src/bot/lp-position-accounting-ledger-figures.js), and the
     *  Rebalance entry's figures would wait for a block never named. The
     *  chain names every block, so the pool's history is
     *  read again, once: every record that read writes carries its block.
     *  Such a record can only be the bot's own append of a rebalance whose
     *  result named no block (`appendToPoolCache`, src/bot/pool-scanner.js). */
    const noBlock = cached.events.filter(
      (e) => !(typeof e?.blockNumber === "number" && e.blockNumber > 0),
    ).length;
    if (noBlock > 0) {
      log.info(
        "[event-scanner] %d cached rebalance record(s) name no block, so the pool's history is read again from block %d",
        noBlock,
        fromBlock,
      );
      return { cachedEvents: [], scanFrom: fromBlock };
    }
    const evts = cached.events;
    if (cached.firstMintTimestamp)
      evts.firstMintTimestamp = cached.firstMintTimestamp;
    if (cached.firstMintBlockNumber)
      evts.firstMintBlockNumber = cached.firstMintBlockNumber;
    /*- Absent on a cache that holds no first mint's id.  Consumers
     *  treat a missing id as "cannot attribute the first mint" and fall
     *  back to reading it from chain, so such a cache degrades rather
     *  than mis-attributing. */
    if (cached.firstMintTokenId)
      evts.firstMintTokenId = cached.firstMintTokenId;
    /*- Where that NFT came to the wallet, kept so a scan with nothing new
     *  writes it back. Absent on a history that records none: a position's
     *  LP Position Accounting Ledger then starts at the mint. */
    if (cached.firstArrivalBlock)
      evts.firstArrivalBlock = cached.firstArrivalBlock;
    if (cached.chainFirstTokenId) {
      evts.chainFirstTokenId = cached.chainFirstTokenId;
      evts.chainFirstMintBlock = cached.chainFirstMintBlock;
      evts.chainFirstMintTimestamp = cached.chainFirstMintTimestamp;
    }
    /*- The pool's address, kept so a scan given none writes it back
     *  (`scanRebalanceHistory`, src/bot/event-scanner.js). */
    if (cached.poolAddress) evts.poolAddress = cached.poolAddress;
    return { cachedEvents: evts, scanFrom: cached.lastBlock + 1 };
  }
  return { cachedEvents: [], scanFrom: fromBlock };
}

module.exports = { loadCache };
