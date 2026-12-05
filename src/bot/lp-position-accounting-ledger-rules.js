"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-rules.js
 * @module lp-position-accounting-ledger-rules
 * @description
 * Which LP Position Accounting Ledger gets which coins: the entries a run
 * of the wallet's transactions makes, in whichever ledgers.
 *
 * A wallet's positions can share a coin, and a rebalance or a compound of
 * one uses the wallet's whole balance of its pool's two coins. So each
 * position keeps a ledger of its own coins in the wallet
 * (src/lib/lp-position-accounting-ledger-schema.js), and these rules say
 * whose coins each transaction moved (the user's design, 2026-12-03):
 *
 * 1. Coins that come out of a position, when its liquidity is removed or
 *    its fees are collected, go into its ledger.
 * 2. Coins a position's transaction sends out of the wallet, which are
 *    the coin a swap sells, a mint and a compound's deposit, come from
 *    one owner at a time until the amount is covered: the position's own
 *    ledger; then a deposit that waits, the oldest first; then coins in
 *    no ledger that are no deposit; then another position's ledger, the
 *    largest holder of the coin first, and then the next. So as few
 *    ledgers as possible change.
 * 3. Coins its swap buys go into its ledger.
 * 4. A deposit waits in no ledger until rule 2 uses it.
 * 5. Coins rule 2 takes from another position's ledger are entered in
 *    both: out of the one that gave them, into the one that used them.
 *
 * Coins the wallet held before its positions' first mints are in no
 * ledger either, and no position's until rule 2 uses them: a first mint
 * takes what it needs of them and leaves the rest. A wallet funded for
 * two positions that share a coin then funds each from the coins in no
 * ledger, and neither position takes the other's.
 *
 * A swap names no position. LP Ranger swaps only between a pool's own two
 * coins, so a swap is the position's whose pool holds both. Two positions
 * can hold the same two coins, in pools of different fees. The swap then
 * goes with the mint or deposit that follows it, when no removal or
 * collect comes first; and otherwise with the position whose removal or
 * collect came last with no mint or deposit of its own after it. A swap
 * of two coins no managed position's pool holds is the owner's own: the
 * coin sold left by hand, and the coin bought arrived by hand.
 *
 * Coins that arrive by a transaction that is no deposit and no part of a
 * rebalance or compound are in no ledger until rule 2 uses them. Coins
 * that leave by such a transaction come out of the coins in no ledger
 * first, then out of the ledgers, the largest holder's first, and last
 * out of a deposit that waits.
 *
 * A position that is no longer managed keeps its ledger. It makes no
 * move, so no swap is its own, and its coins go on leaving it by rules 2
 * and 5 as other positions use them.
 *
 * Amounts are whole numbers of a coin's smallest unit, as BigInt. A coin
 * is named by its address, in the EIP-55 form a ledger's entries hold.
 *
 * Pure: no files, no chain, no logging.
 */

const { coinsCameIn } = require("../lib/lp-position-accounting-ledger-schema");

/** A coin's name in the maps here: its address, lower-cased. */
const _lower = (coin) => String(coin).toLowerCase();

/** The smaller of two amounts. */
const _least = (a, b) => (a < b ? a : b);

/**
 * How much of a coin a ledger holds.
 *
 * @param {object} state  From `_begin`.
 * @param {string} key  The position's key.
 * @param {string} coin  The coin.
 * @returns {bigint}
 */
function _heldBy(state, key, coin) {
  return state.held.get(key).get(_lower(coin)) ?? 0n;
}

/**
 * Note that a position's removal or collect, or its mint or deposit, was
 * the last transaction to name it. A removal or collect opens a move, and
 * a mint or deposit ends it.
 *
 * @param {object} state  From `_begin`.
 * @param {string} key  The position's key.
 * @param {object} entry  The entry the transaction made.
 */
function _noteNamed(state, key, entry) {
  if (entry.kind !== "fromPosition" && entry.kind !== "intoPosition") return;
  state.named.set(key, {
    open: entry.kind === "fromPosition",
    block: entry.block,
  });
}

/**
 * Count an entry toward what its ledger holds.
 *
 * @param {object} state  From `_begin`.
 * @param {string} key  The position's key.
 * @param {object} entry  One of the ledger's entries.
 */
function _count(state, key, entry) {
  const coins = state.held.get(key);
  const coin = _lower(entry.coin);
  const amount = BigInt(entry.amount);
  const before = coins.get(coin) ?? 0n;
  coins.set(coin, coinsCameIn(entry) ? before + amount : before - amount);
  _noteNamed(state, key, entry);
}

/**
 * Add an entry to a ledger.
 *
 * @param {object} state  From `_begin`.
 * @param {string} key  The position's key.
 * @param {object} entry  The entry.
 */
function _put(state, key, entry) {
  state.added.get(key).push(entry);
  _count(state, key, entry);
}

/**
 * An entry of a transaction, as a ledger's file holds one.
 *
 * @param {object} state  From `_begin`.
 * @param {string} kind  The entry's kind.
 * @param {{block: number, txHash: string}} tx  The transaction.
 * @param {string} coin  The coin.
 * @param {bigint} amount  How much of it.
 * @param {object} [also]  What that kind holds beside.
 * @returns {object}
 */
function _entry(state, kind, tx, coin, amount, also = {}) {
  return {
    kind,
    block: tx.block,
    txHash: tx.txHash,
    coin: state.canon.get(_lower(coin)) ?? coin,
    amount: String(amount),
    ...also,
  };
}

/**
 * The dollar value of coins moved between positions, as an entry holds
 * it: left out while the caller knows no price for that block.
 *
 * @param {object} state  From `_begin`.
 * @param {string} coin  The coin.
 * @param {bigint} amount  How much of it.
 * @param {number} block  The block they moved in.
 * @returns {{usd: number}|{}}
 */
function _usdOf(state, coin, amount, block) {
  const usd = state.usdOf(state.canon.get(_lower(coin)) ?? coin, amount, block);
  return typeof usd === "number" && Number.isFinite(usd) && usd >= 0
    ? { usd }
    : {};
}

/**
 * Add coins to those in no ledger that are no deposit.
 *
 * @param {object} state  From `_begin`.
 * @param {string} coin  The coin.
 * @param {bigint} amount  How much of it.
 */
function _addLoose(state, coin, amount) {
  if (amount <= 0n) return;
  const key = _lower(coin);
  // A coin no position's pool holds is named as it was first given.
  if (!state.canon.has(key)) state.canon.set(key, coin);
  state.loose.set(key, (state.loose.get(key) ?? 0n) + amount);
}

/**
 * Take coins from those in no ledger that are no deposit.
 *
 * @param {object} state  From `_begin`.
 * @param {string} coin  The coin.
 * @param {bigint} need  How much is wanted.
 * @returns {bigint}  How much was there to take, `need` at most.
 */
function _takeLoose(state, coin, need) {
  const key = _lower(coin);
  const taken = _least(state.loose.get(key) ?? 0n, need);
  if (taken > 0n) state.loose.set(key, state.loose.get(key) - taken);
  return taken;
}

/**
 * Add a deposit to those that wait, behind the ones before it.
 *
 * @param {object} state  From `_begin`.
 * @param {{coin: string, amount: (bigint|string), txHash: string,
 *   block: number, usd: (number|null)}} d  The deposit, or what is left
 *   of one.
 */
function _addDeposit(state, d) {
  const left = BigInt(d.amount);
  if (left <= 0n) return;
  const key = _lower(d.coin);
  if (!state.deposits.has(key)) state.deposits.set(key, []);
  state.deposits.get(key).push({
    coin: d.coin,
    txHash: d.txHash,
    block: d.block,
    left,
    usdLeft: typeof d.usd === "number" ? d.usd : null,
  });
}

/**
 * Take coins from one waiting deposit, with their part of its dollar
 * value: all that is left of it when the coins are, so no rounding stays
 * behind.
 *
 * @param {object} d  The deposit, from `_addDeposit`.
 * @param {bigint} taken  How much of it, `d.left` at most.
 * @returns {{usd: number}|{}}  Empty while the deposit has no price.
 */
function _takeFromDeposit(d, taken) {
  const all = taken === d.left;
  const share = all ? 1 : Number(taken) / Number(d.left);
  d.left -= taken;
  if (d.usdLeft === null) return {};
  const usd = all ? d.usdLeft : d.usdLeft * share;
  d.usdLeft -= usd;
  return { usd };
}

/**
 * Cover part of a need from the deposits that wait, the oldest first,
 * each as money put in for the position that uses it.
 *
 * @param {object} state  From `_begin`.
 * @param {object} pos  The position.
 * @param {string} coin  The coin.
 * @param {bigint} need  How much is still to cover.
 * @param {object} tx  The transaction that uses the coins.
 * @returns {bigint}  How much is still to cover after them.
 */
function _coverFromDeposits(state, pos, coin, need, tx) {
  const waiting = state.deposits.get(_lower(coin)) ?? [];
  let rest = need;
  while (rest > 0n && waiting.length > 0) {
    const d = waiting[0];
    const taken = _least(d.left, rest);
    const usd = _takeFromDeposit(d, taken);
    _put(
      state,
      pos.key,
      _entry(state, "fromDeposit", tx, coin, taken, {
        depositTxHash: d.txHash,
        depositBlock: d.block,
        ...usd,
      }),
    );
    rest -= taken;
    if (d.left === 0n) waiting.shift();
  }
  return rest;
}

/**
 * The positions whose ledgers hold a coin, the largest holder first; of
 * two that hold the same, the one whose key sorts first. The positions
 * are held in the order of their keys (`_begin`), and the sort leaves
 * equal holders in the order it found them.
 *
 * @param {object} state  From `_begin`.
 * @param {string} coin  The coin.
 * @param {string|null} exceptKey  A position to leave out.
 * @returns {object[]}
 */
function _holders(state, coin, exceptKey) {
  return state.positions
    .filter((p) => p.key !== exceptKey && _heldBy(state, p.key, coin) > 0n)
    .sort((a, b) => {
      const more = _heldBy(state, b.key, coin) - _heldBy(state, a.key, coin);
      if (more === 0n) return 0;
      return more > 0n ? 1 : -1;
    });
}

/**
 * A position's key as it is at this point in the transactions: with the
 * NFT it holds now, the one its last removal or mint named. An entry names
 * the other position by it, so a ledger built again later holds the same
 * entries, whatever NFT that position has by then. A position that names
 * no NFT keeps the key it was given.
 *
 * @param {object} state  From `_begin`.
 * @param {{key: string}} pos  The position.
 * @returns {string}
 */
function _keyNow(state, pos) {
  const tokenId = state.nft.get(pos.key);
  if (tokenId === undefined) return pos.key;
  return `${pos.key.slice(0, pos.key.lastIndexOf("-"))}-${tokenId}`;
}

/**
 * Cover part of a need from the other positions' ledgers, the largest
 * holder first: out of the ledger that gives the coins, into the one that
 * uses them.
 *
 * @param {object} state  From `_begin`.
 * @param {object} pos  The position that uses the coins.
 * @param {string} coin  The coin.
 * @param {bigint} need  How much is still to cover.
 * @param {object} tx  The transaction that uses the coins.
 * @returns {bigint}  How much is still to cover after them.
 */
function _coverFromOthers(state, pos, coin, need, tx) {
  let rest = need;
  for (const other of _holders(state, coin, pos.key)) {
    if (rest <= 0n) break;
    const taken = _least(_heldBy(state, other.key, coin), rest);
    const usd = _usdOf(state, coin, taken, tx.block);
    _put(
      state,
      other.key,
      _entry(state, "toAnotherPosition", tx, coin, taken, {
        position: _keyNow(state, pos),
        ...usd,
      }),
    );
    _put(
      state,
      pos.key,
      _entry(state, "fromAnotherPosition", tx, coin, taken, {
        position: _keyNow(state, other),
        ...usd,
      }),
    );
    rest -= taken;
  }
  return rest;
}

/**
 * Rule 2: bring into a position's ledger the coins one of its
 * transactions sends out of the wallet, beyond what the ledger holds. The
 * coins come from one owner at a time: a deposit that waits, coins in no
 * ledger, then the other positions' ledgers. Coins no owner accounts for
 * were in the wallet all the same, in no ledger.
 *
 * @param {object} state  From `_begin`.
 * @param {object} pos  The position.
 * @param {string} coin  The coin.
 * @param {bigint} amount  How much the transaction sends out.
 * @param {object} tx  The transaction.
 */
function _cover(state, pos, coin, amount, tx) {
  const need = amount - _heldBy(state, pos.key, coin);
  if (need <= 0n) return;
  const afterDeposits = _coverFromDeposits(state, pos, coin, need, tx);
  const loose = _takeLoose(state, coin, afterDeposits);
  const rest = _coverFromOthers(state, pos, coin, afterDeposits - loose, tx);
  const found = loose + rest;
  if (found > 0n)
    _put(state, pos.key, _entry(state, "foundInWallet", tx, coin, found));
}

/**
 * Take coins that left the wallet by hand out of the deposits that wait,
 * the oldest first. No entry is made: they were in no ledger.
 *
 * @param {object} state  From `_begin`.
 * @param {string} coin  The coin.
 * @param {bigint} need  How much left beyond the other coins.
 */
function _dropFromDeposits(state, coin, need) {
  const waiting = state.deposits.get(_lower(coin)) ?? [];
  let rest = need;
  while (rest > 0n && waiting.length > 0) {
    const taken = _least(waiting[0].left, rest);
    _takeFromDeposit(waiting[0], taken);
    rest -= taken;
    if (waiting[0].left === 0n) waiting.shift();
  }
}

/**
 * Coins that left the wallet by a transaction that is no part of a
 * rebalance or compound: out of the coins in no ledger first, then out of
 * the ledgers, the largest holder's first, and last out of a deposit that
 * waits.
 *
 * @param {object} state  From `_begin`.
 * @param {string} coin  The coin.
 * @param {bigint} amount  How much left.
 * @param {object} tx  The transaction.
 */
function _left(state, coin, amount, tx) {
  let rest = amount - _takeLoose(state, coin, amount);
  for (const holder of _holders(state, coin, null)) {
    if (rest <= 0n) break;
    const taken = _least(_heldBy(state, holder.key, coin), rest);
    _put(state, holder.key, _entry(state, "goneFromWallet", tx, coin, taken));
    rest -= taken;
  }
  _dropFromDeposits(state, coin, rest);
}

/**
 * A transaction's coins, each with an amount above 0.
 *
 * @param {{coins: Array<{coin: string, amount: (bigint|string)}>}} tx
 * @returns {Array<{coin: string, amount: bigint}>}
 */
function _coinsOf(tx) {
  return tx.coins
    .map((c) => ({ coin: c.coin, amount: BigInt(c.amount) }))
    .filter((c) => c.amount > 0n);
}

/**
 * The position a removal or a mint names, by its key, which from then on
 * holds the NFT the transaction names.
 *
 * @param {object} state  From `_begin`.
 * @param {{position: string, tokenId: string}} tx  The transaction.
 * @returns {object}
 * @throws {Error} When the key is none of the positions'.
 */
function _positionOf(state, tx) {
  const pos = state.byKey.get(tx.position);
  if (pos === undefined)
    throw new Error(
      `The ledgers' rules were given a transaction of ${tx.position}, which is none of the positions given`,
    );
  state.nft.set(pos.key, String(tx.tokenId));
  return pos;
}

/**
 * Rule 1: coins that came out of a position go into its ledger.
 *
 * @param {object} state  From `_begin`.
 * @param {object[]} txs  The transactions.
 * @param {number} i  Which one.
 */
function _fromPosition(state, txs, i) {
  const tx = txs[i];
  const tokenId = String(tx.tokenId);
  const pos = _positionOf(state, tx);
  for (const { coin, amount } of _coinsOf(tx))
    _put(
      state,
      pos.key,
      _entry(state, "fromPosition", tx, coin, amount, { tokenId }),
    );
}

/**
 * A mint or a compound's deposit: the coins it sends are covered by rule
 * 2, then leave the position's ledger for its NFT. The position holds that
 * NFT from the start of the transaction, so another position whose coins
 * cover the mint names it by it.
 *
 * @param {object} state  From `_begin`.
 * @param {object[]} txs  The transactions.
 * @param {number} i  Which one.
 */
function _intoPosition(state, txs, i) {
  const tx = txs[i];
  const tokenId = String(tx.tokenId);
  const pos = _positionOf(state, tx);
  for (const { coin, amount } of _coinsOf(tx)) {
    _cover(state, pos, coin, amount, tx);
    _put(
      state,
      pos.key,
      _entry(state, "intoPosition", tx, coin, amount, { tokenId }),
    );
  }
}

/**
 * Of positions that hold the same two coins, the one whose mint or
 * deposit follows a swap with no removal or collect before it; null when
 * a removal or collect comes first, or nothing follows.
 *
 * @param {object} state  From `_begin`.
 * @param {object[]} txs  The transactions.
 * @param {number} i  The swap's place.
 * @param {object[]} candidates  The positions.
 * @returns {object|null}
 */
function _nextToMint(state, txs, i, candidates) {
  for (let j = i + 1; j < txs.length; j++) {
    const kind = txs[j].kind;
    if (kind !== "fromPosition" && kind !== "intoPosition") continue;
    const pos = state.byKey.get(txs[j].position);
    return kind === "intoPosition" && candidates.includes(pos) ? pos : null;
  }
  return null;
}

/**
 * Of positions that hold the same two coins, the one a transaction named
 * last: one whose removal or collect has no mint or deposit after it
 * before any other. The first of them, in the order of their keys, when
 * no transaction has named any, or when one block named two alike.
 *
 * @param {object} state  From `_begin`.
 * @param {object[]} candidates  The positions, in the order of their keys.
 * @returns {object}
 */
function _lastNamed(state, candidates) {
  const rank = (p) => state.named.get(p.key) ?? null;
  const later = (a, b) => {
    if (a.open !== b.open) return a.open;
    return a.block > b.block;
  };
  let best = null;
  for (const p of candidates) {
    const named = rank(p);
    if (named === null) continue;
    if (best === null || later(named, rank(best))) best = p;
  }
  return best ?? candidates[0];
}

/**
 * The position a swap is part of, or null for a swap of the owner's own.
 *
 * @param {object} state  From `_begin`.
 * @param {object[]} txs  The transactions.
 * @param {number} i  The swap's place.
 * @returns {object|null}
 */
function _swapOwner(state, txs, i) {
  const pair = [_lower(txs[i].sold.coin), _lower(txs[i].bought.coin)];
  const candidates = state.positions.filter(
    (p) =>
      p.managed !== false &&
      pair.every((coin) => p.coins.some((own) => _lower(own) === coin)),
  );
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  return (
    _nextToMint(state, txs, i, candidates) ?? _lastNamed(state, candidates)
  );
}

/**
 * A swap: the coin it sells is covered by rule 2 and leaves its
 * position's ledger, and by rule 3 the coin it buys goes in. A swap that
 * is no managed position's sold a coin that left by hand and bought one
 * that arrived by hand.
 *
 * @param {object} state  From `_begin`.
 * @param {object[]} txs  The transactions.
 * @param {number} i  Which one.
 */
function _swap(state, txs, i) {
  const tx = txs[i];
  const sold = BigInt(tx.sold.amount);
  const bought = BigInt(tx.bought.amount);
  const pos = _swapOwner(state, txs, i);
  if (pos === null) {
    if (sold > 0n) _left(state, tx.sold.coin, sold, tx);
    _addLoose(state, tx.bought.coin, bought);
    return;
  }
  if (sold > 0n) {
    _cover(state, pos, tx.sold.coin, sold, tx);
    _put(state, pos.key, _entry(state, "swappedAway", tx, tx.sold.coin, sold));
  }
  if (bought > 0n)
    _put(
      state,
      pos.key,
      _entry(state, "swappedFor", tx, tx.bought.coin, bought),
    );
}

/*- What each kind of transaction does: `(state, txs, i)`. */
const _APPLY = Object.freeze({
  fromPosition: _fromPosition,
  intoPosition: _intoPosition,
  swap: _swap,
  // Rule 4: a deposit waits in no ledger.
  deposit: (state, txs, i) => _addDeposit(state, txs[i]),
  arrived: (state, txs, i) =>
    _addLoose(state, txs[i].coin, BigInt(txs[i].amount)),
  left: (state, txs, i) =>
    _left(state, txs[i].coin, BigInt(txs[i].amount), txs[i]),
});

/**
 * What the rules hold as they go through the transactions: what each
 * ledger holds of each coin, from the entries it has; the deposits that
 * wait and the other coins in no ledger; and the entries made so far.
 * The positions are held in the order of their keys, so the answer is
 * the same in whatever order a caller gives them.
 *
 * @param {object} o  `ledgerEntriesFor`'s options.
 * @returns {object}
 */
function _begin(o) {
  const state = {
    positions: [...o.positions].sort((a, b) => (a.key < b.key ? -1 : 1)),
    byKey: new Map(),
    nft: new Map(),
    canon: new Map(),
    held: new Map(),
    named: new Map(),
    added: new Map(),
    deposits: new Map(),
    loose: new Map(),
    usdOf: typeof o.usdOf === "function" ? o.usdOf : () => null,
  };
  for (const p of state.positions) {
    state.added.set(p.key, []);
    state.held.set(p.key, new Map());
    state.byKey.set(p.key, p);
    if (p.nft !== undefined && p.nft !== null)
      state.nft.set(p.key, String(p.nft));
    for (const coin of p.coins) state.canon.set(_lower(coin), coin);
    for (const entry of o.entries?.[p.key] ?? []) _count(state, p.key, entry);
  }
  for (const d of o.waiting?.deposits ?? []) _addDeposit(state, d);
  for (const l of o.waiting?.loose ?? [])
    _addLoose(state, l.coin, BigInt(l.amount));
  return state;
}

/**
 * The coins in no ledger once the transactions are through: each deposit
 * that still waits, with what is left of it, and the other coins.
 *
 * @param {object} state  From `_begin`.
 * @returns {{deposits: object[], loose: object[]}}
 */
function _waiting(state) {
  const deposits = [];
  for (const waiting of state.deposits.values())
    for (const d of waiting)
      deposits.push({
        coin: d.coin,
        amount: d.left,
        txHash: d.txHash,
        block: d.block,
        usd: d.usdLeft,
      });
  const loose = [];
  for (const [coin, amount] of state.loose)
    if (amount > 0n)
      loose.push({ coin: state.canon.get(coin) ?? coin, amount });
  return { deposits, loose };
}

/**
 * The entries a run of the wallet's transactions makes, in whichever
 * ledgers, and the coins in no ledger after it.
 *
 * @param {object} o
 * @param {Array<{key: string, coins: string[], nft?: string,
 *   managed?: boolean}>} o.positions  Every position of the wallet whose
 *   ledger these transactions can change: its key, its pool's two coins as
 *   EIP-55 addresses, and the NFT it holds before the first transaction,
 *   which an entry of another position names it by until a removal or a
 *   mint of its own names another. One that is no longer managed has
 *   `managed: false`, and names no NFT.
 * @param {Record<string, object[]>} [o.entries]  Each ledger's entries so
 *   far, by the position's key.
 * @param {{deposits?: object[], loose?: object[]}} [o.waiting]  The coins
 *   in no ledger before the first transaction: each deposit that waits
 *   (`coin`, `amount`, `txHash`, `block`, and `usd`, its dollar value at
 *   its own block's prices, or null), oldest first; and the other coins
 *   (`coin`, `amount`).
 * @param {object[]} o.transactions  The wallet's transactions, in the
 *   order the blockchain made them. Each holds its `block`, its `txHash`
 *   and its `kind`:
 *   - `fromPosition`: liquidity removed or fees collected, with the
 *     `position` (its key), the `tokenId` and `coins` (`coin`, `amount`
 *     each);
 *   - `intoPosition`: a mint or a compound's deposit, with the
 *     `position`, the `tokenId` and `coins`;
 *   - `swap`: with `sold` and `bought` (`coin`, `amount` each);
 *   - `deposit`: coins from outside, with `coin`, `amount` and `usd`;
 *   - `arrived` and `left`: coins that came or went by a transaction
 *     that is none of those, with `coin` and `amount`.
 * @param {(coin: string, amount: bigint, block: number) =>
 *   (number|null)} [o.usdOf]  The dollar value of coins at a block's
 *   prices, for coins moved between positions; null where no price is
 *   known.
 * @returns {{entries: Record<string, object[]>, waiting: {deposits:
 *   object[], loose: object[]}}}  The entries to add to each ledger, by
 *   the position's key, in order; and the coins in no ledger after.
 * @throws {Error} When a transaction's kind is none of those, or a removal
 *   or a mint names a position that is none of `o.positions`.
 */
function ledgerEntriesFor(o) {
  const state = _begin(o);
  o.transactions.forEach((tx, i) => {
    if (!Object.hasOwn(_APPLY, tx.kind))
      throw new Error(
        `The ledgers' rules know no transaction of the kind ${JSON.stringify(tx.kind)}`,
      );
    _APPLY[tx.kind](state, o.transactions, i);
  });
  return { entries: Object.fromEntries(state.added), waiting: _waiting(state) };
}

module.exports = { ledgerEntriesFor };
