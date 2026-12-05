/**
 * @file src/bot/lifetime-hodl.js
 * @description Compute accumulated lifetime HODL amounts across a rebalance
 * chain: the coins put into the position from outside, and the deposit
 * list behind them.  Classifies each IncreaseLiquidity event: the first
 * NFT's mint counts its minted coins in full; each later NFT's mint counts
 * only the deposits it took in; a later addition to an NFT counts in full
 * when another wallet paid for it, and not at all otherwise.
 *
 * A rebalance mints with the wallet's whole balance, so each mint after
 * the first takes in whatever the wallet received from outside since the
 * mint before it: the fresh deposits, taken from the wallet's LP Position
 * Accounting Ledgers, which keep every deposit as it came in
 * (`depositsIn`, src/bot/lp-position-accounting-ledger-reads.js). The
 * Lifetime scan builds them as its first step, the one read of the
 * wallet's coin moves, so the tally reads nothing from the chain. Each
 * deposit is entered on its own, at its transaction's block and naming
 * that transaction, so Total Lifetime Deposit prices it at its own block.
 *
 * The deposit count (src/bot/deposit-count.js) records deposits earlier, as
 * they arrive, the same way, into the same results. A window this scan
 * reads later leaves those transactions out, so each deposit counts once,
 * and a scan that builds the results again from the chain, as Reload
 * Current Position does, enters the same deposits the count recorded, at
 * the same blocks.
 *
 * An addition of liquidity to an NFT after its mint is money put in only
 * when another wallet paid for it, and then all of it, entered at its own
 * block (`_additionsPutIn`). One the wallet paid for took coins already
 * counted: a deposit counted when it reached the wallet, or the
 * position's own coins, which Lifetime Net P&L counts as the Wallet
 * Residual and the Initial Wallet Residual. The position's ledger says
 * which: whether it holds the wallet's coins going into the pool in the
 * addition's transaction (`walletPaid`).
 *
 * Receives pre-fetched NFT events (from `fetchAllNftEvents`,
 * src/bot/bot-recorder-scan-helpers.js) and the readers of the wallet's
 * ledgers.
 */

"use strict";

const { log } = require("../lib/log");
const { coinDecimals } = require("./coin-decimals");
const { _filterRebalances } = require("./compounder");
const { isAdditionEntry, isCountedEntry } = require("./counted-deposits");
const { recordedCompounds } = require("./compounded-coins");

/**
 * Build an ordered list of tokenIds from rebalance events (oldest → newest).
 * @param {string|number} currentTokenId
 * @param {object[]} rebalanceEvents  Array of { oldTokenId, newTokenId }.
 * @returns {string[]} Ordered tokenIds.
 */
function _buildChainOrder(currentTokenId, rebalanceEvents) {
  const ids = new Set([String(currentTokenId)]);
  for (const ev of rebalanceEvents || []) {
    if (ev.oldTokenId) ids.add(String(ev.oldTokenId));
    if (ev.newTokenId) ids.add(String(ev.newTokenId));
  }
  // Sort by first appearance in rebalance chain (oldest first).
  // Rebalance events are chronological: ev[0].old is the oldest NFT.
  const ordered = [];
  const remaining = new Set(ids);
  for (const ev of rebalanceEvents || []) {
    const old = String(ev.oldTokenId);
    if (remaining.has(old)) {
      ordered.push(old);
      remaining.delete(old);
    }
  }
  // Whatever is left (current tokenId, or single-NFT positions)
  for (const id of remaining) ordered.push(id);
  return ordered;
}

/**
 * Whether the wallet paid for one addition, from the position's ledger.
 * The position manager takes an addition's coins from whoever calls it,
 * so the wallet's coins go into the pool only when the wallet paid.
 *
 * An addition that cannot be judged stops the scan. Counted one way or
 * the other on a guess, it would be saved as fact; failed, the scan is
 * tried again.
 *
 * @param {object} il  The addition's IncreaseLiquidity event.
 * @param {Function|undefined} walletPaid  `(txHash, block) => boolean`,
 *   from `ledgerReadsFor` (src/bot/lp-position-accounting-ledger-reads.js);
 *   it throws when the ledger falls short of the block.
 * @returns {boolean}
 */
function _walletPaidFor(il, walletPaid) {
  if (typeof walletPaid !== "function")
    throw new Error(
      `the addition of liquidity in block ${il.blockNumber} needs the position's LP Position Accounting Ledger, which the Lifetime scan was not given`,
    );
  if (typeof il.txHash !== "string" || il.txHash === "")
    throw new Error(
      `the addition of liquidity in block ${il.blockNumber} names no transaction, so who paid for it cannot be known`,
    );
  return walletPaid(il.txHash, il.blockNumber);
}

/**
 * The additions of liquidity to one NFT after its mint that were money
 * put in: those another wallet paid for, one entry each, at its own
 * block and naming its transaction, so Total Lifetime Deposit prices it
 * at the day it was made.
 *
 * An addition the wallet paid for is never money put in, whoever made
 * it. Its coins were counted already: as a deposit when they reached the
 * wallet, or they are the position's own, a rebalance's leftovers or
 * fees. The position's ledger says whether the wallet paid
 * (`_walletPaidFor`). A compound LP Ranger recorded as it made it
 * (`recorded`) paid from the wallet, so the ledger is not asked. An
 * addition within `compound.repositionWindowSec` (app-runtime.json,
 * 500000 seconds as shipped) after liquidity was removed from the same
 * NFT is a reposition (`_filterRebalances`), not money put in.
 *
 * @param {{ilEvents: object[], dlEvents: object[]}} events  The NFT's
 *   IncreaseLiquidity events in chain order, the first its mint, and its
 *   DecreaseLiquidity events.
 * @param {Map<string, object>} recorded  The compounds LP Ranger
 *   recorded, from `recordedCompounds`.
 * @param {Function|undefined} walletPaid  From `ledgerReadsFor`.
 * @param {string} tokenId  The NFT, which each entry names, so the
 *   Current panel can add its own to Initial Deposit for This LP
 *   (src/bot/current-lp-deposit.js).
 * @returns {Array<{raw0: string, raw1: string, block: number,
 *   kind: "external", txHash: string, tokenId: string}>}
 */
function _additionsPutIn(events, recorded, walletPaid, tokenId) {
  const { ilEvents, dlEvents } = events;
  if (ilEvents.length <= 1) return [];
  const entries = [];
  for (const il of _filterRebalances(ilEvents.slice(1), dlEvents)) {
    if (recorded.has(String(il.txHash ?? "").toLowerCase())) continue;
    if (_walletPaidFor(il, walletPaid)) continue;
    entries.push({
      raw0: String(il.amount0),
      raw1: String(il.amount1),
      block: il.blockNumber,
      kind: "external",
      txHash: il.txHash,
      tokenId: String(tokenId),
    });
  }
  return entries;
}

/**
 * An addition's entry with the price an earlier scan gave the same
 * transaction, so Total Lifetime Deposit does not ask for it again.
 *
 * @param {object} entry  From `_additionsPutIn`.
 * @param {Map<string, object>} saved  The saved additions, by lower-cased
 *   transaction.
 * @returns {object}
 */
function _withSavedPrice(entry, saved) {
  const earlier = saved.get(entry.txHash.toLowerCase());
  if (earlier === undefined) return entry;
  if (!(typeof earlier.usd === "number" && earlier.usd > 0)) return entry;
  return { ...entry, usd: earlier.usd, fallback: earlier.fallback === true };
}

/**
 * The saved additions that name their transaction, by lower-cased
 * transaction, for `_withSavedPrice`.
 *
 * @param {object[]} deposits  The saved deposit list.
 * @returns {Map<string, object>}
 */
function _savedAdditions(deposits) {
  const out = new Map();
  for (const d of deposits) {
    if (!isAdditionEntry(d)) continue;
    if (typeof d.txHash !== "string" || d.txHash === "") continue;
    out.set(d.txHash.toLowerCase(), d);
  }
  return out;
}

/**
 * The fresh deposits one mint took in: what the wallet received from
 * outside between the mint before it and this one, one entry per
 * transaction, at its own block and naming it, as the deposit count
 * records them.
 *
 * The window's deposits come from the wallet's ledgers (`depositsIn`).
 * Those the results hold already are left out: the deposit count put
 * them in when they arrived, and counting them again here would count
 * them twice.
 *
 * @param {Function} depositsIn  `(after, through) => deposits`, from
 *   `ledgerReadsFor` (src/bot/lp-position-accounting-ledger-reads.js): the
 *   deposits of the pool's two coins, one for each transaction, amounts
 *   as bigints. It throws when the ledgers fall short of `through`.
 * @param {number} prevMintBlock  The mint before this one.
 * @param {number} nextMintBlock  This mint.
 * @param {Set<string>} [countedTx]  Transactions the results hold
 *   already, lower-cased.
 * @returns {{f0: bigint, f1: bigint, entries: Array<{raw0: string,
 *   raw1: string, block: number, kind: "fresh", txHash: string}>}}  The
 *   window's totals and its entries, in block order.
 */
function _freshDeposits(depositsIn, prevMintBlock, nextMintBlock, countedTx) {
  const entries = depositsIn(prevMintBlock, nextMintBlock);
  let f0 = 0n;
  let f1 = 0n;
  let already = 0;
  const kept = [];
  for (const e of entries) {
    if (countedTx instanceof Set && countedTx.has(e.txHash.toLowerCase())) {
      already++;
      continue;
    }
    f0 += e.raw0;
    f1 += e.raw1;
    kept.push({
      raw0: String(e.raw0),
      raw1: String(e.raw1),
      block: e.block,
      kind: "fresh",
      txHash: e.txHash,
    });
  }
  if (already > 0)
    log.info(
      "[hodl]   %d deposit TX(s) in %d→%d already counted as they arrived, left out",
      already,
      prevMintBlock + 1,
      nextMintBlock,
    );
  return { f0, f1, entries: kept };
}

/**
 * Scan for fresh deposits between the previous NFT's mint and this one's.
 *
 * @param {object} opts  `computeLifetimeHodl`'s options.
 * @param {Map} allNftEvents  The chain's NFT events, by tokenId.
 * @param {string[]} ordered  The chain's tokenIds, oldest first.
 * @param {number} i  This NFT's place in `ordered`.
 * @param {object} mintIl  This NFT's first IncreaseLiquidity: its mint.
 * @param {Set<string>} countedTx  Transactions the results hold already.
 * @returns {{f0: bigint, f1: bigint, entries: object[]}}  From
 *   `_freshDeposits`.
 */
function _rebalanceFresh(opts, allNftEvents, ordered, i, mintIl, countedTx) {
  // The previous NFT's first IL (its mint) opens the window.
  const prevEvents = allNftEvents.get(ordered[i - 1]);
  const prevMint = prevEvents?.ilEvents?.[0];
  if (!prevMint) return { f0: 0n, f1: 0n, entries: [] };
  return _freshDeposits(
    opts.depositsIn,
    prevMint.blockNumber,
    mintIl.blockNumber,
    countedTx,
  );
}

/**
 * Record the first NFT's minted coins, the money the position began
 * with, as the list's first deposit: at the mint block, tagged `fresh`,
 * unless the saved list holds it already. Every later deposit names its
 * transaction (`_freshDeposits`, `_additionsPutIn`); this one is known by
 * its block.
 *
 * The blocks the saved list holds are those of its entries that name no
 * transaction, this one among them. An entry naming its transaction is
 * not among them, since one landing in the mint's block is not the mint.
 *
 * @param {object} ctx  The tally under way.
 * @param {object} mintIl  The first NFT's mint: its first
 *   IncreaseLiquidity, amounts in the coins' smallest units.
 */
function _addFirstMint(ctx, mintIl) {
  const { amount0, amount1, blockNumber } = mintIl;
  if (amount0 <= 0n && amount1 <= 0n) return;
  if (ctx._cachedBlocks.has(blockNumber)) return;
  ctx.deposits.push({
    raw0: String(amount0),
    raw1: String(amount1),
    block: blockNumber,
    kind: "fresh",
  });
}

/**
 * Process one NFT in the rebalance chain: the deposits its mint took in,
 * and the additions to it another wallet paid for.
 */
function _processNft(i, tid, allNftEvents, ordered, opts, ctx) {
  const events = allNftEvents.get(tid);
  if (!events || events.ilEvents.length === 0) {
    log.info("[hodl] #%s (idx=%d): no IL events, skip", tid, i);
    return;
  }
  const mintIl = events.ilEvents[0];
  if (i === 0) {
    log.info(
      "[hodl] #%s FIRST: mint0=%s mint1=%s",
      tid,
      String(mintIl.amount0),
      String(mintIl.amount1),
    );
    ctx.total0 += mintIl.amount0;
    ctx.total1 += mintIl.amount1;
    _addFirstMint(ctx, mintIl);
  } else if (ctx.canScan && mintIl.blockNumber > ctx.cachedBlock) {
    const { f0, f1, entries } = _rebalanceFresh(
      opts,
      allNftEvents,
      ordered,
      i,
      mintIl,
      ctx.countedTx,
    );
    if (f0 > 0n || f1 > 0n)
      log.info(
        "[hodl] #%s FRESH: f0=%s f1=%s in %d deposit TX(s), each at its own block",
        tid,
        String(f0),
        String(f1),
        entries.length,
      );
    ctx.fresh0 += f0;
    ctx.fresh1 += f1;
    ctx.deposits.push(...entries);
    if (mintIl.blockNumber > ctx.maxBlock) ctx.maxBlock = mintIl.blockNumber;
  }
  const additions = _additionsPutIn(events, ctx.recorded, opts.walletPaid, tid);
  for (const a of additions) {
    log.info(
      "[hodl] #%s addition another wallet paid for, block %d, TX %s: raw0=%s raw1=%s",
      tid,
      a.block,
      a.txHash.slice(0, 10),
      a.raw0,
      a.raw1,
    );
    ctx.deposits.push(_withSavedPrice(a, ctx.savedAdditions));
    ctx.total0 += BigInt(a.raw0);
    ctx.total1 += BigInt(a.raw1);
  }
}

/**
 * Compute lifetime HODL amounts from pre-fetched NFT events.
 *
 * Classification per IncreaseLiquidity event:
 * - 1st IL on first NFT  → original mint  → full amounts
 * - 1st IL on Nth NFT    → rebalance mint → the fresh deposits the
 *   wallet's ledgers hold since the mint before it, an entry for each at
 *   its own block
 * - Later IL within `compound.repositionWindowSec` (app-runtime.json)
 *   after liquidity was removed from the same NFT → 0, a reposition
 * - Later IL the wallet paid for → 0, whoever made it
 * - Later IL another wallet paid for → full amounts, an entry of its own
 *
 * The saved results (`cachedFreshDeposits`) carry the deposits counted
 * so far, the deposit count's among them, and how far the count has
 * read (`countedThrough`), which the new results keep. Their additions
 * are worked out again from the position's ledger, keeping only each
 * one's price. A saved entry that names no transaction is kept as it is
 * until the list is built again from the chain.
 *
 * Without `depositsIn` the tally counts no fresh deposits, and keeps the
 * saved ones as they are.
 *
 * @param {Map<string, {ilEvents, collectEvents, dlEvents}>} allNftEvents
 * @param {object} opts
 * @param {object[]} opts.rebalanceEvents
 * @param {object}   opts.position  { tokenId, decimals0, decimals1, token0, token1 }
 * @param {Function} [opts.depositsIn]  `(after, through) => deposits`, the
 *   wallet's deposits of the pool's two coins (`ledgerReadsFor`,
 *   src/bot/lp-position-accounting-ledger-reads.js).
 * @param {Function} [opts.walletPaid]  `(txHash, block) => boolean`,
 *   whether the wallet paid for an addition, from the same readers.
 * @param {object}   [opts.cachedFreshDeposits]  { raw0: string, raw1: string,
 *   lastBlock: number, deposits: object[], countedThrough?: number }
 * @param {object[]} [opts.compoundHistory]  The position's compound list,
 *   which names the compounds this install made.
 * @returns {Promise<{ amount0: number, amount1: number, raw0: string,
 *   raw1: string, lastBlock: number, deposits: object[],
 *   countedThrough?: number }>}
 */
async function computeLifetimeHodl(allNftEvents, opts) {
  const { rebalanceEvents, position } = opts;
  const ordered = _buildChainOrder(position.tokenId, rebalanceEvents);
  const { d0, d1 } = coinDecimals(
    position,
    "the position",
    "the lifetime deposit count",
  );
  const cached = opts.cachedFreshDeposits;
  const cachedDeps = cached?.deposits ? [...cached.deposits] : [];
  /*- Each scan works the additions out again from the ledger, so the
   *  saved ones are set aside, kept only for the price each was given. */
  const others = cachedDeps.filter((d) => !isAdditionEntry(d));
  /*- A saved deposit naming its transaction, the deposit count's or this
   *  scan's own, is left out of a window that holds it; one that names
   *  none, as the first mint's does, is known by its block. */
  const byBlock = others.filter((d) => !isCountedEntry(d));
  const byTx = others.filter(isCountedEntry);
  const ctx = {
    canScan: typeof opts.depositsIn === "function",
    cachedBlock: cached?.lastBlock || 0,
    fresh0: cached ? BigInt(cached.raw0) : 0n,
    fresh1: cached ? BigInt(cached.raw1) : 0n,
    maxBlock: cached?.lastBlock || 0,
    total0: 0n,
    total1: 0n,
    deposits: others,
    _cachedBlocks: new Set(byBlock.map((d) => d.block)),
    countedTx: new Set(byTx.map((d) => d.txHash.toLowerCase())),
    recorded: recordedCompounds(opts.compoundHistory),
    savedAdditions: _savedAdditions(cachedDeps),
  };

  for (let i = 0; i < ordered.length; i++)
    _processNft(i, ordered[i], allNftEvents, ordered, opts, ctx);

  ctx.total0 += ctx.fresh0;
  ctx.total1 += ctx.fresh1;

  const result = {
    amount0: Number(ctx.total0) / 10 ** d0,
    amount1: Number(ctx.total1) / 10 ** d1,
    raw0: String(ctx.fresh0),
    raw1: String(ctx.fresh1),
    lastBlock: ctx.maxBlock,
    deposits: ctx.deposits,
  };
  if (typeof cached?.countedThrough === "number")
    result.countedThrough = cached.countedThrough;
  return result;
}

module.exports = {
  computeLifetimeHodl,
  _buildChainOrder,
  _freshDeposits,
};
