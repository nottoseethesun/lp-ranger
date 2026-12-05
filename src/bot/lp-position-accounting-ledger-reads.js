"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-reads.js
 * @module lp-position-accounting-ledger-reads
 * @description
 * What the Lifetime scan takes from the wallet's LP Position Accounting
 * Ledgers, which its first step has just brought up to the chain's head
 * (src/bot/lp-position-accounting-ledger-build.js), in place of reading
 * the chain itself:
 *
 * - **the deposits** of the position's two coins the wallet received
 *   between two blocks, one for each transaction, from the wallet's file
 *   of deposits, which keeps every deposit as it came in
 *   (`receivedDeposits`,
 *   src/bot/lp-position-accounting-waiting-deposits.js). The Lifetime
 *   scan counts what each rebalance's mint took in this way
 *   (src/bot/lifetime-hodl.js);
 * - **who paid for an addition** of liquidity: the wallet, when the
 *   position's ledger holds the wallet's coins going into its pool in
 *   that transaction (an `intoPosition` entry); another wallet when it
 *   holds none, since the wallet's coins then never moved;
 * - **the wallet's swaps** of the pool's two coins between two blocks,
 *   from the position's ledger: each transaction in which it sold one of
 *   the two coins (`swappedAway`) and bought the other (`swappedFor`).
 *   The rebuild of the compound list works out from them the fees a
 *   compound put back (`feesFromChain`, src/bot/compound-fees-on-chain.js).
 *
 * A reader never answers from files that fall short. The deposits and
 * the payer stop the scan, by throwing, when the files are not built to
 * the block asked about, or the ledger is marked to be built again: a
 * figure worked out from them would be saved as fact, and the scan tried
 * again works it out. The swaps answer null then, which leaves the
 * compound's fees unknown until a later rebuild, as a failed read of the
 * chain did.
 */

const config = require("../lib/config");
const { compositeKey } = require("../lib/bot-config-v2");
const { readLedger } = require("../lib/lp-position-accounting-ledger-files");
const {
  receivedDeposits,
} = require("./lp-position-accounting-waiting-deposits");

/**
 * The deposits of the position's two coins received after block `after`,
 * through block `through`, one entry for each transaction.
 *
 * @param {object} o  `ledgerReadsFor`'s position, wallet and folder.
 * @param {number} after  The last block left out.
 * @param {number} through  The last block counted.
 * @returns {Array<{txHash: string, block: number, raw0: bigint,
 *   raw1: bigint}>}  In block order, amounts in each coin's smallest unit.
 */
function _depositsIn(o, after, through) {
  const got = receivedDeposits(
    config.CHAIN_NAME,
    o.wallet,
    { token0: o.position.token0, token1: o.position.token1, after, through },
    o.dir,
  );
  if (got === null)
    throw new Error(
      `the wallet's LP Position Accounting Ledgers are not built yet, so the deposits after block ${after} are not known`,
    );
  if (got.builtTo < through)
    throw new Error(
      `the wallet's LP Position Accounting Ledgers are built to block ${got.builtTo}, short of block ${through}, so the deposits up to it are not known`,
    );
  return got.deposits;
}

/**
 * The position's ledger when it is built to `block` and not marked to be
 * built again, otherwise why not. Its file is named for the NFT the
 * position holds when the question is asked.
 *
 * @param {object} o  `ledgerReadsFor`'s position, wallet and folder.
 * @param {number} block  The block asked about.
 * @returns {{ledger: object}|{why: string}}
 */
function _ledgerTo(o, block) {
  const key = compositeKey(
    config.CHAIN_NAME,
    o.wallet,
    config.POSITION_MANAGER,
    o.position.tokenId,
  );
  const ledger = readLedger(key, o.dir);
  if (ledger === null)
    return {
      why: "the position's LP Position Accounting Ledger is not built yet",
    };
  if (ledger.rebuildRequested === true)
    return {
      why: "the position's LP Position Accounting Ledger is marked to be built again",
    };
  if (ledger.lastBlock < block)
    return {
      why: `the position's LP Position Accounting Ledger is built to block ${ledger.lastBlock}, short of block ${block}`,
    };
  return { ledger };
}

/**
 * Whether the wallet paid for the addition of liquidity in a transaction:
 * whether the position's ledger holds the wallet's coins going into its
 * pool in it.
 *
 * @param {object} o  `ledgerReadsFor`'s position, wallet and folder.
 * @param {string} txHash  The addition's transaction.
 * @param {number} block  Its block.
 * @returns {boolean}
 */
function _walletPaid(o, txHash, block) {
  const found = _ledgerTo(o, block);
  if (found.ledger === undefined)
    throw new Error(
      `${found.why}, so who paid for the addition of liquidity in transaction ${txHash} is not known`,
    );
  const tx = txHash.toLowerCase();
  return found.ledger.entries.some(
    (e) => e.kind === "intoPosition" && e.txHash.toLowerCase() === tx,
  );
}

/**
 * The wallet's swaps of the pool's two coins from `fromBlock` through
 * `toBlock`, but for the transactions named, from the position's ledger:
 * each transaction in which it sold one of the two coins and bought the
 * other, with what it traded. Null when the ledger falls short.
 *
 * @param {object} o  `ledgerReadsFor`'s position, wallet and folder.
 * @param {{fromBlock: number, toBlock: number, skip: string[]}} range
 *   The blocks, and the transactions left out: a compound's collect and
 *   its deposit.
 * @returns {Array<{sold: 0|1, sent: bigint, received: bigint}>|null}
 */
function _walletSwaps(o, range) {
  const found = _ledgerTo(o, range.toBlock);
  if (found.ledger === undefined) return null;
  const coins = [o.position.token0, o.position.token1].map((c) =>
    c.toLowerCase(),
  );
  const skip = new Set(range.skip.map((h) => String(h).toLowerCase()));
  const byTx = new Map();
  for (const e of found.ledger.entries) {
    if (e.block < range.fromBlock || e.block > range.toBlock) continue;
    if (e.kind !== "swappedAway" && e.kind !== "swappedFor") continue;
    const tx = e.txHash.toLowerCase();
    const side = coins.indexOf(e.coin.toLowerCase());
    if (skip.has(tx) || side === -1) continue;
    if (!byTx.has(tx)) byTx.set(tx, { away: [0n, 0n], for: [0n, 0n] });
    byTx.get(tx)[e.kind === "swappedAway" ? "away" : "for"][side] += BigInt(
      e.amount,
    );
  }
  const swaps = [];
  for (const t of byTx.values())
    for (const sold of [0, 1])
      if (t.away[sold] > 0n && t.for[1 - sold] > 0n)
        swaps.push({ sold, sent: t.away[sold], received: t.for[1 - sold] });
  return swaps;
}

/**
 * The Lifetime scan's readers of the wallet's ledgers, for one position.
 * Making them reads nothing: each reads the files when it is asked.
 *
 * @param {{tokenId: string|number, token0: string, token1: string}}
 *   position  The NFT the position holds, which names its ledger, and its
 *   pool's two coins.
 * @param {string} wallet  The wallet.
 * @param {string} [dir]  The ledgers' folder; left out, the scan cache's.
 * @returns {{depositsIn: (after: number, through: number) => object[],
 *   walletPaid: (txHash: string, block: number) => boolean,
 *   walletSwaps: (range: object) => object[]|null}}
 */
function ledgerReadsFor(position, wallet, dir) {
  const o = { position, wallet, dir };
  return {
    depositsIn: (after, through) => _depositsIn(o, after, through),
    walletPaid: (txHash, block) => _walletPaid(o, txHash, block),
    walletSwaps: (range) => _walletSwaps(o, range),
  };
}

module.exports = { ledgerReadsFor };
