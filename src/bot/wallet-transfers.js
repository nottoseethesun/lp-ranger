"use strict";

/**
 * @file src/bot/wallet-transfers.js
 * @module wallet-transfers
 * @description
 * Every move of a set of coins into and out of a wallet within a range of
 * blocks, grouped by transaction, in the order the blockchain made them:
 * what the LP Position Accounting Ledgers are built from
 * (src/bot/lp-position-accounting-ledger-build.js).
 *
 * A move is a coin's `Transfer` event to or from the wallet, read as the
 * deposit count reads them (`scanTransfers`, src/bot/wallet-deposits.js),
 * with the address the coins came from or went to. The chain's native
 * coin is held wrapped, and its wrapped form records a wrap and an unwrap
 * with events of their own (`scanWraps`): a wrap brings wrapped coins in,
 * an unwrap takes them out, and neither has another address. A wrapped
 * coin that also emits a `Transfer` for them, from or to the zero
 * address, as Ethereum's WETH9 does and PulseChain's WPLS does not, would
 * count each twice; so in a transaction with a wrap or an unwrap, the
 * wrapped coin's transfers from or to the zero address are left out.
 *
 * Every read is chunked to the endpoints' block-range cap, and a failed
 * read fails the whole answer: transfers missing from a refused query
 * would be read as coins that never moved.
 */

const { scanTransfers, scanWraps } = require("./wallet-deposits");

/** The zero address, as a move names an address. */
const _ZERO = "0x0000000000000000000000000000000000000000";

/**
 * An address as a move names it, from the 32-byte topic of a `Transfer`.
 *
 * @param {string} topic  The topic.
 * @returns {string}  The address, lower-cased.
 */
function _address(topic) {
  return `0x${topic.slice(-40)}`.toLowerCase();
}

/**
 * The transaction a move belongs to, made the first time one of its
 * moves is met.
 *
 * @param {Map<string, object>} byTx  The transactions so far, by hash.
 * @param {{txHash: string, block: number, txIndex: number}} m  A move.
 * @returns {{txHash: string, block: number, txIndex: number,
 *   moves: object[]}}
 */
function _txOf(byTx, m) {
  if (!byTx.has(m.txHash))
    byTx.set(m.txHash, {
      txHash: m.txHash,
      block: m.block,
      txIndex: m.txIndex,
      moves: [],
    });
  return byTx.get(m.txHash);
}

/**
 * Add one coin's transfers to their transactions.
 *
 * @param {Map<string, object>} byTx  The transactions so far, by hash.
 * @param {string} coin  The coin.
 * @param {object[]} transfers  From `scanTransfers`.
 */
function _addTransfers(byTx, coin, transfers) {
  for (const t of transfers)
    _txOf(byTx, t).moves.push({
      coin,
      dir: t.dir,
      amount: t.amount,
      other: _address(t.dir === "in" ? t.from : t.to),
      wrap: false,
      logIndex: t.logIndex,
    });
}

/**
 * Add the wrapped native coin's wraps or unwraps to their transactions,
 * each in place of that coin's transfers from or to the zero address in
 * the same transaction.
 *
 * @param {Map<string, object>} byTx  The transactions so far, by hash.
 * @param {string} coin  The wrapped native coin.
 * @param {Map<string, object>} wraps  From `scanWraps`.
 * @param {"in"|"out"} dir  In for wraps, out for unwraps.
 */
function _addWraps(byTx, coin, wraps, dir) {
  for (const [txHash, w] of wraps) {
    const tx = _txOf(byTx, { txHash, block: w.block, txIndex: w.txIndex });
    tx.moves = tx.moves.filter(
      (m) => !(m.coin === coin && m.dir === dir && m.other === _ZERO),
    );
    tx.moves.push({
      coin,
      dir,
      amount: w.wad,
      other: null,
      wrap: true,
      logIndex: w.logIndex,
    });
  }
}

/**
 * The wallet's moves of a set of coins within a block range, one entry
 * for each transaction, in chain order.
 *
 * @param {object} o
 * @param {object} o.provider  ethers provider with `getLogs`.
 * @param {object} o.ethersLib  ethers, for `id` and `zeroPadValue`.
 * @param {string[]} o.coins  The coins' contracts, each once.
 * @param {string} o.wallet  The wallet.
 * @param {number} o.fromBlock  First block read.
 * @param {number} o.toBlock  Last block read.
 * @param {string} [o.wrappedNativeAddress]  The wrapped native coin, read
 *   for its wraps and unwraps when it is one of the coins.
 * @param {string} [o.label]  Names the reader in the scan's progress
 *   lines.
 * @returns {Promise<Array<{txHash: string, block: number, txIndex: number,
 *   moves: Array<{coin: string, dir: "in"|"out", amount: bigint,
 *   other: (string|null), wrap: boolean, logIndex: number}>}>>}  Each
 *   move names its coin as `o.coins` gave it, and the address the coins
 *   came from or went to, lower-cased; null for a wrap or an unwrap.
 */
async function walletMovesInWindow(o) {
  const label = o.label || "ledgers";
  const read = (coin) =>
    scanTransfers(
      o.provider,
      o.ethersLib,
      coin,
      o.wallet,
      o.fromBlock,
      o.toBlock,
      label,
    );
  const transfers = await Promise.all(o.coins.map(read));
  const byTx = new Map();
  o.coins.forEach((coin, i) => _addTransfers(byTx, coin, transfers[i]));
  const wrapped = o.coins.find(
    (coin) =>
      typeof o.wrappedNativeAddress === "string" &&
      coin.toLowerCase() === o.wrappedNativeAddress.toLowerCase(),
  );
  if (wrapped !== undefined) {
    const readWraps = (event) =>
      scanWraps(
        o.provider,
        o.ethersLib,
        wrapped,
        o.wallet,
        o.fromBlock,
        o.toBlock,
        label,
        event,
      );
    const [wraps, unwraps] = await Promise.all([
      readWraps("Deposit"),
      readWraps("Withdrawal"),
    ]);
    _addWraps(byTx, wrapped, wraps, "in");
    _addWraps(byTx, wrapped, unwraps, "out");
  }
  const txs = [...byTx.values()];
  for (const tx of txs) tx.moves.sort((a, b) => a.logIndex - b.logIndex);
  return txs.sort((a, b) => a.block - b.block || a.txIndex - b.txIndex);
}

module.exports = { walletMovesInWindow };
