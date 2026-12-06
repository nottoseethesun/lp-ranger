"use strict";
const { scanChunked } = require("./get-logs-chunked");

/**
 * @file src/bot/event-scanner-mint-lookup.js
 * @module eventScannerMintLookup
 * @description
 * True-first-mint resolution helpers extracted from `src/bot/event-scanner.js`
 * (which sits right at its `max-lines: 500` cap).  Three exports:
 *   - `resolveFirstMintWithForeign` — earliest-ever true-mint reconciler
 *     that considers both direct mints (Transfer 0x0 → wallet) AND
 *     foreign-minted NFTs that were transferred in from another wallet.
 *   - `findOriginalMintOnChain` — the underlying per-tokenId lookup for
 *     the foreign-mint case.
 *   - `resolveChainFirstMint` — the earliest NFT that arrived as a mint:
 *     the first link of the chain the app infers, which per-day P&L needs.
 *   - `lastMintHeld` — the NFT minted last among those a cached scan
 *     already holds, which a mint met alone by a later scan replaces.
 *
 * See the docstrings on each function for the design rationale. The
 * foreign-mint lookup keeps the Lifetime Day Count right when a pool's
 * oldest NFT on this wallet was minted on another wallet.
 */

const { log } = require("../lib/log");
const { PM_ABI } = require("./pm-abi");
const { getPoolCreationBlockCached } = require("./pool-creation-block");

const ZERO = "0x0000000000000000000000000000000000000000";

/**
 * Pick the earliest-ever true-mint timestamp for this pool on this wallet,
 * considering both direct mints AND foreign-minted NFTs that were
 * transferred in from another wallet.  When the OLDEST incoming transfer
 * in this scan window was foreign, one extra on-chain lookup finds that
 * NFT's true mint block — otherwise `firstMintTimestamp` would reflect
 * the arrival date rather than the true mint date, and Lifetime Day
 * Count would under-count by the "days lived on another wallet before
 * landing here" span.
 *
 * "Oldest" is defined as earliest arrival on THIS wallet.  Per the
 * design agreement, the mint-vs-arrival lookup runs only for that single
 * NFT; other foreign-minted NFTs in the pool aren't spidered.  If the
 * user wants finer credit, the "Edit Total Lifetime Days" input on the
 * dashboard is the escape hatch.
 *
 * Without this reconciliation, incremental scans that see any new mint
 * would overwrite the cached value with a later one and "first mint"
 * would creep toward the chain tip.  The block number travels with
 * whichever timestamp wins, since it is the floor no NFT's history read
 * starts below (`chainScanFloor`, src/bot/nft-mint-blocks.js).
 *
 * The block that NFT came to this wallet travels with it too
 * (`firstArrivalBlock`): its mint's block for one minted here, the block
 * it arrived for one sent in. A position's LP Position Accounting Ledger
 * starts there (`_fromHistory`,
 * src/bot/lp-position-accounting-ledger-positions.js), since the wallet
 * moved none of its coins before it held the NFT; the mint stays the
 * first mint everywhere else.
 *
 * @param {object} provider  ethers provider.
 * @param {object} ethersLib ethers namespace (v6 shape).
 * @param {string} positionManagerAddress  NonfungiblePositionManager address.
 * @param {object} cachedEvents  Prior cache; may carry the same fields.
 * @param {object[]} transfers  Filtered transfers for this scan window.
 * @param {object} poolCtx  `{ factoryAddress, poolAddress }` for the true-
 *   mint lookup's `fromBlock` bound.  Both may be null: the lookup then
 *   starts at block 0. The arrival timestamp stands in only when the
 *   lookup finds no mint or fails.
 * @returns {Promise<{firstMintTimestamp: number|null,
 *   firstMintBlockNumber: number|null, firstMintTokenId: string|null,
 *   firstArrivalBlock: number|null}>}
 */
async function resolveFirstMintWithForeign(
  provider,
  ethersLib,
  positionManagerAddress,
  cachedEvents,
  transfers,
  poolCtx,
) {
  const cachedFirstTs = cachedEvents.firstMintTimestamp || null;
  const cachedFirstBlock = cachedEvents.firstMintBlockNumber || null;
  const cachedFirstToken = cachedEvents.firstMintTokenId || null;
  const cachedFirstArrival = cachedEvents.firstArrivalBlock || null;

  const incoming = transfers
    .filter((t) => t.direction === "in")
    .sort((a, b) => a.timestamp - b.timestamp);
  const oldest = incoming[0];
  if (!oldest) {
    return {
      firstMintTimestamp: cachedFirstTs,
      firstMintBlockNumber: cachedFirstBlock,
      firstMintTokenId: cachedFirstToken,
      firstArrivalBlock: cachedFirstArrival,
    };
  }

  let candidateTs, candidateBlock;
  if (oldest.from === ZERO) {
    candidateTs = oldest.timestamp;
    candidateBlock = oldest.blockNumber;
  } else {
    const mintInfo = await findOriginalMintOnChain(
      provider,
      ethersLib,
      positionManagerAddress,
      oldest.tokenId,
      poolCtx,
    );
    if (mintInfo) {
      log.info(
        "[event-scanner] foreign-minted oldest NFT: tokenId=%s arrivalTs=%d trueMintTs=%d (+%d days credit)",
        oldest.tokenId,
        oldest.timestamp,
        mintInfo.timestamp,
        Math.round((oldest.timestamp - mintInfo.timestamp) / 86400),
      );
      candidateTs = mintInfo.timestamp;
      candidateBlock = mintInfo.blockNumber;
    } else {
      log.warn(
        "[event-scanner] foreign-mint lookup failed for tokenId=%s; falling back to arrival",
        oldest.tokenId,
      );
      candidateTs = oldest.timestamp;
      candidateBlock = oldest.blockNumber;
    }
  }

  if (candidateTs && (!cachedFirstTs || candidateTs < cachedFirstTs)) {
    return {
      firstMintTimestamp: candidateTs,
      firstMintBlockNumber: candidateBlock,
      /*- Which NFT this mint belongs to.  The oldest ARRIVAL is not
       *  always the chain's oldest `oldTokenId`: `pairTransfers` builds
       *  the chain from direct mints (`from === ZERO`), so a pool whose
       *  earliest arrival came in by transfer yields a first-mint that
       *  names a different token.  Consumers must compare ids before
       *  using the block as that token's mint. */
      firstMintTokenId: String(oldest.tokenId),
      firstArrivalBlock: oldest.blockNumber,
    };
  }
  if (cachedFirstTs) {
    return {
      firstMintTimestamp: cachedFirstTs,
      firstMintBlockNumber: cachedFirstBlock,
      firstMintTokenId: cachedFirstToken,
      firstArrivalBlock: cachedFirstArrival,
    };
  }
  return {
    firstMintTimestamp: null,
    firstMintBlockNumber: null,
    firstMintTokenId: null,
    firstArrivalBlock: null,
  };
}

/**
 * Look up the ERC-721 mint event for `tokenId` on the position manager
 * contract.  Filters for a Transfer whose `from` field is the zero
 * address — the ERC-721 convention for a mint — regardless of which
 * wallet received the NFT.  Returns the block number and Unix timestamp
 * of that mint, or null when no matching event is found.
 *
 * Bounds `fromBlock` at the pool creation block (via
 * `getPoolCreationBlockCached`) so we're not doing a genesis-to-tip scan
 * per `feedback_no_genesis_chain_scans`.  Falls back to `fromBlock=0`
 * when the pool creation block is unavailable. The query walks windows
 * oldest first (`scanChunked`), because an endpoint caps a query's span
 * however selective its topics, and stops at the first window that holds
 * the mint, since an NFT is minted once; from block 0 that can still be
 * thousands of windows.
 *
 * @param {object} provider  ethers provider.
 * @param {object} ethersLib ethers namespace (v6 shape).
 * @param {string} positionManagerAddress
 * @param {string} tokenId
 * @param {object} poolCtx  `{ factoryAddress, poolAddress }` — optional.
 * @returns {Promise<{timestamp: number, blockNumber: number}|null>}
 */
async function findOriginalMintOnChain(
  provider,
  ethersLib,
  positionManagerAddress,
  tokenId,
  poolCtx,
) {
  const contract = new ethersLib.Contract(
    positionManagerAddress,
    PM_ABI,
    provider,
  );
  let fromBlock = 0;
  if (poolCtx?.factoryAddress && poolCtx?.poolAddress) {
    try {
      const creation = await getPoolCreationBlockCached({
        provider,
        factoryAddress: poolCtx.factoryAddress,
        poolAddress: poolCtx.poolAddress,
      });
      if (Number.isFinite(creation) && creation > 0) fromBlock = creation;
    } catch {
      /*- Non-fatal — fall through to fromBlock=0 */
    }
  }
  let events;
  try {
    const filter = contract.filters.Transfer(ZERO, null, tokenId);
    /*- Chunked, and stops at the first window that yields anything.
     *  `fromBlock` falls back to 0 when the pool context is unavailable,
     *  so without an early exit this would walk the whole chain past
     *  the mint it already found.  An NFT is minted once, so the first
     *  hit is the answer.
     *
     *  The module JSDoc argued a lower bound was unnecessary because
     *  tokenId is an indexed topic and the query is therefore cheap.
     *  That reasoning does not survive a hard range cap: endpoints
     *  reject on span, however selective the topics. */
    events = await scanChunked({
      provider,
      fromBlock,
      toBlock: "latest",
      label: `mint-lookup #${tokenId}`,
      query: (f, t) => contract.queryFilter(filter, f, t),
      onChunk: (found) => found.length > 0,
    });
  } catch (err) {
    log.warn(
      "[event-scanner] mint-lookup queryFilter failed for tokenId=%s: %s",
      tokenId,
      err.message,
    );
    return null;
  }
  if (!events || events.length === 0) return null;
  const mintEvt = events[0];
  const block = await provider.getBlock(mintEvt.blockNumber).catch(() => null);
  if (!block) return null;
  return { timestamp: block.timestamp, blockNumber: mintEvt.blockNumber };
}

/**
 * Resolve the earliest position NFT that arrived at this wallet AS A MINT,
 * in this pool — the first link of the chain the app infers.
 *
 * Distinct from `resolveFirstMintWithForeign`, which answers "the oldest
 * position NFT this wallet ever held here", for Lifetime Days. The two
 * name the same NFT when the oldest arrival was a mint, and different
 * NFTs when it came by transfer: this one counts the arrivals that were
 * mints only.
 *
 * Per-day P&L needs THIS one. Its mint block opens the first row of the
 * table, and no rebalance event names it — every other NFT in the chain
 * is named as some event's replacement, but the first is only ever the
 * NFT being replaced.
 *
 * Pure: a direct mint needs no follow-back, because the arrival IS the
 * mint. Reconciles against the cache the same way its sibling does, so
 * an incremental scan that sees only later mints cannot drag the answer
 * toward the chain tip.
 *
 * @param {object} cachedEvents  Prior cache; may carry the same fields.
 * @param {object[]} transfers   Pool-filtered transfers for this window.
 * @returns {{chainFirstTokenId: string|null, chainFirstMintBlock: number|null,
 *   chainFirstMintTimestamp: number|null}}
 */
function resolveChainFirstMint(cachedEvents, transfers) {
  const cachedId = cachedEvents.chainFirstTokenId || null;
  const cachedBlock = cachedEvents.chainFirstMintBlock || null;
  const cachedTs = cachedEvents.chainFirstMintTimestamp || null;
  const cached = {
    chainFirstTokenId: cachedId,
    chainFirstMintBlock: cachedBlock,
    chainFirstMintTimestamp: cachedTs,
  };

  /*- `timestamp > 0` because an arrival whose block time could not be
   *  read carries 0, which sorts first and would win. Upstream already
   *  drops those, but this function is exported and tested on its own
   *  inputs, so it does not lean on that. */
  const mints = (transfers || [])
    .filter((t) => t.direction === "in" && t.from === ZERO && t.timestamp > 0)
    .sort((a, b) => a.timestamp - b.timestamp);
  const oldest = mints[0];
  if (!oldest) return cached;
  if (cachedTs && oldest.timestamp >= cachedTs) return cached;
  return {
    chainFirstTokenId: String(oldest.tokenId),
    chainFirstMintBlock: oldest.blockNumber,
    chainFirstMintTimestamp: oldest.timestamp,
  };
}

/**
 * The NFT minted last among those a cached scan already holds: the one a
 * new mint replaces when a later scan meets that mint alone.
 *
 * The scanner reads consecutive mints as successive rebalances, each new
 * mint replacing the one before it (`pairTransfers`,
 * src/bot/event-scanner.js). A scan that continues from a cache reads only
 * the blocks it has not read, so the mint before the first one it meets
 * is not among its transfers. It is the newest NFT the cache's rebalances
 * name, or, while the cache holds no rebalance yet, the chain's first
 * mint (`resolveChainFirstMint`). Without it, a rebalance that another
 * install made, or the owner by hand, was never listed: its mint found
 * no partner.
 *
 * A mint this window brings is passed over. A rebalance the bot made
 * itself is appended to the cache before a scan reads its blocks
 * (`appendToPoolCache`, src/bot/pool-scanner.js), so the cache can already
 * name the very mint the window holds; the NFT before that one is then
 * the one to pair it with, and the pair, being the rebalance the cache
 * holds, is dropped by its transaction when the two lists are merged.
 *
 * @param {object[]} cachedEvents  The cache's rebalance events, with the
 *   chain's first mint on the array when the cache named one.
 * @param {object[]} transfers  This window's transfers.
 * @returns {string|null}  The NFT's id, or null when the cache holds no
 *   mint before this window's.
 */
function lastMintHeld(cachedEvents, transfers) {
  const minted = (transfers || [])
    .filter((t) => t.direction === "in" && t.from === ZERO)
    .map((t) => String(t.tokenId));
  const inWindow = new Set(minted);
  const newestFirst = [...(cachedEvents || [])].sort(
    (a, b) => b.timestamp - a.timestamp,
  );
  for (const e of newestFirst) {
    const id = String(e.newTokenId);
    if (!inWindow.has(id)) return id;
  }
  const first = cachedEvents?.chainFirstTokenId;
  if (first === undefined || first === null) return null;
  return inWindow.has(String(first)) ? null : String(first);
}

module.exports = {
  resolveFirstMintWithForeign,
  resolveChainFirstMint,
  lastMintHeld,
  findOriginalMintOnChain,
};
