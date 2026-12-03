/**
 * @file src/bot/liquidity-pair-details.js
 * @module liquidityPairDetails
 * @description
 * Disk-backed JSON cache of "extra" details about a (blockchain, NFT factory,
 * wallet, token0, token1, fee) liquidity-pair scope — i.e. one entry per
 * unique asset configuration regardless of which specific pool address holds
 * the position at any given time.  The same scope key is used as the suffix
 * of `event-cache-*.json` filenames; see {@link liquidityPairScopeKey} in
 * `cache-store.js`.
 *
 * The first cached field is `initialResidualData`: the wallet's balances of
 * token0/token1 (and their USD prices) at the block of the very first
 * `IncreaseLiquidity` event for that scope, read at end-of-block state so
 * the value reflects what was left over **after** the first mint consumed
 * its inputs.  This is the baseline residual produced by the initial LP
 * creation itself; subtracting it from the live `walletResiduals()` figure
 * isolates residuals attributable to subsequent rebalances and compounds
 * (which are the ones that should count toward Lifetime Net P&L).
 *
 * Cache file: `app-data/scan-cache/liquidity-pair-details-cache.json`
 * (gitignored; src/lib/scan-cache-dir.js).  Wiped
 * by the standard cache-cleanup utilities — this is a pure performance
 * optimisation, never a source of truth.
 *
 * Lazy-loaded on first access; written atomically (tmp + rename) on each
 * mutation so that a SIGINT mid-write cannot leave a truncated file.
 */

"use strict";

const { log } = require("../lib/log");
const { tellFileProblem } = require("../lib/file-problem");
const fs = require("fs");
const path = require("path");
const { liquidityPairScopeKey } = require("../lib/cache-store");
const { fetchHistoricalPriceGecko } = require("./price-fetcher");
const { scanCachePath } = require("../lib/scan-cache-dir");
const { readEnv } = require("../lib/env-settings");

/*-
 *  `LIQUIDITY_PAIR_DETAILS_CACHE_PATH` moves the file, read through
 *  `readEnv`, so a blank value names none. Under `node --test` the cache
 *  folder is the test process's own anyway (`scanCachePath`).
 */
const _CACHE_PATH =
  readEnv("LIQUIDITY_PAIR_DETAILS_CACHE_PATH") ??
  scanCachePath("liquidity-pair-details-cache.json");

/** Minimal ERC-20 ABI fragment — only what we need for historical balances. */
const _ERC20_BALANCE_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function decimals() view returns (uint8)",
];

/**
 * @typedef {Object} InitialResidualData
 * @property {string} date          - ISO timestamp of the first-mint block.
 * @property {number} token0Amount  - Human-readable float (decimals applied).
 * @property {number} token1Amount  - Human-readable float (decimals applied).
 * @property {number} token0Price   - USD price at the first-mint block.
 * @property {number} token1Price   - USD price at the first-mint block.
 */

/** @type {Record<string, { initialResidualData?: InitialResidualData }>|null} */
let _cache = null;

/**
 * Lazy-load the cache from disk, starting empty on any error: a cache not
 * written yet, or one that cannot be read, which is told as every caught
 * file failure is (src/lib/file-problem.js).
 */
function _ensureLoaded() {
  if (_cache !== null) return;
  try {
    _cache = JSON.parse(fs.readFileSync(_CACHE_PATH, "utf8"));
  } catch (err) {
    tellFileProblem({ doing: "read", file: _CACHE_PATH, err });
    _cache = {};
  }
}

/** Atomically persist the in-memory cache to disk. */
function _persist() {
  if (!_cache) return;
  const dir = path.dirname(_CACHE_PATH);
  const tmp = _CACHE_PATH + ".tmp";
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(_cache, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, _CACHE_PATH);
  } catch (err) {
    tellFileProblem({ doing: "write to", file: _CACHE_PATH, err });
  }
}

/**
 * Return the `initialResidualData` entry for the given scope key, or null
 * if the cache has no entry yet.
 *
 * @param {string} scopeKey - As built by {@link liquidityPairScopeKey}.
 * @returns {InitialResidualData|null}
 */
function loadInitialResidualData(scopeKey) {
  _ensureLoaded();
  const entry = _cache[scopeKey];
  return entry && entry.initialResidualData ? entry.initialResidualData : null;
}

/**
 * A wallet's balance of one token at the end of a past block, in the
 * token's smallest unit, exactly as the chain holds it.
 *
 * `readBalanceAt` below gives the same balance in whole coins. A caller
 * that sets this reading beside ones taken live, which are turned into
 * coins by `coinsFromUnits` (src/lib/coin-value.js), takes the units here
 * and turns them into coins the same way, so two readings of one balance
 * come out as the same number (src/bot/earlier-drain.js).
 *
 * @param {Object}  args
 * @param {string}  args.tokenAddress
 * @param {string}  args.wallet
 * @param {number}  args.blockTag        - Block number to read at.
 * @param {Object}  args.provider        - ethers JsonRpcProvider.
 * @param {Object}  args.ethersLib       - ethers module reference.
 * @returns {Promise<bigint>}
 */
async function readBalanceUnitsAt({
  tokenAddress,
  wallet,
  blockTag,
  provider,
  ethersLib,
}) {
  const erc20 = new ethersLib.Contract(
    tokenAddress,
    _ERC20_BALANCE_ABI,
    provider,
  );
  return erc20.balanceOf(wallet, { blockTag });
}

/**
 * A wallet's balance of one token at the end of a past block, in whole
 * coins.
 *
 * Reading a balance as of a past block needs an endpoint that keeps past
 * state; one that has pruned it refuses the read, and the caller handles
 * the refusal. This module reads the wallet's leftover right after the
 * first mint this way, and a rebalance rebuilt from the chain reads the
 * wallet around its drain and mint the same way
 * (src/bot/bot-rebalance-figures.js). A caller that already knows the
 * token's decimals passes them, saving a call.
 *
 * @param {Object}  args
 * @param {string}  args.tokenAddress
 * @param {string}  args.wallet
 * @param {number}  args.blockTag        - Block number to read at.
 * @param {Object}  args.provider        - ethers JsonRpcProvider.
 * @param {Object}  args.ethersLib       - ethers module reference.
 * @param {number}  [args.decimals]      - The token's decimals, if known.
 * @returns {Promise<number>} Human-readable float balance.
 */
async function readBalanceAt({
  tokenAddress,
  wallet,
  blockTag,
  provider,
  ethersLib,
  decimals,
}) {
  const erc20 = new ethersLib.Contract(
    tokenAddress,
    _ERC20_BALANCE_ABI,
    provider,
  );
  const known = typeof decimals === "number";
  const [raw, d] = await Promise.all([
    erc20.balanceOf(wallet, { blockTag }),
    known ? decimals : erc20.decimals(),
  ]);
  return Number(ethersLib.formatUnits(raw, d));
}

/** Validate required args; log + return false if any are missing/invalid. */
function _hasRequiredArgs(args) {
  const required = [
    "chain",
    "factory",
    "wallet",
    "token0",
    "token1",
    "fee",
    "firstMintBlock",
    "firstMintTimestamp",
    "poolAddress",
    "provider",
    "ethersLib",
  ];
  const missing = required.filter((k) => {
    const v = args[k];
    if (k === "fee") return v === undefined || v === null;
    return !v;
  });
  if (missing.length > 0) {
    log.warn(
      "[liquidity-pair-details] initial-residual skipped — missing args: %s",
      missing.join(", "),
    );
    return false;
  }
  return true;
}

/** Resolve post-first-mint balances for both tokens, or null on failure. */
async function _fetchInitialBalances({
  token0,
  token1,
  wallet,
  blockTag,
  provider,
  ethersLib,
  scopeKey,
}) {
  try {
    const [t0, t1] = await Promise.all([
      readBalanceAt({
        tokenAddress: token0,
        wallet,
        blockTag,
        provider,
        ethersLib,
      }),
      readBalanceAt({
        tokenAddress: token1,
        wallet,
        blockTag,
        provider,
        ethersLib,
      }),
    ]);
    return { token0Amount: t0, token1Amount: t1 };
  } catch (err) {
    log.warn(
      "[liquidity-pair-details] historical balanceOf failed for scope %s at block %d: %s",
      scopeKey,
      blockTag,
      err.message ?? err,
    );
    return null;
  }
}

/** Resolve first-mint-block USD prices; degrades to zeros on failure. */
async function _fetchInitialPrices({
  poolAddress,
  firstMintTimestamp,
  firstMintBlock,
  token0,
  token1,
  scopeKey,
  refresh,
}) {
  try {
    const { price0, price1 } = await fetchHistoricalPriceGecko(
      poolAddress,
      firstMintTimestamp,
      {
        token0Address: token0,
        token1Address: token1,
        blockNumber: Number(firstMintBlock),
        /*- A historical price never changes, so it is cached with no
         *  expiry — which also means a price that came back wrong stays
         *  wrong until something reads past it. This is what reads past
         *  it, and only when the operator has asked for a re-value. */
        refresh: refresh === true,
      },
    );
    return {
      token0Price: Number(price0) || 0,
      token1Price: Number(price1) || 0,
    };
  } catch (err) {
    log.warn(
      "[liquidity-pair-details] historical price fetch failed for scope %s: %s",
      scopeKey,
      err.message ?? err,
    );
    return { token0Price: 0, token1Price: 0 };
  }
}

/**
 * Return the cached `initialResidualData` for a scope; if missing, fetch the
 * wallet's token0/token1 balances at `firstMintBlock` (end-of-block — i.e.
 * what the wallet held immediately after the first IncreaseLiquidity TX
 * consumed its inputs), fetch their USD prices for that moment
 * (`fetchHistoricalPriceGecko`, src/bot/price-fetcher.js: the price
 * cache, then the price services in the operator's order), persist, and
 * return.
 *
 * Idempotent: a populated cache entry is returned untouched.
 *
 * @param {Object} args
 * @param {string} args.chain               - Internal chain name (e.g. 'pulsechain').
 * @param {string} args.factory             - NFT position-manager address.
 * @param {string} args.wallet              - Owner wallet address.
 * @param {string} args.token0
 * @param {string} args.token1
 * @param {number|string} args.fee
 * @param {number} args.firstMintBlock      - Block number of the first IncreaseLiquidity.
 * @param {number} args.firstMintTimestamp  - Unix seconds of the first IncreaseLiquidity.
 * @param {string} args.poolAddress         - Pool address active at first mint (for OHLCV).
 * @param {Object} args.provider            - ethers JsonRpcProvider.
 * @param {Object} args.ethersLib           - ethers module reference.
 * @param {boolean} [args.refresh]          - Read again and overwrite,
 *   rather than returning what is stored. See the paragraph below.
 * @returns {Promise<InitialResidualData|null>}
 */
async function ensureInitialResidualData(args) {
  log.info(
    "[liquidity-pair-details] ensureInitialResidualData called (chain=%s wallet=%s token0=%s token1=%s fee=%s firstMintBlock=%s)",
    args.chain,
    args.wallet,
    args.token0,
    args.token1,
    args.fee,
    args.firstMintBlock,
  );
  if (!_hasRequiredArgs(args)) return null;
  const {
    chain,
    factory,
    wallet,
    token0,
    token1,
    fee,
    firstMintBlock,
    firstMintTimestamp,
    poolAddress,
    provider,
    ethersLib,
    refresh,
  } = args;

  const scopeKey = liquidityPairScopeKey({
    blockchain: chain,
    factory,
    wallet,
    token0,
    token1,
    fee,
  });

  /*-
   *  Stored once and reused ever after, because the leftover and the day
   *  it was left on never change. The price it was valued at can still be
   *  wrong — or missing, which is stored as zero — and the subtraction
   *  that keeps this leftover out of lifetime profit is built on it, so
   *  there has to be a way back.
   *
   *  `refresh` is that way: it reads again and overwrites below. It is
   *  deliberately not a delete. A figure cleared to force a rebuild is
   *  absent while the rebuild runs, and Re-scan Prices
   *  (`rescan-prices.js`) explains what that costs — a figure read
   *  as settled mid-gap. Overwriting leaves the old value standing until
   *  its replacement exists, so a failed re-read costs nothing.
   */
  const cached = refresh === true ? null : loadInitialResidualData(scopeKey);
  if (cached) {
    log.info(
      "[liquidity-pair-details] %s initial residual already cached — reusing",
      scopeKey,
    );
    return cached;
  }
  if (refresh === true)
    log.info(
      "[liquidity-pair-details] %s re-reading the initial residual at fresh" +
        " prices, as asked",
      scopeKey,
    );
  const blockTag = Number(firstMintBlock);
  log.info(
    "[liquidity-pair-details] %s no cached initial residual — fetching at first-mint block %d (post-mint state)",
    scopeKey,
    blockTag,
  );

  const balances = await _fetchInitialBalances({
    token0,
    token1,
    wallet,
    blockTag,
    provider,
    ethersLib,
    scopeKey,
  });
  if (!balances) return null;
  const prices = await _fetchInitialPrices({
    poolAddress,
    firstMintTimestamp,
    firstMintBlock,
    token0,
    token1,
    scopeKey,
    refresh,
  });

  const data = {
    date: new Date(Number(firstMintTimestamp) * 1000).toISOString(),
    token0Amount: balances.token0Amount,
    token1Amount: balances.token1Amount,
    token0Price: prices.token0Price,
    token1Price: prices.token1Price,
  };

  _ensureLoaded();
  if (!_cache[scopeKey]) _cache[scopeKey] = {};
  _cache[scopeKey].initialResidualData = data;
  _persist();

  log.info(
    "[liquidity-pair-details] %s initial residual recorded (t0=%s @$%s, t1=%s @$%s)",
    scopeKey,
    data.token0Amount,
    data.token0Price,
    data.token1Amount,
    data.token1Price,
  );

  return data;
}

/** Reset in-memory state (for testing). */
function _resetForTest() {
  _cache = null;
}

module.exports = {
  loadInitialResidualData,
  ensureInitialResidualData,
  readBalanceAt,
  readBalanceUnitsAt,
  _resetForTest,
  _CACHE_PATH,
};
