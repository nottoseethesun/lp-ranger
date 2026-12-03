/**
 * @file event-scanner.js
 * @module eventScanner
 * @description
 * Scans on-chain Transfer events from the NonfungiblePositionManager to build
 * a history of rebalance events for a given wallet.  Queries Transfer events in
 * chunks and pairs out/in transfers that fall within `rebalancePairingWindowSec`
 * of each other to form RebalanceEvent records.
 *
 * Results are cached to disk via {@link createCacheStore} so that the expensive
 * lookback over `historyLookbackYears` (thousands of rpc queries) is only
 * performed once.  Subsequent calls scan only the new blocks since the last
 * cached scan and merge results. The cache is a pure performance
 * optimisation — delete it and the scanner rebuilds from the blockchain.
 *
 * There is no per-chunk delay: rate limiting is global and lives in
 * src/bot/rpc-request-manager.js, which paces individual requests. The chunk
 * size comes from the shared chunker, which reads `getLogsChunkSize` from
 * bot-config-defaults.json, an operator's copy applied.
 */

"use strict";

const { log } = require("../lib/log");
const { readBotConfigDefaults } = require("../lib/bot-config-defaults");
const { historyFloorBlock } = require("./history-lookback");
const { scanChunked, _DEFAULT_CHUNK_SIZE } = require("./get-logs-chunked");
const { PM_ABI } = require("./pm-abi");
const { getPoolCreationBlockCached } = require("./pool-creation-block");
const {
  resolveFirstMintWithForeign,
  resolveChainFirstMint,
  lastMintHeld,
} = require("./event-scanner-mint-lookup");

// Most seconds between a paired Transfer-out and Transfer-in.
const _PAIRING_WINDOW_SEC = readBotConfigDefaults().rebalancePairingWindowSec;

/**
 * @typedef {object} RebalanceEvent
 * @property {number}  index       - 1-based sequence number.
 * @property {number}  timestamp   - Unix seconds of the mint transaction.
 * @property {string}  dateStr     - ISO 8601 date string.
 * @property {string}  oldTokenId  - NFT ID of the closed position.
 * @property {string}  newTokenId  - NFT ID of the new position.
 * @property {string}  txHash      - Transaction hash of the mint.
 * @property {number}  blockNumber - Block number of the mint.
 */

/**
 * Fetch the Transfer events into and out of the wallet in one window, as
 * two queries run together. Errors are not caught: the shared chunker
 * must see them to recognise a block-range-cap rejection.
 * @param {object} contract - ethers Contract bound to the position manager.
 * @param {string} walletAddress - Checksummed wallet address.
 * @param {number} fromBlock - Start of range (inclusive).
 * @param {number} toBlock   - End of range (inclusive).
 * @returns {Promise<object[]>} Raw ethers event objects.
 */
async function queryChunk(contract, walletAddress, fromBlock, toBlock) {
  /*- Errors are NOT caught here.  Catching one and returning an empty
   *  chunk would hide it from the shared chunker, which is the only
   *  layer that can recognise a block-range-cap rejection and report it
   *  as one; the scan would just come back short.
   *
   *  `scanChunks` calls this through `scanChunked` with
   *  `bestEffort: true`, so a failed window is still logged and skipped
   *  — but a cap rejection surfaces as the error naming the setting to
   *  change. */
  const filterIn = contract.filters.Transfer(null, walletAddress);
  const filterOut = contract.filters.Transfer(walletAddress, null);
  const [eventsIn, eventsOut] = await Promise.all([
    contract.queryFilter(filterIn, fromBlock, toBlock),
    contract.queryFilter(filterOut, fromBlock, toBlock),
  ]);
  return [...eventsIn, ...eventsOut];
}

/**
 * Resolve block timestamps for unique block numbers via the provider.
 * @param {object} provider - ethers provider.
 * @param {number[]} blockNumbers - Block numbers (may contain duplicates).
 * @returns {Promise<Map<number, number>>} blockNumber to Unix timestamp.
 */
async function fetchTimestamps(provider, blockNumbers) {
  const map = new Map();
  const unique = [...new Set(blockNumbers)];
  for (let i = 0; i < unique.length; i += 20) {
    const batch = unique.slice(i, i + 20);
    const blocks = await Promise.all(
      batch.map((n) => provider.getBlock(n).catch(() => null)),
    );
    blocks.forEach((b, idx) => {
      if (b) map.set(batch[idx], b.timestamp);
    });
  }
  return map;
}

/**
 * Pair transfers to form rebalance records.  Supports two patterns:
 *   1. Burn+Mint: Transfer-out (wallet→0x0) followed by Transfer-in (0x0→wallet)
 *      within `rebalancePairingWindowSec`.
 *   2. Consecutive mints: When the rebalancer does not burn the old NFT
 *      (just removes liquidity), consecutive Transfer-in events from 0x0
 *      represent rebalances — each new mint replaces the previous position.
 *      The first mint here replaces the last one an earlier scan read,
 *      when the caller names it: a scan that continues from a cache does
 *      not read that mint again.
 * @param {object[]} transfers - Sorted transfer descriptors.
 * @param {string|null} [heldBefore] - The NFT minted last among those the
 *   cache already holds (`lastMintHeld`), or null for none.
 * @returns {RebalanceEvent[]}
 */
function pairTransfers(transfers, heldBefore = null) {
  const results = [];
  const used = new Set();
  const ZERO = "0x0000000000000000000000000000000000000000";

  // Pass 1: classic burn+mint pairing (out then in within window)
  for (let i = 0; i < transfers.length; i++) {
    const out = transfers[i];
    if (out.direction !== "out" || used.has(i)) continue;

    for (let j = i + 1; j < transfers.length; j++) {
      const inp = transfers[j];
      if (inp.direction !== "in" || used.has(j)) continue;
      if (inp.timestamp - out.timestamp > _PAIRING_WINDOW_SEC) break;

      used.add(i);
      used.add(j);
      results.push({
        index: 0,
        timestamp: inp.timestamp,
        dateStr: new Date(inp.timestamp * 1000).toISOString(),
        oldTokenId: out.tokenId,
        newTokenId: inp.tokenId,
        txHash: inp.txHash,
        blockNumber: inp.blockNumber,
      });
      break;
    }
  }

  // Pass 2: consecutive mint pairing (no burn — rebalancer drains old NFT)
  const mints = transfers.filter(
    (t, i) => !used.has(i) && t.direction === "in" && t.from === ZERO,
  );

  let replaced = heldBefore;
  for (const mint of mints) {
    if (replaced !== null)
      results.push({
        index: 0,
        timestamp: mint.timestamp,
        dateStr: new Date(mint.timestamp * 1000).toISOString(),
        oldTokenId: replaced,
        newTokenId: mint.tokenId,
        txHash: mint.txHash,
        blockNumber: mint.blockNumber,
      });
    replaced = mint.tokenId;
  }

  results.sort((a, b) => a.timestamp - b.timestamp);
  results.forEach((r, idx) => {
    r.index = idx + 1;
  });
  return results;
}

/**
 * Deduplicate raw events by txHash + logIndex.
 * @param {object[]} rawEvents
 * @returns {object[]}
 */
function deduplicateRawEvents(rawEvents) {
  const seen = new Set();
  return rawEvents.filter((e) => {
    const key = `${e.transactionHash}-${e.index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Convert raw ethers events into sorted transfer descriptors.
 * @param {object[]} unique        - Deduplicated event objects.
 * @param {string}   walletAddress - Wallet address (lowercase).
 * @param {Map}      tsMap         - Block number → timestamp map.
 * @returns {object[]}
 */
function buildTransferDescriptors(unique, walletAddress, tsMap) {
  const wallet = walletAddress.toLowerCase();
  return unique
    .map((e) => ({
      direction: e.args[1].toLowerCase() === wallet ? "in" : "out",
      tokenId: e.args[2].toString(),
      blockNumber: e.blockNumber,
      timestamp: tsMap.get(e.blockNumber) || 0,
      txHash: e.transactionHash,
      from: e.args[0].toLowerCase(),
      to: e.args[1].toLowerCase(),
    }))
    .filter((t) => t.timestamp > 0)
    .sort((a, b) => a.timestamp - b.timestamp || a.blockNumber - b.blockNumber);
}

/**
 * Look up the pool (token0/token1/fee) for each tokenId via positions().
 * @param {object} provider  ethers provider.
 * @param {object} ethersLib ethers library.
 * @param {string} positionManagerAddress  NonfungiblePositionManager address.
 * @param {string[]} tokenIds  Unique token IDs to look up.
 * @returns {Promise<Map<string, string>>}  tokenId → "token0-token1-fee" key.
 */
async function _lookupTokenPools(
  provider,
  ethersLib,
  positionManagerAddress,
  tokenIds,
) {
  const pm = new ethersLib.Contract(positionManagerAddress, PM_ABI, provider);
  const map = new Map();
  for (let i = 0; i < tokenIds.length; i += 10) {
    const batch = tokenIds.slice(i, i + 10);
    const results = await Promise.all(
      batch.map((id) => pm.positions(id).catch(() => null)),
    );
    for (let j = 0; j < results.length; j++) {
      if (results[j]) {
        const r = results[j];
        map.set(
          batch[j],
          `${r[2].toLowerCase()}-${r[3].toLowerCase()}-${Number(r[4])}`,
        );
      }
    }
  }
  return map;
}

/**
 * Merge cached and new events, deduplicate by txHash, re-index.
 * @param {RebalanceEvent[]} cachedEvents
 * @param {RebalanceEvent[]} newEvents
 * @returns {RebalanceEvent[]}
 */
function mergeAndIndex(cachedEvents, newEvents) {
  const seenTx = new Set();
  const merged = [...cachedEvents, ...newEvents].filter((e) => {
    if (seenTx.has(e.txHash)) return false;
    seenTx.add(e.txHash);
    return true;
  });
  merged.sort((a, b) => a.timestamp - b.timestamp);
  merged.forEach((e, i) => {
    e.index = i + 1;
  });
  return merged;
}

/**
 * Resolve the starting block for a scan, applying pool-age optimisation.
 *
 * Routes through `getPoolCreationBlockCached`, so the pool's creation
 * block is looked up at most once per pool process-wide and kept on disk
 * for later restarts. A scan of a pool younger than the lookback then
 * starts where the pool does, not years before it.
 * `getPoolCreationBlockCached` returns `0` when the lookup fails, which
 * leaves the scan on the lookback's floor (the `creationBlock >
 * fromBlock` guard rejects the zero).
 *
 * @param {object} provider
 * @param {object} ethersLib
 * @param {number} fromBlock
 * @param {string|null} factoryAddress
 * @param {string|null} poolAddress
 * @param {function} [onProgress]
 * @param {AbortSignal} [signal]
 * @returns {Promise<number>}
 */
async function resolveFromBlock(
  provider,
  ethersLib,
  fromBlock,
  factoryAddress,
  poolAddress,
  onProgress,
  signal,
) {
  if (!factoryAddress || !poolAddress) return fromBlock;
  const creationBlock = await getPoolCreationBlockCached({
    provider,
    factoryAddress,
    poolAddress,
    onProgress,
    signal,
  });
  return creationBlock > fromBlock ? creationBlock : fromBlock;
}

/**
 * Load cached scan results and determine where to resume scanning.
 * @param {object|null} cache
 * @param {string}      cacheKey
 * @param {number}      fromBlock
 * @returns {Promise<{cachedEvents: RebalanceEvent[], scanFrom: number}>}
 */
async function loadCache(cache, cacheKey, fromBlock) {
  if (!cache) return { cachedEvents: [], scanFrom: fromBlock };
  const cached = await cache.get(cacheKey);
  if (cached && cached.events && cached.lastBlock) {
    /*- Schema migration: caches written before mintSchemaVersion 2
     *  (introduced with the "oldest-NFT true-mint" enhancement on the
     *  `enhanced-lifetime-days-detection` branch) can carry a
     *  `firstMintTimestamp` that reflects only the earliest DIRECT mint
     *  and misses any foreign-minted NFT that arrived by Transfer from
     *  another wallet.  A pool whose oldest resident NFT was minted
     *  elsewhere would end up with `poolFirstMintDate` set to the
     *  latest rebalance's arrival, and Lifetime Days would collapse
     *  (e.g. showing "1.23 days" for a year-old position — reported by
     *  user 2026-07-18).  Rather than trust the stale first-mint
     *  fields on an old-schema cache, drop the whole entry and force a
     *  full re-scan from `fromBlock`.  New caches are re-stamped with
     *  `mintSchemaVersion: 2` on write so subsequent runs remain
     *  incremental. */
    if (cached.mintSchemaVersion !== 2) {
      log.info(
        "[event-scanner] mintSchemaVersion migration: dropping old-schema cache (%s events, firstMintTs=%s) — forcing full re-scan from block %d",
        cached.events?.length ?? 0,
        cached.firstMintTimestamp ?? "null",
        fromBlock,
      );
      return { cachedEvents: [], scanFrom: fromBlock };
    }
    const evts = cached.events;
    if (cached.firstMintTimestamp)
      evts.firstMintTimestamp = cached.firstMintTimestamp;
    if (cached.firstMintBlockNumber)
      evts.firstMintBlockNumber = cached.firstMintBlockNumber;
    /*- Absent on caches written before this field existed.  Consumers
     *  treat a missing id as "cannot attribute the first mint" and fall
     *  back to reading it from chain, so an old cache degrades rather
     *  than mis-attributing. */
    if (cached.firstMintTokenId)
      evts.firstMintTokenId = cached.firstMintTokenId;
    if (cached.chainFirstTokenId) {
      evts.chainFirstTokenId = cached.chainFirstTokenId;
      evts.chainFirstMintBlock = cached.chainFirstMintBlock;
      evts.chainFirstMintTimestamp = cached.chainFirstMintTimestamp;
    }
    return { cachedEvents: evts, scanFrom: cached.lastBlock + 1 };
  }
  return { cachedEvents: [], scanFrom: fromBlock };
}

/**
 * Scan all chunks in a block range.
 * @param {object} contract
 * @param {string} walletAddress
 * @param {number} scanFrom
 * @param {number} currentBlock
 * @param {number} chunkSize
 * @returns {Promise<object[]>}
 */
async function scanChunks(
  contract,
  walletAddress,
  scanFrom,
  currentBlock,
  chunkSize,
  onProgress,
  label,
  signal,
) {
  /*- Thin wrapper over the shared chunker so one windowing loop exists
   *  in the codebase.  Pacing is no longer this function's business: it
   *  is global (src/bot/rpc-request-manager.js), which is the only level at
   *  which it can be correct — each window here issues TWO queries in
   *  parallel, so a per-window delay never bounded the request rate it
   *  appeared to bound.
   *
   *  `bestEffort` preserves this scanner's long-standing behaviour of
   *  logging a failed window and carrying on; `queryChunk` catches
   *  nothing, so the chunker is what logs and skips a failed window. */
  /*- Track where the first hole starts.  bestEffort keeps a flaky
   *  endpoint from failing a whole five-year scan, but the result is
   *  then incomplete, and the caller persists a "scanned through block
   *  N" marker.  Recording N as the head when a window was skipped
   *  means the gap is never revisited — the events in it stay missing
   *  until someone runs Reload Position by hand. */
  let firstGapFrom = null;
  const events = await scanChunked({
    fromBlock: scanFrom,
    toBlock: currentBlock,
    chunkSize,
    onProgress,
    signal,
    bestEffort: true,
    label,
    query: (from, to) => queryChunk(contract, walletAddress, from, to),
    onWindowError: (_err, from) => {
      if (firstGapFrom === null || from < firstGapFrom) firstGapFrom = from;
    },
  });
  /*- Attached rather than returned as a pair so the many existing
   *  callers that treat this as an array keep working. */
  events.firstGapFrom = firstGapFrom;
  return events;
}

/**
 * Build the cache key, appending pool info when pool filtering is active.
 * @param {string} walletAddress
 * @param {string} positionManagerAddress
 * @param {string|null} poolToken0  @param {string|null} poolToken1
 * @param {number|null} poolFee
 * @returns {string}
 */
function _buildCacheKey(
  walletAddress,
  positionManagerAddress,
  poolToken0,
  poolToken1,
  poolFee,
) {
  const base = `rebalance:${walletAddress.toLowerCase()}:${positionManagerAddress.toLowerCase()}`;
  if (poolToken0 && poolToken1 && poolFee !== null && poolFee !== undefined) {
    return `${base}:${poolToken0.toLowerCase()}-${poolToken1.toLowerCase()}-${poolFee}`;
  }
  return base;
}

/**
 * Filter transfer descriptors to only include tokenIds belonging to a target pool.
 * Prevents cross-pool consecutive mint pairing when a wallet has multiple pools.
 * @param {object} provider  @param {object} ethersLib
 * @param {string} positionManagerAddress
 * @param {object[]} transfers  Transfer descriptors.
 * @param {string} poolToken0  @param {string} poolToken1  @param {number} poolFee
 * @returns {Promise<object[]>}  Filtered transfers.
 */
async function _filterByPool(
  provider,
  ethersLib,
  positionManagerAddress,
  transfers,
  poolToken0,
  poolToken1,
  poolFee,
) {
  const tids = [...new Set(transfers.map((t) => t.tokenId))];
  const poolMap = await _lookupTokenPools(
    provider,
    ethersLib,
    positionManagerAddress,
    tids,
  );
  const target = `${poolToken0.toLowerCase()}-${poolToken1.toLowerCase()}-${poolFee}`;
  const filtered = transfers.filter((t) => poolMap.get(t.tokenId) === target);
  log.info(
    `[event-scanner] Pool filter: ${transfers.length} transfers → ${filtered.length} same-pool`,
  );
  return filtered;
}

/**
 * Process raw events into paired rebalance records, optionally filtering by pool.
 * @param {object} provider  @param {object} ethersLib
 * @param {object[]} rawEvents  Raw ethers event objects.
 * @param {string} walletAddress  @param {string} positionManagerAddress
 * @param {RebalanceEvent[]} cachedEvents  Previously cached events.
 * @param {object} poolFilter  { poolToken0, poolToken1, poolFee } or all nulls.
 * @returns {Promise<{merged: RebalanceEvent[], firstMintTimestamp: number|null}>}
 */
async function _processRawEvents(
  provider,
  ethersLib,
  rawEvents,
  walletAddress,
  positionManagerAddress,
  cachedEvents,
  poolFilter,
) {
  const unique = deduplicateRawEvents(rawEvents);
  const tsMap = await fetchTimestamps(
    provider,
    unique.map((e) => e.blockNumber),
  );
  let transfers = buildTransferDescriptors(unique, walletAddress, tsMap);

  const { poolToken0, poolToken1, poolFee, factoryAddress, poolAddress } =
    poolFilter;
  if (poolToken0 && poolToken1 && poolFee !== null && poolFee !== undefined) {
    transfers = await _filterByPool(
      provider,
      ethersLib,
      positionManagerAddress,
      transfers,
      poolToken0,
      poolToken1,
      poolFee,
    );
  }

  const ZERO = "0x0000000000000000000000000000000000000000";
  const newMints = transfers.filter(
    (t) => t.direction === "in" && t.from === ZERO,
  );
  const newOuts = transfers.filter((t) => t.direction === "out");
  /*-
   *  The mint before this window's first is not among its transfers when
   *  the scan continues from a cache, so the cache names it. Without it a
   *  rebalance this install did not make itself was never listed.
   */
  const heldBefore = lastMintHeld(cachedEvents, transfers);
  const paired = pairTransfers(transfers, heldBefore);
  /*- Diagnostic: surface when a new mint landed but produced no pair,
   *  as the chain's first mint does: no NFT came before it. */
  log.info(
    "[event-scanner] new transfers in window: mints=%d outs=%d → paired=%d",
    newMints.length,
    newOuts.length,
    paired.length,
  );
  if (newMints.length > 0 && paired.length === 0) {
    log.info(
      "[event-scanner] WARN: %d new mint(s) produced 0 rebalance pairs; tokenIds=%s",
      newMints.length,
      newMints.map((m) => m.tokenId).join(","),
    );
  }
  /*-
   *  A rebalance read fresh from the chain still needs its Activity Log
   *  figures, which the scan pass works out once it has the deposits
   *  (src/bot/rebalance-activity-figures.js). The merge below keeps the
   *  cached record of a rebalance the cache already holds, so only one
   *  new to it keeps this mark.
   */
  paired.forEach((e) => {
    e.figuresDue = true;
  });
  const merged = mergeAndIndex(cachedEvents, paired);
  const { firstMintTimestamp, firstMintBlockNumber, firstMintTokenId } =
    await resolveFirstMintWithForeign(
      provider,
      ethersLib,
      positionManagerAddress,
      cachedEvents,
      transfers,
      { factoryAddress, poolAddress },
    );
  if (firstMintTimestamp) merged.firstMintTimestamp = firstMintTimestamp;
  if (firstMintBlockNumber) merged.firstMintBlockNumber = firstMintBlockNumber;
  if (firstMintTokenId) merged.firstMintTokenId = firstMintTokenId;

  /*- The first link of the inferred chain, which per-day P&L needs and
   *  which the fields above do not always name — see
   *  resolveChainFirstMint. */
  const chainFirst = resolveChainFirstMint(cachedEvents, transfers);
  if (chainFirst.chainFirstTokenId) {
    merged.chainFirstTokenId = chainFirst.chainFirstTokenId;
    merged.chainFirstMintBlock = chainFirst.chainFirstMintBlock;
    merged.chainFirstMintTimestamp = chainFirst.chainFirstMintTimestamp;
  }
  return {
    merged,
    firstMintTimestamp,
    firstMintBlockNumber,
    firstMintTokenId,
    ...chainFirst,
  };
}

/**
 * Build a human-readable label for scan progress logs.
 *
 * Named for what the scan is, not just what it covers: the `[scan]`
 * lines from this pass interleave with the per-NFT ones, and both carry
 * a four-digit chunk count, so the prefix is what tells an operator
 * which of the two they are reading.
 */
function _scanLabel(walletAddress, poolToken0, poolToken1, poolFee) {
  const wallet = walletAddress.slice(0, 8) + "…";
  if (poolToken0 && poolToken1 && poolFee) {
    const t0 = poolToken0.slice(0, 8) + "…";
    const t1 = poolToken1.slice(0, 8) + "…";
    return `Per-Pool Rebalance-History Scan: ${t0}/${t1} fee=${poolFee} (wallet ${wallet})`;
  }
  return `Per-Pool Rebalance-History Scan: all pools (wallet ${wallet})`;
}

/** Check cache; skip pool-creation lookup if cached data exists. */
async function _resolveCache(
  provider,
  ethersLib,
  cache,
  cacheKey,
  baseFrom,
  factoryAddress,
  poolAddress,
  onProgress,
  signal,
) {
  const pre = await loadCache(cache, cacheKey, baseFrom);
  if (pre.scanFrom > baseFrom) return pre;
  const from = await resolveFromBlock(
    provider,
    ethersLib,
    baseFrom,
    factoryAddress,
    poolAddress,
    onProgress,
    signal,
  );
  return loadCache(cache, cacheKey, from);
}

/** True when the cache already covers all blocks — no new scan needed. */
function _cacheCovers(scanFrom, currentBlock, cached) {
  return scanFrom > currentBlock && cached.length > 0;
}

/**
 * How far the scan can honestly claim to have read.
 *
 * Normally the head. When a window was skipped (best-effort), the block
 * before that window — everything after it may be missing, so resuming
 * from there is the only way the gap ever gets filled.
 * @param {Array & {firstGapFrom?: number|null}} rawEvents  Scan result.
 * @param {number} scanFrom      Where this scan started.
 * @param {number} currentBlock  Chain head at scan time.
 * @returns {number}
 */
function _resolveLastBlock(rawEvents, scanFrom, currentBlock) {
  const gap = rawEvents && rawEvents.firstGapFrom;
  if (typeof gap !== "number") return currentBlock;
  /*- Never move the marker backwards past where this scan began: the
   *  blocks before scanFrom were covered by an earlier scan. */
  return Math.max(scanFrom - 1, gap - 1);
}

/** Re-persist cached events with updated lastBlock when the new scan returns 0 events. */
async function _persistCachedOnly(cache, cacheKey, cachedEvents, currentBlock) {
  if (!cache) return;
  await cache.set(cacheKey, {
    events: cachedEvents,
    lastBlock: currentBlock,
    firstMintTimestamp: cachedEvents.firstMintTimestamp || null,
    firstMintBlockNumber: cachedEvents.firstMintBlockNumber || null,
    firstMintTokenId: cachedEvents.firstMintTokenId || null,
    chainFirstTokenId: cachedEvents.chainFirstTokenId || null,
    chainFirstMintBlock: cachedEvents.chainFirstMintBlock || null,
    chainFirstMintTimestamp: cachedEvents.chainFirstMintTimestamp || null,
    mintSchemaVersion: 2,
  });
}

/**
 * Scan on-chain rebalance history for a wallet.
 *
 * When a `cache` store is provided, previously scanned results are loaded
 * and only new blocks since the last scan are queried, which turns the
 * thousands of rpc queries of a full lookback into a handful.
 *
 * @param {object} provider   ethers.js provider.
 * @param {object} ethersLib  ethers library (for Contract, etc.).
 * @param {object} opts
 * @param {string} opts.positionManagerAddress
 * @param {string} opts.walletAddress
 * @param {number} [opts.maxYears]   Lookback in years; the configured
 *   `historyLookbackYears` when omitted.
 * @param {number} [opts.chunkSize]  Block range per getLogs query; the
 *   configured `getLogsChunkSize` when omitted.
 * @param {object} [opts.cache]      CacheStore instance for disk persistence.
 * @param {string} [opts.factoryAddress]  V3 Factory address (for pool-age optimisation).
 * @param {string} [opts.poolAddress]     Pool address (for pool-age optimisation).
 * @param {string} [opts.poolToken0]  Pool token0 address for pool-aware filtering.
 * @param {string} [opts.poolToken1]  Pool token1 address for pool-aware filtering.
 * @param {number} [opts.poolFee]     Pool fee tier for pool-aware filtering.
 * @returns {Promise<RebalanceEvent[]>}
 */
async function scanRebalanceHistory(provider, ethersLib, opts) {
  const {
    positionManagerAddress,
    walletAddress,
    maxYears,
    chunkSize = _DEFAULT_CHUNK_SIZE,
    cache = null,
    factoryAddress = null,
    poolAddress = null,
    poolToken0 = null,
    poolToken1 = null,
    poolFee = null,
  } = opts;

  const currentBlock = await provider.getBlockNumber();
  const cacheKey = _buildCacheKey(
    walletAddress,
    positionManagerAddress,
    poolToken0,
    poolToken1,
    poolFee,
  );
  const baseFrom = historyFloorBlock(currentBlock, maxYears);
  const { signal } = opts;
  const { cachedEvents, scanFrom } = await _resolveCache(
    provider,
    ethersLib,
    cache,
    cacheKey,
    baseFrom,
    factoryAddress,
    poolAddress,
    opts.onPoolCreationProgress,
    signal,
  );

  if (_cacheCovers(scanFrom, currentBlock, cachedEvents)) return cachedEvents;

  const contract = new ethersLib.Contract(
    positionManagerAddress,
    PM_ABI,
    provider,
  );
  const rawEvents = await scanChunks(
    contract,
    walletAddress,
    scanFrom,
    currentBlock,
    chunkSize,
    opts.onProgress,
    _scanLabel(walletAddress, poolToken0, poolToken1, poolFee),
    signal,
  );

  log.info(`[event-scanner] Raw events found: ${rawEvents.length}`);
  if (rawEvents.length === 0 && cachedEvents.length === 0) {
    /*- Even when both new-scan and cache hold zero rebalance events, the
     *  cache may still carry firstMintTimestamp/firstMintBlockNumber from
     *  an earlier scan that found the original mint but no pairs. Returning
     *  `cachedEvents` (an empty array with those props attached by
     *  loadCache) preserves the initial-residual lookup path. */
    return cachedEvents;
  }
  if (rawEvents.length === 0) {
    /*- Same rule as the main persist below: a scan that found nothing
     *  because its windows were skipped has not covered the range, and
     *  must not record that it did. */
    await _persistCachedOnly(
      cache,
      cacheKey,
      cachedEvents,
      _resolveLastBlock(rawEvents, scanFrom, currentBlock),
    );
    return cachedEvents;
  }

  const {
    merged,
    firstMintTimestamp,
    firstMintBlockNumber,
    firstMintTokenId,
    chainFirstTokenId,
    chainFirstMintBlock,
    chainFirstMintTimestamp,
  } = await _processRawEvents(
    provider,
    ethersLib,
    rawEvents,
    walletAddress,
    positionManagerAddress,
    cachedEvents,
    { poolToken0, poolToken1, poolFee, factoryAddress, poolAddress },
  );

  if (cache)
    await cache.set(cacheKey, {
      events: merged,
      /*- Only claim what was actually read.  If a window was skipped,
       *  stop the marker one block short of the hole so the next scan
       *  resumes there and fills it, instead of leaving the operator to
       *  discover missing events and run Reload Position by hand. */
      lastBlock: _resolveLastBlock(rawEvents, scanFrom, currentBlock),
      firstMintTimestamp,
      firstMintBlockNumber,
      firstMintTokenId,
      chainFirstTokenId,
      chainFirstMintBlock,
      chainFirstMintTimestamp,
      mintSchemaVersion: 2,
    });
  return merged;
}

module.exports = {
  scanRebalanceHistory,
  buildCacheKey: _buildCacheKey,
  _PAIRING_WINDOW_SEC,
  _resolveLastBlock,
};
