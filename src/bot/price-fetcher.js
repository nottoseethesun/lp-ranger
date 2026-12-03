/**
 * @file price-fetcher.js
 * @module price-fetcher
 * @description
 * Fetches USD prices for tokens on the active chain for the LP Ranger:
 * a token's price now, the prices of a pool's two tokens at a past
 * moment, and the price of one unit of the dust threshold's reference
 * asset.
 *
 * The prices come from outside price services, asked in the operator's
 * order (./price-order.js). This file asks none of them itself: a price
 * now is asked through the list of current sources
 * (`currentPriceSources`, ./price-sources-current.js), and a past price
 * through the steps of the past sources (`historicalPairPrices`,
 * ./price-sources-historical.js). What this file adds is the keeping of
 * what was found: a current price in memory for `priceCacheTtlMs` in
 * bot-config-defaults.json (`moveCacheTtlMs` during a rebalance or
 * compound), and a past price on disk with no expiry (./price-cache.js).
 * Each service's base url is in price-services.json.
 *
 * Each service names chains its own way, so the active chain's entry in
 * chains.json gives its id at each (`priceServices`), and "" where a
 * service does not cover the chain; that service is then not asked.
 * Nothing here names a chain. The one lookup off the active chain, the
 * dust-unit reference asset, carries the same set of ids for its own
 * chain in dust-threshold.json.
 *
 * Inspired by {@link https://github.com/nottoseethesun/crypto-price-fetchers}.
 *
 * @example
 * const { fetchTokenPriceUsd } = require('./price-fetcher');
 * const price = await fetchTokenPriceUsd(tokenAddress);
 * log.info(`Token price: $${price}`);
 */

"use strict";

const { log } = require("../lib/log");
const { tellFileProblem } = require("../lib/file-problem");
const config = require("../lib/config");
const {
  getHistoricalPrice,
  setHistoricalPrice,
  flushPriceCache,
  toUtcDayKey,
} = require("./price-cache");
const { currentPriceSources } = require("./price-sources-current");
const { historicalPairPrices } = require("./price-sources-historical");
const { tryPriceSources } = require("./price-source-cascade");
const {
  pausePriceLookups,
  unpausePriceLookups,
  isPaused,
  inMove,
  withFreshPricesAllowed,
  getPriceCacheTtlMs,
  getDustUnitPriceCacheTtlMs,
  getMoveCacheTtlMs,
  _resetPauseStateForTests,
} = require("./price-fetcher-gate");
const {
  getInflight,
  trackInflight,
  logCacheHit,
  logPausedCached,
  logDustCacheHit,
  logDustPausedCached,
} = require("./price-fetcher-dedup");
const { cacheKey } = require("../lib/cache-store");

// ── constants ────────────────────────────────────────────────────────────────

/**
 * In-memory price cache.
 * Keys are the canonical `chain-token` (`cacheKey` in `src/lib/cache-store.js`).
 * Values are `{ price: number, ts: number }`.
 * @type {Map<string, { price: number, ts: number }>}
 */
const _cache = new Map();

// ── main entry point ─────────────────────────────────────────────────────────

/**
 * Fetch the current USD price for a token on the active chain.
 *
 * Resolution order:
 *  1. Return cached value if still within the TTL window.
 *  2. Ask each price service in the operator's order
 *     (`currentPriceSources`, ./price-sources-current.js): the services
 *     that give only a price now, then those that give a price now and
 *     at a past moment. The first price above zero is taken.
 *  3. Return 0 if all sources fail or return no data.
 *
 * A service the chain's entry gives no id for is skipped. All network
 * errors are caught and logged via `log.warn` so that callers never
 * receive a rejected promise.
 *
 * @param {string} tokenAddress - ERC-20 contract address.
 * @returns {Promise<number>} USD price (0 if unavailable).
 */
async function fetchTokenPriceUsd(tokenAddress) {
  const chain = config.CHAIN_NAME;
  const key = cacheKey(chain, tokenAddress);
  const cached = _cache.get(key);
  /*- Idle gate: when paused AND not inside a `withFreshPricesAllowed`
   *  scope, return the last known cached value (or 0 on cold start) and
   *  never invoke the cascade.  See docs/architecture.md "Idle-Driven
   *  Price-Lookup Pause". */
  if (!inMove() && isPaused()) {
    logPausedCached(tokenAddress, cached);
    return cached ? cached.price : 0;
  }
  /*-
   *  Freshness window: 120 s outside a move (steady-state polling) vs
   *  4 s inside a move (rebalance/compound pipeline), as shipped
   *  (`priceCacheTtlMs`, `moveCacheTtlMs`, as src/bot/price-fetcher-gate.js
   *  read them). The shorter in-move TTL collapses the rapid-fire burst
   *  that the same pipeline triggers when multiple stages each call
   *  fetchTokenPriceUsd for the same token within seconds, while still
   *  re-fetching often enough that a move-relevant on-chain price change
   *  shows up promptly. It replaced bypassing the cache inside a move,
   *  which sent four to six requests per token per move.
   */
  const ttl = inMove() ? getMoveCacheTtlMs() : getPriceCacheTtlMs();
  if (cached && Date.now() - cached.ts < ttl) {
    logCacheHit(tokenAddress, cached);
    return cached.price;
  }

  /*- In-flight dedup: if another caller already kicked off a fetch for
   *  the same key, await its promise instead of starting a parallel
   *  cascade.  Active in every scope — move scopes still get the
   *  freshest *post-move-start* price within the in-move TTL window
   *  above.  See src/bot/price-fetcher-dedup.js. */
  const pending = getInflight(key, tokenAddress);
  if (pending) return pending;

  const services = config.CHAIN.priceServices;
  /*-
   *  `ttl` is also the oldest a service's own price may be: one whose
   *  answer says its price is older than this lookup would keep it is
   *  not a price now.
   */
  const sources = currentPriceSources(tokenAddress, services, ttl);
  /*-
   *  A chain no price service covers has no source to ask, so there is
   *  no price and nothing failed: the cascade would still log "All
   *  sources failed" for every token on every poll.
   */
  if (sources.length === 0) return 0;
  const fetchPromise = tryPriceSources(sources, {
    token: tokenAddress,
    chain,
  }).then((price) => {
    if (price > 0) _cache.set(key, { price, ts: Date.now() });
    return price;
  });

  return trackInflight(key, fetchPromise);
}

// ── past prices of a pool's two tokens ───────────────────────────────────────

/**
 * Fetch historical USD prices for both tokens in a pool on the active
 * chain. When `token0Address` and `token1Address` are provided, results are
 * cached to disk (via price-cache) under the chain, keyed by token contract
 * address + the block (`@<block>`) when one is given, else the UTC date.
 *
 * The prices are asked of the price services in the operator's order,
 * the price at the minute first (`historicalPairPrices`,
 * ./price-sources-historical.js): of every service that gives a past
 * price, whatever this function's name says.
 *
 * @param {string} poolAddress  - V3 pool contract address.
 * @param {number} timestamp    - Unix seconds of the target date.
 * @param {object} [opts]       - Optional token addresses for disk caching.
 * @param {string} [opts.token0Address] - Token0 contract address.
 * @param {string} [opts.token1Address] - Token1 contract address.
 * @param {number} [opts.blockNumber]   - The block the prices are wanted at:
 *   what Moralis prices by, and the cache key.
 * @param {boolean} [opts.refresh]      - Fetch even when the price is cached,
 *   and overwrite the cached entry with what comes back.
 * @returns {Promise<{price0: number, price1: number}>} Historical USD prices.
 */
async function fetchHistoricalPriceGecko(poolAddress, timestamp, opts = {}) {
  const chain = config.CHAIN_NAME;
  // Block-scoped key: block numbers are immutable, so no date prefix needed.
  // Date-scoped key: used by epoch P&L callers that don't have a block number.
  const utcKey = opts.blockNumber
    ? `@${opts.blockNumber}`
    : toUtcDayKey(timestamp);
  const t0 = opts.token0Address;
  const t1 = opts.token1Address;
  /*- `refresh` is the Re-scan Prices path. A historical price never
   *  changes, so the disk cache has no expiry — which also means a bad
   *  entry stays until something reads past it. Reading past it is the
   *  only way a re-value reaches a new number; whatever comes back is
   *  written over the old entry below. */
  const useCache = opts.refresh !== true;
  const c0 = t0 && useCache ? getHistoricalPrice(chain, t0, utcKey) : null;
  const c1 = t1 && useCache ? getHistoricalPrice(chain, t1, utcKey) : null;
  if (c0 !== null && c1 !== null) return { price0: c0, price1: c1 };
  const { price0, price1 } = await historicalPairPrices({
    poolAddr: poolAddress,
    ts: timestamp,
    ids: config.CHAIN.priceServices,
    t0,
    t1,
    blockNumber: opts.blockNumber,
    known0: c0,
    known1: c1,
  });
  // Persist to disk cache
  if (t0 && price0 > 0) setHistoricalPrice(chain, t0, utcKey, price0);
  if (t1 && price1 > 0) setHistoricalPrice(chain, t1, utcKey, price1);
  if (t0 || t1) flushPriceCache();
  return { price0, price1 };
}

// ── Dust-unit price (inflation-resistant reference asset) ──────────────────

const { loadMergedDefaults } = require("../lib/load-merged-defaults");

let _dustUnitPriceCache = null; // { price, ts }

/**
 * Filename of the dust-threshold config, which carries both the
 * threshold value and the list of price-source tokens used to derive
 * the live USD-per-unit value.  Loaded via the layered defaults+user-
 * override loader (see `src/lib/load-merged-defaults.js`); operators
 * override at `app-config/user-configurable/dust-threshold.json`.
 */
const _DUST_THRESHOLD_FILENAME = "dust-threshold.json";

/**
 * Load and validate the price-source token list from disk.  Returns [] on
 * any error so callers get a clean "no sources" result rather than a crash.
 */
function _loadDustPriceSources() {
  try {
    const json = loadMergedDefaults(_DUST_THRESHOLD_FILENAME);
    if (!Array.isArray(json?.priceSourceTokens)) return [];
    return json.priceSourceTokens.filter(
      (t) =>
        t &&
        t.address &&
        t.priceServices !== null &&
        typeof t.priceServices === "object",
    );
  } catch (err) {
    /*- The error itself, not a copy of its message: the loader's error
     *  wraps the one it met (`cause`), which is what says whether the
     *  file is missing or is not valid JSON. */
    tellFileProblem({
      doing: "read",
      file: err.path ?? _DUST_THRESHOLD_FILENAME,
      err: err instanceof Error ? err : { message: String(err) },
      missingIsNormal: false,
    });
    return [];
  }
}

/**
 * Fetch the current USD price of one unit of the dust reference asset.
 *
 * Iterates through `priceSourceTokens` in `dust-threshold.json` (array order:
 * first is alpha, rest are fallbacks).  Each token's price is asked as any
 * token's is: of the price services in the operator's order
 * (`currentPriceSources`, ./price-sources-current.js), by the ids the
 * token's entry gives for its own chain (`priceServices`). The first
 * price above zero wins.  The abstraction is deliberately generic: the
 * reference asset's identity (currently gold, via PAXG/XAUT) lives in the
 * JSON, not in this code.
 *
 * Result cached for 1 hour.  Returns 0 if all sources fail.
 *
 * @returns {Promise<number>} USD per reference-asset unit.
 */
async function fetchDustUnitPriceUsd() {
  /*- Same idle-pause gate as `fetchTokenPriceUsd`.  When paused outside
   *  a move scope, return the last cached value (or 0 on cold start)
   *  without touching any source. */
  if (!inMove() && isPaused()) {
    logDustPausedCached(_dustUnitPriceCache);
    return _dustUnitPriceCache ? _dustUnitPriceCache.price : 0;
  }
  /*-
   *  Mirrors fetchTokenPriceUsd. Outside a move, the dust-unit price's
   *  long TTL, since reference-asset prices (e.g. gold) move slowly:
   *  `priceCacheTtlMs * dustUnitPriceCacheMultiplier`, an hour as
   *  shipped. Inside one, the shorter in-move TTL.
   */
  const ttl = inMove() ? getMoveCacheTtlMs() : getDustUnitPriceCacheTtlMs();
  if (_dustUnitPriceCache && Date.now() - _dustUnitPriceCache.ts < ttl) {
    logDustCacheHit(_dustUnitPriceCache);
    return _dustUnitPriceCache.price;
  }
  const tokens = _loadDustPriceSources();
  for (const tok of tokens) {
    const sources = currentPriceSources(tok.address, tok.priceServices, ttl);
    // No service covers this token's chain: none is asked, and none failed.
    if (sources.length === 0) continue;
    const price = await tryPriceSources(sources, {
      token: tok.address,
      symbol: tok.symbol,
    });
    if (price > 0) {
      const cachedMin = getDustUnitPriceCacheTtlMs() / 60000;
      log.info(
        "[dust-unit-price] %s = $%s / unit (cached %d min)",
        tok.symbol,
        price.toFixed(2),
        cachedMin,
      );
      _dustUnitPriceCache = { price, ts: Date.now() };
      return price;
    }
  }
  log.warn("[dust-unit-price] All sources failed — returning 0");
  return 0;
}

/** Reset the in-memory dust-unit-price cache (for tests). */
function _resetDustUnitPriceCache() {
  _dustUnitPriceCache = null;
}

/**
 * Drop in-memory price-cache entries for the given tokens so the next
 * fetch hits the cascade.  Used by move paths (auto/manual rebalance,
 * auto/manual compound) right before `withFreshPricesAllowed` so the
 * move executes against on-chain-fresh prices even if the cache is warm.
 * The tokens are the active chain's, as every cached price is.
 *
 * @param {Array<{token: string}>} tokens
 */
function invalidatePriceCacheFor(tokens) {
  if (!Array.isArray(tokens)) return;
  for (const t of tokens) {
    if (!t || !t.token) continue;
    _cache.delete(cacheKey(config.CHAIN_NAME, t.token));
  }
}

// ── exports ──────────────────────────────────────────────────────────────────

module.exports = {
  fetchTokenPriceUsd,
  fetchHistoricalPriceGecko,
  fetchDustUnitPriceUsd,
  tryPriceSources,
  // Idle-driven pause API (re-exported from price-fetcher-gate for
  // callers that already require('./price-fetcher')).
  pausePriceLookups,
  unpausePriceLookups,
  withFreshPricesAllowed,
  invalidatePriceCacheFor,
  _resetDustUnitPriceCache,
  _resetPauseStateForTests,
  _cache,
};
