/**
 * @file src/bot/lifetime-hodl.js
 * @description The Lifetime scan's list of the money put into a position
 * that never passed the wallet: each addition of liquidity to one of its
 * NFTs that another wallet paid for, all of it, entered at its own block
 * and naming its transaction (`_additionsPutIn`). An NFT's mint is one
 * when another wallet made it, as for an NFT minted there and sent here:
 * none of its coins passed this wallet. The rest of the money put into
 * the position, and taken out of it, passes the wallet, and the
 * position's LP Position Accounting Ledger records it
 * (src/bot/lp-position-accounting-ledger-figures.js).
 *
 * An addition the wallet paid for took coins the ledger counts already: a
 * deposit a position used, or the position's own coins. The ledger says
 * which: whether it holds the wallet's coins going into the pool in the
 * addition's transaction (`walletPaid`).
 *
 * Receives pre-fetched NFT events (from `fetchAllNftEvents`,
 * src/bot/bot-recorder-scan-helpers.js) and the readers of the wallet's
 * ledgers.
 */

"use strict";

const { log } = require("../lib/log");
const { _filterRebalances } = require("./compounder");
const { isAdditionEntry } = require("./counted-deposits");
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
 * The additions of liquidity to one NFT, its mint included, that were
 * money put in: those another wallet paid for, one entry each, at its own
 * block and naming its transaction, so Total Lifetime Deposit prices it
 * at the day it was made.
 *
 * An addition the wallet paid for is never money put in here, whoever
 * made it. Its coins are in the position's ledger already: a deposit it
 * used, or its own coins, a rebalance's leftovers or fees. So is a mint
 * the wallet made, a rebalance's included. The position's ledger says
 * whether the wallet paid (`_walletPaidFor`). A mint another wallet made,
 * as for an NFT minted there and sent here, brought coins no ledger of
 * this wallet's counts, so all of it is money put in. Its entry says it
 * is the mint (`mint: true`): Initial Deposit for This LP starts from the
 * coins the NFT was minted with already, and adds only what came after
 * (src/bot/current-lp-deposit.js). A compound LP Ranger recorded as it
 * made it (`recorded`) paid from the wallet, so the ledger is not asked.
 * An addition after the mint within `compound.repositionWindowSec`
 * (app-runtime.json, 500000 seconds as shipped) after liquidity was
 * removed from the same NFT is a reposition (`_filterRebalances`), not
 * money put in.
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
 *   kind: "external", txHash: string, tokenId: string, mint?: true}>}
 */
function _additionsPutIn(events, recorded, walletPaid, tokenId) {
  const { ilEvents, dlEvents } = events;
  if (ilEvents.length === 0) return [];
  const [mint, ...later] = ilEvents;
  const entries = [];
  if (!_walletPaidFor(mint, walletPaid))
    entries.push({ ..._entryOf(mint, tokenId), mint: true });
  for (const il of _filterRebalances(later, dlEvents)) {
    if (recorded.has(String(il.txHash ?? "").toLowerCase())) continue;
    if (_walletPaidFor(il, walletPaid)) continue;
    entries.push(_entryOf(il, tokenId));
  }
  return entries;
}

/**
 * The deposit list's entry for an addition another wallet paid for.
 *
 * @param {object} il  The addition's IncreaseLiquidity event.
 * @param {string} tokenId  The NFT it went into.
 * @returns {{raw0: string, raw1: string, block: number,
 *   kind: "external", txHash: string, tokenId: string}}
 */
function _entryOf(il, tokenId) {
  return {
    raw0: String(il.amount0),
    raw1: String(il.amount1),
    block: il.blockNumber,
    kind: "external",
    txHash: il.txHash,
    tokenId: String(tokenId),
  };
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
 * The Lifetime results from pre-fetched NFT events: the additions of
 * liquidity to the chain's NFTs that another wallet paid for, oldest NFT
 * first.
 *
 * Classification per IncreaseLiquidity event of an NFT, its mint first:
 * - after the mint, within `compound.repositionWindowSec`
 *   (app-runtime.json) after liquidity was removed from the same NFT →
 *   a reposition, none
 * - the wallet paid for it → none, whoever made it
 * - another wallet paid for it, the mint of an NFT sent here included →
 *   all of it, an entry of its own
 *
 * The saved results' additions are worked out again, keeping only each
 * one's price, so it is not asked for again.
 *
 * @param {Map<string, {ilEvents, collectEvents, dlEvents}>} allNftEvents
 * @param {object} opts
 * @param {object[]} opts.rebalanceEvents
 * @param {object}   opts.position  `{ tokenId }`, the NFT the position holds.
 * @param {Function} [opts.walletPaid]  `(txHash, block) => boolean`,
 *   whether the wallet paid for an addition (`ledgerReadsFor`,
 *   src/bot/lp-position-accounting-ledger-reads.js).
 * @param {object}   [opts.cachedHodl]  The saved Lifetime results,
 *   `{ deposits: object[] }`.
 * @param {object[]} [opts.compoundHistory]  The position's compound list,
 *   which names the compounds this install made.
 * @returns {Promise<{deposits: object[]}>}
 */
async function computeLifetimeHodl(allNftEvents, opts) {
  const ordered = _buildChainOrder(opts.position.tokenId, opts.rebalanceEvents);
  const saved = _savedAdditions(opts.cachedHodl?.deposits ?? []);
  const recorded = recordedCompounds(opts.compoundHistory);
  const deposits = [];
  for (const tid of ordered) {
    const events = allNftEvents.get(tid);
    if (!events || events.ilEvents.length === 0) continue;
    for (const a of _additionsPutIn(events, recorded, opts.walletPaid, tid)) {
      log.info(
        "[hodl] #%s %s, block %d, TX %s: raw0=%s raw1=%s",
        tid,
        a.mint === true
          ? "mint another wallet paid for, counted as money put in"
          : "addition another wallet paid for",
        a.block,
        a.txHash.slice(0, 10),
        a.raw0,
        a.raw1,
      );
      deposits.push(_withSavedPrice(a, saved));
    }
  }
  return { deposits };
}

module.exports = {
  computeLifetimeHodl,
  _buildChainOrder,
};
