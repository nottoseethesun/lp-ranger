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
 * Re-scan Prices, and Reload Current Position, ask for one position's
 * ledger to be priced again in full (`repriceKey`): each of its entries of
 * money put in or taken out is priced again past the price cache, and its
 * `usd` replaced only once a new price arrives, so a bad price a service
 * once gave can be put right and a lookup that answers nothing changes
 * nothing.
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

/** Whether an entry is money put in or taken out. */
const _priceable = (e) => ENTRY_KINDS[e.kind].priced === true;

/** Whether an entry is money put in or taken out and has no price yet. */
const _unpriced = (e) => _priceable(e) && e.usd === undefined;

/**
 * The price source the scan pass hands the build: a pool's two coins'
 * prices at a block, in dollars for one whole coin, from the price
 * services in the operator's order, the price at the minute first; past
 * the price cache when `refresh` is asked, for a ledger priced again in
 * full. It answers null when the block's time is not known.
 *
 * @param {object} provider  ethers provider, for the block's time.
 * @returns {(pool: {address: string, token0: string, token1: string},
 *   block: number, refresh?: boolean) =>
 *   Promise<{price0: number, price1: number}|null>}
 */
function ledgerPriceAt(provider) {
  return async (pool, block, refresh = false) => {
    const ts = await getBlockTimestamp(provider, config.CHAIN_NAME, block);
    if (!(ts > 0)) return null;
    return fetchHistoricalPriceGecko(pool.address, ts, {
      token0Address: pool.token0,
      token1Address: pool.token1,
      blockNumber: block,
      refresh,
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
 * The dollar value of each entry of one ledger that a price is known for,
 * by the entry's place in the list: each unpriced entry, or, priced again
 * in full, each entry of money put in or taken out, at a price fetched
 * past the cache.
 *
 * @param {object} o  `priceLedgerEntries`' options.
 * @param {object} ledger  The ledger.
 * @param {Map<string, number>} decimals  The decimals read so far.
 * @param {boolean} reprice  Whether the ledger is priced again in full.
 * @returns {Promise<Map<number, number>>}
 */
async function _usdOfEntries(o, ledger, decimals, reprice) {
  const priceAt = o.priceAt;
  const prices = new Map();
  const usd = new Map();
  for (const [i, e] of ledger.entries.entries()) {
    if (!(reprice ? _priceable(e) : _unpriced(e))) continue;
    if (!prices.has(e.block))
      prices.set(e.block, await priceAt(ledger.pool, e.block, reprice));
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
 * Price the unpriced entries of a wallet's ledgers, and every entry of
 * money put in or taken out of the ledger `repriceKey` names, and write
 * each ledger that gained a price, if it is as it was before the lookups.
 *
 * @param {object} o
 * @param {string} o.blockchain  The chain's name, as the positions' keys
 *   hold it.
 * @param {string} o.wallet  The wallet's address, as the keys hold it.
 * @param {string} o.dir  The ledgers' folder.
 * @param {object} o.provider  ethers provider, for the blocks' times and
 *   the coins' decimals.
 * @param {object} o.ethersLib  ethers, for `Contract`.
 * @param {Function} o.priceAt  `(pool, block, refresh) =>
 *   {price0, price1}|null`: `ledgerPriceAt`, or a test's stand-in.
 * @param {string|null} [o.repriceKey]  The position whose ledger is priced
 *   again in full, past the price cache; none when omitted.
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
      const reprice = key === o.repriceKey;
      if (!ledger.entries.some(reprice ? _priceable : _unpriced)) continue;
      const usd = await _usdOfEntries(o, ledger, decimals, reprice);
      /*- What still has no price after this pass, a write that fails
       *  included. */
      const newlyPriced = [...usd.keys()].filter((i) =>
        _unpriced(ledger.entries[i]),
      ).length;
      tally.waiting += ledger.entries.filter(_unpriced).length - newlyPriced;
      if (usd.size === 0) continue;
      const now = readLedger(key, o.dir);
      if (JSON.stringify(now) !== JSON.stringify(ledger)) {
        tally.waiting += newlyPriced;
        continue;
      }
      const entries = ledger.entries.map((e, i) =>
        usd.has(i) ? { ...e, usd: usd.get(i) } : e,
      );
      if (writeLedger(key, { ...ledger, entries }, o.dir))
        tally.priced += usd.size;
      else tally.waiting += newlyPriced;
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

/**
 * What makes two entries the same move: its kind, transaction, coin and
 * amount, and the deposit or position it names.
 *
 * @param {object} e  An entry.
 * @returns {string}
 */
function _moveKey(e) {
  return [
    e.kind,
    String(e.txHash).toLowerCase(),
    String(e.coin).toLowerCase(),
    e.amount,
    e.depositTxHash ?? "",
    e.position ?? "",
  ].join("|");
}

/**
 * A ledger's entries as a build from the first mint writes them, each
 * with the price the ledger's old entry of the same move had (`_moveKey`),
 * so a rebuild over the wallet's kept moves sends only what is new to the
 * price services, and no figure loses its dollars meanwhile. An old entry
 * lends its price once.
 *
 * @param {object[]} before  The ledger's entries as it held them.
 * @param {object[]} after  Its entries as the build gives them.
 * @returns {object[]}  `after`, each entry with no price taking the price
 *   of the same move in `before`, if that had one.
 */
function carryPrices(before, after) {
  const priced = new Map();
  for (const e of before) {
    if (typeof e.usd !== "number") continue;
    const key = _moveKey(e);
    if (!priced.has(key)) priced.set(key, []);
    priced.get(key).push(e.usd);
  }
  return after.map((e) => {
    if (!_unpriced(e)) return e;
    const held = priced.get(_moveKey(e));
    return held !== undefined && held.length > 0
      ? { ...e, usd: held.shift() }
      : e;
  });
}

module.exports = { priceLedgerEntries, ledgerPriceAt, carryPrices };
