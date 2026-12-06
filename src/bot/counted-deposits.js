/**
 * @file src/bot/counted-deposits.js
 * @module counted-deposits
 * @description
 * Helpers for the money put into a position that the figures read
 * outside its LP Position Accounting Ledger, in coins.
 *
 * The Lifetime scan keeps one deposit list for a pool
 * (`lifetimeHodlAmounts.deposits` in the epoch cache): the additions of
 * liquidity to the position's NFTs that another wallet paid for, which
 * never passed the wallet, so no ledger records them
 * (src/bot/lifetime-hodl.js), the mint of an NFT another wallet minted
 * and sent here among them (`mint: true`). The Lifetime figures add them
 * to what the ledger says was put in
 * (src/bot/lp-position-accounting-ledger-figures.js), and Initial Deposit
 * for This LP adds the current NFT's after its mint
 * (src/bot/current-lp-deposit.js). The Current IL/G and the Impermanent
 * Loss Guard add the wallet's coins a compound took into the NFT to the
 * coins it was minted with (`plusDeposits`, src/bot/bot-pnl-il.js).
 *
 * Pure: no files, no chain, no logging, so the bot and the unmanaged
 * details view share it.
 */

"use strict";

const { mintBlocksByTokenId } = require("./nft-mint-blocks");
const { isPlainObject } = require("../lib/plain-object");

/**
 * Whether a deposit entry is an addition of liquidity another wallet
 * paid for: money put in that went straight into a position NFT, never
 * through the wallet. The Lifetime scan enters each at its own block,
 * naming its transaction (src/bot/lifetime-hodl.js).
 *
 * @param {*} d  A deposit entry.
 * @returns {boolean}
 */
function isAdditionEntry(d) {
  return isPlainObject(d) && d.kind === "external";
}

/**
 * Whether an entry of a position's compound list is an addition of
 * liquidity another wallet paid for, by its transaction: one of the
 * deposit list's additions (`isAdditionEntry`).
 *
 * The compound list holds every addition to a position NFT after its mint
 * outside a rebalance (`classifyCompounds`, src/bot/compounder.js), such an
 * addition among them, and a rebuild of the list names no fees for it,
 * since no collect came before it (src/bot/compound-fees-on-chain.js). None
 * of its coins came from the wallet. So Initial Deposit for This LP counts
 * it once, from the deposit list (src/bot/current-lp-deposit.js).
 *
 * @param {object[]|undefined} deposits  The pool's deposit list
 *   (`lifetimeHodlAmounts.deposits`).
 * @returns {(entry: *) => boolean}  Asks of one compound-list entry.
 */
function paidForByAnotherWallet(deposits) {
  const txs = new Set();
  for (const d of Array.isArray(deposits) ? deposits : [])
    if (isAdditionEntry(d) && typeof d.txHash === "string" && d.txHash !== "")
      txs.add(d.txHash.toLowerCase());
  return (entry) =>
    isPlainObject(entry) &&
    typeof entry.txHash === "string" &&
    txs.has(entry.txHash.toLowerCase());
}

/**
 * The coins a figure measures against, with the coins put in since
 * added. With none resolved yet there is nothing to add to, so the
 * figure stays unknown, as it was, rather than being measured against
 * the coins put in since alone.
 *
 * @param {{amount0?: number, amount1?: number}|null|undefined} held  The
 *   coins put in before: an NFT's minted coins.
 * @param {{amount0: number, amount1: number}} deposits  The coins put in
 *   since: the wallet's coins its compounds took in.
 * @returns {{amount0: number|undefined, amount1: number|undefined}}
 */
function plusDeposits(held, deposits) {
  const a0 = held?.amount0;
  const a1 = held?.amount1;
  if (!(a0 > 0 || a1 > 0)) return { amount0: a0, amount1: a1 };
  return {
    amount0: (a0 ?? 0) + deposits.amount0,
    amount1: (a1 ?? 0) + deposits.amount1,
  };
}

/**
 * The block an NFT was minted in, from the rebalance chain's events: a
 * rebalance's own record for the NFTs rebalances minted, else the chain's
 * first mint when this NFT is that one.
 *
 * @param {string|number} tokenId  The NFT.
 * @param {Array & {chainFirstTokenId?: string,
 *   chainFirstMintBlock?: number, firstMintTokenId?: string,
 *   firstMintBlockNumber?: number}} events  The chain's rebalance events.
 * @returns {number|null}  Null when the events do not say.
 */
function nftMintBlock(tokenId, events) {
  const tid = String(tokenId ?? "");
  if (tid === "") return null;
  const minted = mintBlocksByTokenId(events).get(tid);
  if (minted !== undefined) return minted;
  if (!Array.isArray(events)) return null;
  const firsts = [
    [events.chainFirstTokenId, events.chainFirstMintBlock],
    [events.firstMintTokenId, events.firstMintBlockNumber],
  ];
  for (const [id, block] of firsts)
    if (String(id ?? "") === tid && typeof block === "number" && block > 0)
      return block;
  return null;
}

module.exports = {
  isAdditionEntry,
  paidForByAnotherWallet,
  plusDeposits,
  nftMintBlock,
};
