/**
 * @file src/bot/compound-fees-on-chain.js
 * @module compound-fees-on-chain
 * @description
 * The fees a compound's deposit put back, worked out from the chain, for a
 * compound whose record does not name them: one LP Ranger made before it
 * kept that record, or one made outside LP Ranger.
 *
 * A compound collects its NFT's fees, may swap part of one fee coin for
 * the other so the coins fit the range, and deposits them back into the
 * same NFT. When the swap runs, the deposit is offered the wallet's whole
 * balance of the pool's two coins, so it can take in coins that are not
 * fees: a deposit the owner sent, or coins a rebalance left in the wallet.
 * Only the fees count as Fees Compounded (src/bot/compounded-coins.js).
 * LP Ranger records them as it makes a compound, from the wallet's
 * readings. For any other compound the chain shows each step:
 *
 * - the collect: the `Collect` event just before the deposit, within one
 *   span of log blocks (`collectBeforeDeposit`, src/bot/nft-move-rules.js),
 *   is what it brought in;
 * - the swap: each transaction between the collect and the deposit in
 *   which the wallet sold one of the pool's coins and bought the other,
 *   from the position's LP Position Accounting Ledger (`walletSwaps`,
 *   src/bot/lp-position-accounting-ledger-reads.js), is what it traded;
 * - the deposit: its `IncreaseLiquidity` event is what went in.
 *
 * The fee coins after the swap are what the collect brought in, less what
 * the swap sold of one coin, plus what it bought of the other. Of each
 * coin, the deposit put back its fees first, up to those fee coins, and
 * the rest of it came from the wallet's other coins; the fee coins it did
 * not put back stayed in the wallet. That is the rule LP Ranger applies to
 * its own compounds' readings (`compoundFeeUnits`), with the readings
 * taken to show nothing but the fee coins. A deposit with no collect
 * before it collected nothing, so all of it came from the wallet.
 *
 * A rebuild of the compound list asks `feesFromChain` for each compound
 * whose record names no fees (src/bot/compound-activity-figures.js), with
 * the swap reader for its position, which the Lifetime scan hands in
 * (src/bot/bot-recorder-lifetime.js), and keeps the answer on the
 * compound's entry, so each compound is worked out once. A scan pass asks
 * for that rebuild while the open NFT holds a compound whose fees are not
 * named yet (`namesNoFeesOn`, src/bot/compounded-coins.js).
 */

"use strict";

const { log } = require("../lib/log");
const { isPlainObject } = require("../lib/plain-object");
const {
  chainOrder,
  sameHex,
  collectBeforeDeposit,
} = require("./nft-move-rules");
const { compoundedFields } = require("./compounded-coins");

/**
 * A compound's deposit among its NFT's events, and the collect that began
 * it (null when nothing was collected for it). Null when the NFT's events
 * do not hold the deposit.
 *
 * @param {{txHash: string}} compound  The compound.
 * @param {object|undefined} nft  The NFT's events: `ilEvents`,
 *   `collectEvents`.
 * @param {number} span  The span of log blocks the collect is looked for
 *   in.
 * @returns {{own: object, collect: object|null}|null}
 */
function depositAndCollect(compound, nft, span) {
  if (!isPlainObject(nft)) return null;
  const own = (nft.ilEvents ?? []).find((e) =>
    sameHex(e.txHash, compound.txHash),
  );
  if (own === undefined) return null;
  const kinds = [
    ...(nft.collectEvents ?? []).map((e) => ({ ...e, kind: "collect" })),
    ...(nft.ilEvents ?? []).map((e) => ({ ...e, kind: "deposit" })),
  ].sort(chainOrder);
  return { own, collect: collectBeforeDeposit(kinds, own, span) };
}

/**
 * The fee coins after the swaps: what the collect brought in, less what
 * the swaps sold of one coin, plus what they bought of the other; none
 * below zero.
 *
 * @param {{raw0: bigint, raw1: bigint}} collected
 * @param {Array<{sold: 0|1, sent: bigint, received: bigint}>} swaps
 * @returns {{raw0: bigint, raw1: bigint}}
 */
function feeCoinsAfterSwaps(collected, swaps) {
  const coins = [BigInt(collected.raw0), BigInt(collected.raw1)];
  for (const s of swaps) {
    coins[s.sold] -= s.sent;
    coins[1 - s.sold] += s.received;
  }
  return {
    raw0: coins[0] > 0n ? coins[0] : 0n,
    raw1: coins[1] > 0n ? coins[1] : 0n,
  };
}

/**
 * The fee fields a compound's record keeps, from its deposit and its fee
 * coins after the swap: the fees it put back (`amount0Compounded`,
 * `amount1Compounded`) and those it left in the wallet
 * (`amount0FeesLeft`, `amount1FeesLeft`), in each coin's smallest unit.
 *
 * @param {{amount0Deposited: bigint|string, amount1Deposited: bigint|string}}
 *   deposited  What the deposit took.
 * @param {{raw0: bigint, raw1: bigint}} feeCoins  From `feeCoinsAfterSwaps`.
 * @returns {object}  Empty when an amount is not one.
 */
function feeFieldsOf(deposited, feeCoins) {
  /*- The wallet's readings taken to show nothing but the fee coins, so
   *  the deposit counts fees first, up to them (`compoundFeeUnits`). */
  const f = compoundedFields(
    { raw0: 0n, raw1: 0n },
    feeCoins,
    deposited,
    0,
    0,
    feeCoins,
  );
  if (f.amount0Compounded === undefined) return {};
  return {
    amount0Compounded: f.amount0Compounded,
    amount1Compounded: f.amount1Compounded,
    amount0FeesLeft: f.amount0FeesLeft,
    amount1FeesLeft: f.amount1FeesLeft,
  };
}

/**
 * The swaps between a compound's collect and its deposit, or null when
 * they are not known: a reader that fails, or a ledger that falls short
 * of the deposit, leaves the compound's fees unknown rather than failing
 * the rebuild, and a later rebuild works them out.
 *
 * @param {{own: object, collect: object}} found  From `depositAndCollect`.
 * @param {Function} walletSwaps  The position's swap reader.
 * @returns {Promise<Array<object>|null>}
 */
async function _swapsOf(found, walletSwaps) {
  try {
    const swaps = await walletSwaps({
      fromBlock: found.collect.blockNumber,
      toBlock: found.own.blockNumber,
      skip: [found.collect.txHash, found.own.txHash],
    });
    if (swaps === null)
      log.info(
        "[bot] the position's LP Position Accounting Ledger is not built to the compound in block %d, so its fees stay unknown until a later rebuild",
        found.own.blockNumber,
      );
    return swaps;
  } catch (err) {
    log.warn(
      "[bot] a compound's swap could not be read, so its fees stay unknown: %s",
      err.message,
    );
    return null;
  }
}

/**
 * The fee fields a compound's record lacks, from the chain. Empty when
 * they cannot be worked out, so the compound counts its whole deposit as
 * before, until a later rebuild reads them.
 *
 * @param {{txHash: string}} compound  As the rebuild found it.
 * @param {object|undefined} nft  The NFT's events.
 * @param {object} opts
 * @param {number} opts.span  The span of log blocks the collect is
 *   looked for in.
 * @param {Function} [opts.walletSwaps]  `(range) => swaps`, given
 *   `fromBlock`, `toBlock` and `skip`: the wallet's swaps of the pool's
 *   two coins, `{sold, sent, received}` each, or null when the ledger
 *   falls short (`ledgerReadsFor`,
 *   src/bot/lp-position-accounting-ledger-reads.js).
 * @returns {Promise<object>}  From `feeFieldsOf`.
 */
async function feesFromChain(compound, nft, opts) {
  const found = depositAndCollect(compound, nft, opts.span);
  if (found === null) return {};
  const deposited = {
    amount0Deposited: found.own.amount0,
    amount1Deposited: found.own.amount1,
  };
  if (found.collect === null)
    return feeFieldsOf(deposited, { raw0: 0n, raw1: 0n });
  if (typeof opts.walletSwaps !== "function") return {};
  const swaps = await _swapsOf(found, opts.walletSwaps);
  if (swaps === null) return {};
  const collected = {
    raw0: BigInt(found.collect.amount0),
    raw1: BigInt(found.collect.amount1),
  };
  return feeFieldsOf(deposited, feeCoinsAfterSwaps(collected, swaps));
}

module.exports = {
  depositAndCollect,
  feeCoinsAfterSwaps,
  feeFieldsOf,
  feesFromChain,
};
