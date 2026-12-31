"use strict";

/**
 * @file src/bot/rebalance-ledger-coins.js
 * @module rebalance-ledger-coins
 * @description
 * The coins a Rebalance entry's Activity Log figures compare, read from
 * the position's LP Position Accounting Ledger
 * (src/lib/lp-position-accounting-ledger-schema.js): the position's own
 * coins in the wallet before the rebalance's swaps, the same coins after
 * them, and what left in between; and every coin the position's own
 * transactions put into the old NFT (`coinsIntoNft`). With the coins the
 * old NFT's liquidity gave back, they make up what the rebalance
 * crystallized (`crystallizedIl`, src/lib/coin-value.js). The ledger
 * also tells which NFTs were opened while the one before still held its
 * coins (`nftsOpenedBesideAnother`): a Rebalance entry with such an NFT
 * gets no figure.
 *
 * A rebalance empties its NFT, swaps, and mints a new one. It does not
 * always do so in one go. An attempt can stop after its swap, and the
 * rebalance that later goes through, the bot's or the owner's by hand,
 * swaps again before it mints. The ledger holds every one of those
 * swaps, whoever made it and however long ago, and holds no other
 * position's: so the figures count each try's swaps, and nothing a
 * position that shares a coin did.
 *
 * **The window.** A rebalance's entries are those after the last time
 * coins went into the position's NFT before this mint, and before the
 * mint itself: the removal, each try's swaps, and whatever else moved
 * the position's coins in between.
 *
 * **The position's own coins** are everything its ledger holds as the
 * window's first swap begins, and what that swap and the later ones make
 * of them. Three kinds of entry change them between swaps:
 *
 * - coins that come out of the position again join them;
 * - coins a swap uses from a deposit, from another position, or from the
 *   coins in no ledger are no part of them. A swap sells the position's
 *   own coins first, and what it buys is divided by how much of the coin
 *   sold each part gave. So money put in from outside carries its own
 *   share of the swap, and never counts as a gain;
 * - coins that leave, to another position or by hand, leave both parts
 *   in proportion to what each holds of that coin.
 *
 * **What is answered** is three pairs of whole coins:
 * `beforeRebalance`, the own coins as the first swap began, with any
 * that joined between the first swap and the last; `afterRebalance`, the
 * own coins as the last swap ended; and `leftBetweenTries`, the own coins
 * that left between the first swap and the last. The value after, less
 * the value before with what left taken off it, is what the swaps did,
 * at any one set of prices. A rebalance with no swap answers the same
 * coins before and after.
 *
 * Amounts are whole numbers of a coin's smallest unit until the answer,
 * as BigInt. Pure: no files, no chain, no logging.
 */

const { coinsFromUnits } = require("../lib/coin-value");
const {
  coinSide,
  ledgerHoldings,
} = require("./lp-position-accounting-ledger-sums");

/** A pair of no coins. */
const _none = () => [0n, 0n];

/** Whether a pair holds none of either coin. */
const _isNone = (pair) => pair[0] === 0n && pair[1] === 0n;

/**
 * What a run of entries leaves the ledger holding of each coin
 * (`ledgerHoldings`), as the pair the steps below work on.
 *
 * @param {object[]} entries  Ledger entries.
 * @param {object} o  The position's two coins.
 * @returns {bigint[]}
 */
function _held(entries, o) {
  const held = ledgerHoldings(entries, o);
  return [held.raw0, held.raw1];
}

/**
 * Where a rebalance's entries begin and end in its position's ledger.
 *
 * @param {object[]} entries  The ledger's entries.
 * @param {string} newTokenId  The NFT the rebalance minted.
 * @returns {{from: number, to: number}|null}  The first entry of the
 *   window and the mint's first, which is no part of it; null when the
 *   ledger holds no mint of that NFT.
 */
function _window(entries, newTokenId) {
  const isInto = (e) => e.kind === "intoPosition";
  const to = entries.findIndex(
    (e) => isInto(e) && String(e.tokenId) === String(newTokenId),
  );
  if (to === -1) return null;
  let from = to;
  while (from > 0 && !isInto(entries[from - 1])) from -= 1;
  return { from, to };
}

/**
 * Take coins that leave out of the own coins and the coins from outside,
 * in proportion to what each holds of that coin.
 *
 * @param {object} s  The walk's state.
 * @param {number} i  Which coin.
 * @param {bigint} amount  How much leaves.
 */
function _leave(s, i, amount) {
  const both = s.own[i] + s.outside[i];
  const ownPart = both === 0n ? 0n : (amount * s.own[i]) / both;
  s.own[i] -= ownPart;
  s.outside[i] -= amount - ownPart;
  if (s.before !== null) s.leftSince[i] += ownPart;
}

/**
 * A swap's sale: the position's own coins are sold first, and the coins
 * from outside cover the rest. What happened between this swap and the
 * one before it now counts as between two tries.
 *
 * @param {object} s  The walk's state.
 * @param {number} i  Which coin is sold.
 * @param {bigint} amount  How much of it.
 */
function _sell(s, i, amount) {
  if (s.before === null) s.before = [...s.own];
  for (const side of [0, 1]) {
    s.joined[side] += s.joinedSince[side];
    s.left[side] += s.leftSince[side];
  }
  s.joinedSince = _none();
  s.leftSince = _none();
  const ownSold = amount < s.own[i] ? amount : s.own[i];
  s.own[i] -= ownSold;
  s.outside[i] -= amount - ownSold;
  s.sale = { ownSold, sold: amount };
}

/**
 * A swap's purchase, divided by how much of the coin sold each part gave.
 *
 * @param {object} s  The walk's state.
 * @param {number} i  Which coin is bought.
 * @param {bigint} amount  How much of it.
 * @throws {Error} For a purchase with no sale before it, which no swap
 *   in a ledger is.
 */
function _buy(s, i, amount) {
  if (s.sale === null)
    throw new Error(
      "the ledger holds a swap's purchase with no sale before it",
    );
  const ownBought = (amount * s.sale.ownSold) / s.sale.sold;
  s.own[i] += ownBought;
  s.outside[i] += amount - ownBought;
  s.after = [...s.own];
  s.sale = null;
}

/**
 * Coins that come out of the position join its own.
 *
 * @param {object} s  The walk's state.
 * @param {number} i  Which coin.
 * @param {bigint} amount  How much of it.
 */
function _join(s, i, amount) {
  s.own[i] += amount;
  if (s.before !== null) s.joinedSince[i] += amount;
}

/**
 * Coins a swap or a mint uses from a deposit, from another position or
 * from the coins in no ledger: no part of the position's own.
 *
 * @param {object} s  The walk's state.
 * @param {number} i  Which coin.
 * @param {bigint} amount  How much of it.
 */
function _fromOutside(s, i, amount) {
  s.outside[i] += amount;
}

/*-
 *  What each kind of entry does to the walk's state: `(s, i, amount)`.
 *  A window holds every kind but coins into the position, which end it.
 */
const _APPLY = Object.freeze({
  fromPosition: _join,
  fromDeposit: _fromOutside,
  fromAnotherPosition: _fromOutside,
  foundInWallet: _fromOutside,
  toAnotherPosition: _leave,
  goneFromWallet: _leave,
  swappedAway: _sell,
  swappedFor: _buy,
});

/**
 * Every coin the position's own transactions put into one NFT: its mint
 * and each addition after it, as the ledger records them
 * (`intoPosition`). An addition another wallet paid for, such as the
 * mint of an NFT sent here, is in no ledger; the Lifetime results keep
 * those (src/bot/lifetime-hodl.js).
 *
 * @param {object[]} entries  The ledger's entries.
 * @param {string|number} tokenId  The NFT.
 * @param {object} o  The position's two coins, `token0` and `token1`.
 * @returns {bigint[]}  Each coin's amount, in its smallest unit.
 * @throws {Error} When an entry is in a coin that is neither of the two.
 */
function coinsIntoNft(entries, tokenId, o) {
  const into = _none();
  for (const e of entries)
    if (e.kind === "intoPosition" && String(e.tokenId) === String(tokenId))
      into[coinSide(e, o)] += BigInt(e.amount);
  return into;
}

/**
 * Every NFT of the position that was opened while the NFT before it
 * still held its coins, each with that earlier NFT: the pool then held
 * more than one of the wallet's positions at once.
 *
 * A rebalance empties its NFT before it mints the next, so coins come
 * out of the position (`fromPosition`) between the last time coins went
 * into one NFT and the first time they go into the next. An NFT whose
 * first coins follow the coins before them with nothing out in between
 * was opened during the life of the NFT those earlier coins went into.
 *
 * One walk of the ledger, however many NFTs it holds, and no reading of
 * the chain: the ledger already holds every one of these moves.
 *
 * @param {object[]} entries  The ledger's entries, in the order the
 *   blockchain made them.
 * @returns {Map<string, string>}  By the id of each NFT opened that way,
 *   the id of the NFT that still held its coins. An NFT whose first
 *   coins the ledger does not hold is not in it.
 */
function nftsOpenedBesideAnother(entries) {
  const beside = new Map();
  const opened = new Set();
  let lastInto = null;
  let outSince = false;
  for (const entry of entries) {
    if (entry.kind === "fromPosition") outSince = true;
    if (entry.kind !== "intoPosition") continue;
    const tokenId = String(entry.tokenId);
    if (!opened.has(tokenId)) {
      opened.add(tokenId);
      if (lastInto !== null && !outSince) beside.set(tokenId, lastInto);
    }
    lastInto = tokenId;
    outSince = false;
  }
  return beside;
}

/**
 * The coins a Rebalance entry's figures compare, from its position's
 * ledger.
 *
 * @param {object[]} entries  The ledger's entries, in the order the
 *   blockchain made them.
 * @param {object} o
 * @param {string|number} o.newTokenId  The NFT the rebalance minted.
 * @param {string} o.token0  The position's first coin.
 * @param {string} o.token1  The position's second coin.
 * @param {number} o.decimals0  The first coin's decimals.
 * @param {number} o.decimals1  The second coin's decimals.
 * @returns {{beforeRebalance: {amount0: number, amount1: number},
 *   afterRebalance: {amount0: number, amount1: number},
 *   leftBetweenTries: ({amount0: number, amount1: number}|null)}|null}
 *   Null when the ledger holds no mint of that NFT. `leftBetweenTries` is
 *   null when nothing left between the first swap and the last.
 * @throws {Error} When an entry is in a coin that is neither of the two,
 *   or a swap's purchase has no sale before it.
 */
function rebalanceCoinsFromLedger(entries, o) {
  const span = _window(entries, o.newTokenId);
  if (span === null) return null;
  const s = {
    own: _held(entries.slice(0, span.from), o),
    outside: _none(),
    before: null,
    after: null,
    joined: _none(),
    left: _none(),
    joinedSince: _none(),
    leftSince: _none(),
    sale: null,
  };
  for (const entry of entries.slice(span.from, span.to))
    _APPLY[entry.kind](s, coinSide(entry, o), BigInt(entry.amount));
  if (s.before === null) {
    s.before = [...s.own];
    s.after = [...s.own];
  }
  const coins = (pair) =>
    coinsFromUnits(pair[0], pair[1], o.decimals0, o.decimals1);
  return {
    beforeRebalance: coins([
      s.before[0] + s.joined[0],
      s.before[1] + s.joined[1],
    ]),
    afterRebalance: coins(s.after),
    leftBetweenTries: _isNone(s.left) ? null : coins(s.left),
  };
}

module.exports = {
  rebalanceCoinsFromLedger,
  coinsIntoNft,
  nftsOpenedBesideAnother,
};
