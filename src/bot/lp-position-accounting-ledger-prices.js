"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-prices.js
 * @module lp-position-accounting-ledger-prices
 * @description
 * Put a dollar value on each entry of a wallet's LP Position Accounting
 * Ledgers that is money put into a position or taken out of it: a deposit
 * it used, coins it took from another position or gave to one, coins that
 * were no position's when its move used them, coins that left the wallet
 * by hand (the kinds the ledger's schema marks `priced`,
 * src/lib/lp-position-accounting-ledger-schema.js). Each is priced at its
 * own block, the moment its coins became or stopped being the position's,
 * and Total Lifetime Deposit adds those dollars up
 * (src/bot/lp-position-accounting-ledger-sums.js).
 *
 * It runs after every build of the wallet's ledgers, under the same lock
 * (src/bot/lp-position-accounting-ledger-build.js), and prices the entries
 * that have no `usd` yet: those the build just added, and any no price
 * service could price before. A price comes from the price services in
 * the operator's order, the price at the minute first
 * (`fetchHistoricalPriceGecko`, src/bot/price-fetcher.js), by the pool the
 * ledger names. An entry none can price keeps no `usd`, and is asked
 * about again at the next build; until then the dollar figure that needs
 * it shows no figure.
 *
 * The lookups take time, so they are made outside the build's checked
 * write, and this pass writes the same careful way: each ledger is read
 * again, in one step with no read of the chain, and written only if it is
 * as it was before the lookups. A ledger renamed by a rebalance, or marked
 * by Reload Current Position, meanwhile is left for the next build.
 *
 * Never throws: a failure is logged, and the entries stay unpriced.
 */

const { formatUnits } = require("ethers");
const config = require("../lib/config");
const { log } = require("../lib/log");
const { parseCompositeKey } = require("../lib/composite-key");
const {
  ledgerKeys,
  readLedger,
} = require("../lib/lp-position-accounting-ledger-files");
const { ENTRY_KINDS } = require("../lib/lp-position-accounting-ledger-schema");
const { writeLedger } = require("./lp-position-accounting-ledger-writes");
const { getBlockTimestamp } = require("./block-time-cache");
const { fetchHistoricalPriceGecko } = require("./price-fetcher");
const { abbrAddr } = require("./logger");

/** What a coin's contract is asked for its decimals. */
const _DECIMALS_ABI = ["function decimals() view returns (uint8)"];

/** Whether an entry is money put in or taken out and has no price yet. */
const _unpriced = (e) =>
  ENTRY_KINDS[e.kind].priced === true && e.usd === undefined;

/**
 * The price source the scan pass hands the build: a pool's two coins'
 * prices at a block, in dollars for one whole coin, from the price
 * services in the operator's order, the price at the minute first. It
 * answers null when the block's time is not known.
 *
 * @param {object} provider  ethers provider, for the block's time.
 * @returns {(pool: {address: string, token0: string, token1: string},
 *   block: number) => Promise<{price0: number, price1: number}|null>}
 */
function ledgerPriceAt(provider) {
  return async (pool, block) => {
    const ts = await getBlockTimestamp(provider, config.CHAIN_NAME, block);
    if (!(ts > 0)) return null;
    return fetchHistoricalPriceGecko(pool.address, ts, {
      token0Address: pool.token0,
      token1Address: pool.token1,
      blockNumber: block,
    });
  };
}

/**
 * A coin's decimals, read once a pass.
 *
 * @param {object} o  `priceLedgerEntries`' options.
 * @param {Map<string, number>} seen  The decimals read so far.
 * @param {string} coin  The coin's address.
 * @returns {Promise<number>}
 */
async function _decimalsOf(o, seen, coin) {
  const k = coin.toLowerCase();
  if (!seen.has(k)) {
    const read = o.decimalsOf
      ? o.decimalsOf(coin)
      : new o.ethersLib.Contract(coin, _DECIMALS_ABI, o.provider).decimals();
    seen.set(k, Number(await read));
  }
  return seen.get(k);
}

/**
 * The dollar value of each unpriced entry of one ledger that a price is
 * known for, by the entry's place in the list.
 *
 * @param {object} o  `priceLedgerEntries`' options.
 * @param {object} ledger  The ledger.
 * @param {Map<string, number>} decimals  The decimals read so far.
 * @returns {Promise<Map<number, number>>}
 */
async function _usdOfEntries(o, ledger, decimals) {
  const priceAt = o.priceAt;
  const prices = new Map();
  const usd = new Map();
  for (const [i, e] of ledger.entries.entries()) {
    if (!_unpriced(e)) continue;
    if (!prices.has(e.block))
      prices.set(e.block, await priceAt(ledger.pool, e.block));
    const p = prices.get(e.block);
    const coin = e.coin.toLowerCase();
    const price =
      coin === ledger.pool.token0.toLowerCase()
        ? p?.price0
        : coin === ledger.pool.token1.toLowerCase()
          ? p?.price1
          : undefined;
    if (!(typeof price === "number" && Number.isFinite(price) && price > 0))
      continue;
    const coins = Number(
      formatUnits(BigInt(e.amount), await _decimalsOf(o, decimals, e.coin)),
    );
    usd.set(i, coins * price);
  }
  return usd;
}

/**
 * Price the unpriced entries of a wallet's ledgers, and write each ledger
 * that gained a price, if it is as it was before the lookups.
 *
 * @param {object} o
 * @param {string} o.blockchain  The chain's name, as the positions' keys
 *   hold it.
 * @param {string} o.wallet  The wallet's address, as the keys hold it.
 * @param {string} o.dir  The ledgers' folder.
 * @param {object} o.provider  ethers provider, for the blocks' times and
 *   the coins' decimals.
 * @param {object} o.ethersLib  ethers, for `Contract`.
 * @param {Function} o.priceAt  `(pool, block) => {price0, price1}|null`:
 *   `ledgerPriceAt`, or a test's stand-in.
 * @param {Function} [o.decimalsOf]  `(coin) => decimals`, in place of the
 *   coin's contract (tests).
 * @returns {Promise<{priced: number, waiting: number}>}  The entries
 *   priced, and those that still wait for a price.
 */
async function priceLedgerEntries(o) {
  const tally = { priced: 0, waiting: 0 };
  try {
    const wallet = o.wallet.toLowerCase();
    const decimals = new Map();
    for (const key of ledgerKeys(o.dir)) {
      const named = parseCompositeKey(key);
      if (named.blockchain !== o.blockchain) continue;
      if (named.wallet.toLowerCase() !== wallet) continue;
      const ledger = readLedger(key, o.dir);
      if (ledger === null || ledger.rebuildRequested === true) continue;
      const needed = ledger.entries.filter(_unpriced).length;
      if (needed === 0) continue;
      const usd = await _usdOfEntries(o, ledger, decimals);
      tally.waiting += needed - usd.size;
      if (usd.size === 0) continue;
      const now = readLedger(key, o.dir);
      if (JSON.stringify(now) !== JSON.stringify(ledger)) {
        tally.waiting += usd.size;
        continue;
      }
      const entries = ledger.entries.map((e, i) =>
        usd.has(i) ? { ...e, usd: usd.get(i) } : e,
      );
      if (writeLedger(key, { ...ledger, entries }, o.dir))
        tally.priced += usd.size;
      else tally.waiting += usd.size;
    }
  } catch (err) {
    log.warn(
      "[ledgers] %s wallet %s: the LP Position Accounting Ledgers' entries could not be priced, and are asked about again at the next build: %s",
      config.CHAIN_NAME,
      abbrAddr(o.wallet),
      err.message,
    );
  }
  if (tally.priced > 0 || tally.waiting > 0)
    log.info(
      "[ledgers] %s wallet %s: %d entr%s of money put in or taken out priced, %d still wait for a price",
      config.CHAIN_NAME,
      abbrAddr(o.wallet),
      tally.priced,
      tally.priced === 1 ? "y" : "ies",
      tally.waiting,
    );
  return tally;
}

module.exports = { priceLedgerEntries, ledgerPriceAt };
