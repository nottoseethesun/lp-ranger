"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-sums.js
 * @module lp-position-accounting-ledger-sums
 * @description
 * What a position's LP Position Accounting Ledger adds up to, and whether
 * the ledger is current: pure, with no read of a file or of the chain.
 *
 * - **What the position holds in the wallet** (`ledgerHoldings`): the sum
 *   of its entries, coin by coin. This is its Wallet Residual.
 * - **The money put into it and taken out of it** (`ledgerMoneyFlows`):
 *   the entries that brought coins into its own coins from outside it (a
 *   deposit it used, `fromDeposit`; coins it took from another position,
 *   `fromAnotherPosition`; coins that were no position's when its move
 *   used them, `foundInWallet`), and those that took coins out of them to
 *   outside it (coins another position took, `toAnotherPosition`; coins
 *   that left the wallet by hand, `goneFromWallet`), each with its dollar
 *   value at its own block (`usd`). Fees collected and swaps move coins
 *   inside the position, so they are neither.
 * - **Whether the ledger is current** (`isLedgerCurrent`): built to the
 *   position's own last move, with the wallet's balances of the two coins
 *   now what they were at the ledger's last block, so no move, deposit or
 *   transfer by hand has reached them since.
 *
 * The entries are the position's own ledger's, read by the caller
 * (src/lib/lp-position-accounting-ledger-files.js); every entry is in one
 * of the position's two coins, which the ledger's check holds to.
 */

const { coinsCameIn } = require("../lib/lp-position-accounting-ledger-schema");

/*-
 *  The kinds that are money put in and taken out. The ledger's other kinds
 *  move coins inside the position.
 */
const _PUT_IN = new Set([
  "fromDeposit",
  "fromAnotherPosition",
  "foundInWallet",
]);
const _TAKEN_OUT = new Set(["toAnotherPosition", "goneFromWallet"]);

/**
 * Which of the pool's two coins an entry is in: 0 or 1.
 *
 * @param {{coin: string}} entry  A ledger entry.
 * @param {{token0: string, token1: string}} pool  The position's pool.
 * @returns {0|1}
 * @throws {Error} When the entry is in neither coin.
 */
function coinSide(entry, pool) {
  const coin = String(entry.coin).toLowerCase();
  if (coin === String(pool.token0).toLowerCase()) return 0;
  if (coin === String(pool.token1).toLowerCase()) return 1;
  throw new Error(
    `the ledger holds an entry in ${entry.coin}, which is neither of the position's two coins`,
  );
}

/**
 * What a run of entries leaves the position holding of each coin, in its
 * smallest unit.
 *
 * @param {object[]} entries  Ledger entries, in their order.
 * @param {{token0: string, token1: string}} pool  The position's pool.
 * @returns {{raw0: bigint, raw1: bigint}}
 * @throws {Error} When an entry is in neither of the pool's two coins.
 */
function ledgerHoldings(entries, pool) {
  const held = [0n, 0n];
  for (const e of entries) {
    const amount = BigInt(e.amount);
    held[coinSide(e, pool)] += coinsCameIn(e) ? amount : -amount;
  }
  return { raw0: held[0], raw1: held[1] };
}

/**
 * The money put into the position and taken out of it, coin by coin, and
 * in dollars at each entry's own block. A dollar total is null while one
 * of its entries has no price yet, so no figure is shown from a part.
 *
 * @param {object[]} entries  Ledger entries.
 * @param {{token0: string, token1: string}} pool  The position's pool.
 * @returns {{putIn: {raw0: bigint, raw1: bigint},
 *   takenOut: {raw0: bigint, raw1: bigint}, usdPutIn: number|null,
 *   usdTakenOut: number|null}}
 * @throws {Error} When an entry is in neither of the pool's two coins.
 */
function ledgerMoneyFlows(entries, pool) {
  const putIn = [0n, 0n];
  const takenOut = [0n, 0n];
  let usdPutIn = 0;
  let usdTakenOut = 0;
  for (const e of entries) {
    const into = _PUT_IN.has(e.kind);
    if (!into && !_TAKEN_OUT.has(e.kind)) continue;
    (into ? putIn : takenOut)[coinSide(e, pool)] += BigInt(e.amount);
    const usd = typeof e.usd === "number" ? e.usd : null;
    if (into)
      usdPutIn = usdPutIn === null || usd === null ? null : usdPutIn + usd;
    else
      usdTakenOut =
        usdTakenOut === null || usd === null ? null : usdTakenOut + usd;
  }
  return {
    putIn: { raw0: putIn[0], raw1: putIn[1] },
    takenOut: { raw0: takenOut[0], raw1: takenOut[1] },
    usdPutIn,
    usdTakenOut,
  };
}

/**
 * The coins taken out of the position, entry by entry, in the ledger's
 * order: coins another position took from it (`toAnotherPosition`), and
 * coins of its own that left the wallet by hand (`goneFromWallet`).
 *
 * @param {object[]} entries  Ledger entries.
 * @param {{token0: string, token1: string}} pool  The position's pool.
 * @returns {Array<{block: number, side: (0|1), raw: bigint}>}  Each
 *   entry's block, the pool's side its coin is on, and its amount in the
 *   coin's smallest unit.
 * @throws {Error} When an entry is in neither of the pool's two coins.
 */
function takenOutEntries(entries, pool) {
  const out = [];
  for (const e of entries)
    if (_TAKEN_OUT.has(e.kind))
      out.push({
        block: e.block,
        side: coinSide(e, pool),
        raw: BigInt(e.amount),
      });
  return out;
}

/**
 * Whether a position's ledger is current: not marked to be built again,
 * built at least to the position's own last move, and the wallet's
 * balances of the pool's two coins now what the build read at the
 * ledger's last block. Any move, deposit or transfer by hand since then
 * has changed one of them.
 *
 * @param {object} o
 * @param {{lastBlock: number, rebuildRequested?: boolean}} o.ledger  The
 *   position's ledger.
 * @param {{lastBlock: number, balances: Map<string, bigint>}|null} o.saved
 *   The balances the wallet's file saved (`savedBalances`).
 * @param {number|null} o.lastMoveBlock  The block of the position's own
 *   last rebalance or compound, or null when none is known.
 * @param {{raw0: bigint, raw1: bigint}} o.balancesNow  The wallet's
 *   balances of the two coins, read now.
 * @param {{token0: string, token1: string}} o.pool  The position's pool.
 * @returns {boolean}
 */
function isLedgerCurrent(o) {
  if (o.ledger.rebuildRequested === true || o.saved === null) return false;
  if (o.saved.lastBlock !== o.ledger.lastBlock) return false;
  if (o.lastMoveBlock !== null && o.ledger.lastBlock < o.lastMoveBlock)
    return false;
  const at = (coin) => o.saved.balances.get(String(coin).toLowerCase());
  return (
    at(o.pool.token0) === o.balancesNow.raw0 &&
    at(o.pool.token1) === o.balancesNow.raw1
  );
}

module.exports = {
  coinSide,
  ledgerHoldings,
  ledgerMoneyFlows,
  takenOutEntries,
  isLedgerCurrent,
};
