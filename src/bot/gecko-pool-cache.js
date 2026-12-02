/**
 * @file src/bot/gecko-pool-cache.js
 * @module geckoPoolCache
 * @description
 * Disk-backed JSON cache mapping a pool, under the canonical `chain-pool`
 * key (`cacheKey` in `src/lib/cache-store.js`), to its token orientation.
 *
 * GeckoTerminal's `/networks/{network}/pools/{pool}/ohlcv/day?token=base|quote`
 * endpoint returns the OHLCV candle for the *base* or *quote* token of the pool.
 * GeckoTerminal's base/quote orientation is fixed at indexing time and is NOT
 * guaranteed to match a Uniswap v3 pool's `token0`/`token1` ordering. For some
 * pools (e.g. CRO/dickwifbutt on 9mm V3), `base = token1` and the prices come
 * back swapped — leading to wildly wrong USD valuations.
 *
 * This cache stores `'normal'` (base = token0) or `'flipped'` (base = token1)
 * per pool. The orientation is immutable, so entries never expire.
 *
 * It also answers the other GeckoTerminal pool question the app has to
 * ask: given a bare token, which pool should its price be read from?
 * That is needed for a historical price, because GeckoTerminal's OHLCV
 * endpoint is per-pool while its token endpoint serves only the current
 * price. Those entries are keyed `chain-token-address`, so the two kinds
 * cannot collide.
 *
 * Both kinds lead with the active chain's key in chains.json, as every
 * cache of chain data does, rather than with GeckoTerminal's own name for
 * the network, which is only how the service is asked.
 *
 * Cache file: `app-data/scan-cache/gecko-pool-cache.json` (gitignored;
 * src/lib/scan-cache-dir.js).
 * Lazy-loaded on first access; batched writes via dirty flag, each of
 * which reads the file as it is at that moment, lays this process's
 * entries over it and replaces the file whole (src/lib/shared-json-file.js),
 * so a write keeps every entry the file held when it read it, as
 * src/bot/price-cache.js does.
 */

"use strict";

const { log } = require("../lib/log");
const { tellFileProblem } = require("../lib/file-problem");
const config = require("../lib/config");
const { geckoRateLimit } = require("./gecko-rate-limit");
const { retryOn429 } = require("./price-source-backoff");
const { GECKO_TERMINAL_API } = require("../lib/price-service-urls");
const { cacheKey } = require("../lib/cache-store");
const { loadMergedDefaults } = require("../lib/load-merged-defaults");
const { SETTING_BOUNDS } = require("../lib/setting-bounds");
const { withinBound, boundText } = require("../lib/range-check");
const { scanCachePath } = require("../lib/scan-cache-dir");
const { readEnv } = require("../lib/env-settings");
const { readJsonObject, replaceJsonFile } = require("../lib/shared-json-file");

/*-
 *  `GECKO_POOL_CACHE_PATH` moves the file, read through `readEnv`, so a
 *  blank value names none. Under `node --test` the cache folder is the
 *  test process's own anyway (`scanCachePath`).
 */
const _CACHE_PATH =
  readEnv("GECKO_POOL_CACHE_PATH") ?? scanCachePath("gecko-pool-cache.json");

/** @type {Record<string, 'normal'|'flipped'> | null} */
let _cache = null;
let _dirty = false;

/** Lazy-load the cache from disk. */
function _ensureLoaded() {
  if (_cache !== null) return;
  _cache = readJsonObject(_CACHE_PATH);
}

/** A pool's orientation key: the active chain, then the pool. */
function _key(poolAddress) {
  return cacheKey(config.CHAIN_NAME, poolAddress);
}

/**
 * Perform a single GeckoTerminal pool-info HTTP request.
 * Respects the shared GeckoTerminal rate limit before firing.
 * Returns `{ ok: boolean, status: number, baseAddr: string|null }`.
 */
async function _fetchPoolInfoOnce(network, poolAddress) {
  await geckoRateLimit();
  const url = `${GECKO_TERMINAL_API}/networks/${network}/pools/${poolAddress}`;
  const r = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!r.ok) return { ok: false, status: r.status, baseAddr: null };
  const json = await r.json();
  const baseId = json?.data?.relationships?.base_token?.data?.id || "";
  const baseAddr = baseId.split("_").pop().toLowerCase() || null;
  return { ok: true, status: r.status, baseAddr };
}

/**
 * Run a one-shot GeckoTerminal request, retrying a 429.
 *
 * Shared by both lookups in this file because both are once-per-subject
 * and both hit the endpoints the free tier is strictest on. A restart
 * inside the 60-second rate-limit window can draw a 429 even when the
 * in-process limiter says there is budget, and a 429 that is not retried
 * costs the price the read was for: the answer is cached on success
 * only, so the subject stays unresolved until a later read asks again.
 *
 * The schedule and the cross-call escalation are NOT kept here. Both
 * belong to `price-source-backoff.js`, because a refusal of this
 * endpoint and a refusal of the OHLCV endpoint in `gecko-candles.js`
 * are the same service refusing the same process — a schedule private
 * to either one cannot slow the other, and the thing that needs slowing
 * is every call.
 *
 * @param {string} label            What is being looked up, for the log.
 * @param {() => Promise<{ok: boolean, status: number}>} fetchOnce
 * @returns {Promise<object>} The final response, ok or not.
 */
async function _with429Retry(label, fetchOnce) {
  const res = await retryOn429({ source: "gecko", label, fetchOnce });
  if (!res.ok)
    log.warn("[gecko-pool-cache] %s status=%d (final)", label, res.status);
  return res;
}

/**
 * Fetch and parse the base token address from GeckoTerminal pool info.
 *
 * @param {string} network      GeckoTerminal network identifier.
 * @param {string} poolAddress  Pool contract address.
 * @returns {Promise<string|null>} Base token address, or null on failure.
 */
async function _fetchBaseAddr(network, poolAddress) {
  try {
    const res = await _with429Retry(poolAddress, () =>
      _fetchPoolInfoOnce(network, poolAddress),
    );
    if (!res.ok) return null;
    return res.baseAddr;
  } catch (err) {
    log.warn(
      "[gecko-pool-cache] %s fetch failed: %s",
      poolAddress,
      err.message ?? err,
    );
    return null;
  }
}

/** Compare GeckoTerminal base address to our token0/token1 → orientation. */
function _resolveOrientation(baseAddr, token0, token1, poolAddress) {
  if (!baseAddr) return null;
  const t0 = token0.toLowerCase();
  const t1 = token1.toLowerCase();
  if (baseAddr === t0) return "normal";
  if (baseAddr === t1) return "flipped";
  log.warn(
    "[gecko-pool-cache] %s base=%s does not match token0=%s or token1=%s",
    poolAddress,
    baseAddr,
    t0,
    t1,
  );
  return null;
}

/**
 * Resolve the token orientation for a GeckoTerminal pool.
 * Returns `'normal'` if GeckoTerminal's base token == our token0,
 * or `'flipped'` if GeckoTerminal's base token == our token1.
 *
 * Hits the disk cache first, then falls back to a GeckoTerminal pool-info
 * request (a 429 retried) and keeps the result in memory, marked for the
 * next `flushGeckoPoolCache`, which the caller runs. A failed request, or
 * a base token that is neither of the pair, answers null and keeps nothing.
 *
 * @param {string} network       GeckoTerminal network identifier.
 * @param {string} poolAddress   V3 pool contract address.
 * @param {string} token0        Our pool's token0 address.
 * @param {string} token1        Our pool's token1 address.
 * @returns {Promise<'normal'|'flipped'|null>} Orientation, or null on failure.
 */
async function getGeckoPoolOrientation(network, poolAddress, token0, token1) {
  if (!network || !poolAddress || !token0 || !token1) return null;
  _ensureLoaded();
  const k = _key(poolAddress);
  if (_cache[k]) return _cache[k];
  const baseAddr = await _fetchBaseAddr(network, poolAddress);
  const orientation = _resolveOrientation(
    baseAddr,
    token0,
    token1,
    poolAddress,
  );
  if (!orientation) return null;
  _cache[k] = orientation;
  _dirty = true;
  log.info(
    "[gecko-pool-cache] %s → %s (base=%s)",
    poolAddress,
    orientation,
    baseAddr,
  );
  return orientation;
}

/*-
 *  How many of the service's own top-ranked pools to consider:
 *  price-services.json → geckoTerminal.topPoolsConsidered, whose comment
 *  gives the reason for the figure. Checked once, here, at load.
 */
const _TOP_POOLS_CONSIDERED = (() => {
  const n = loadMergedDefaults("price-services.json").geckoTerminal
    .topPoolsConsidered;
  const bound = SETTING_BOUNDS.geckoTerminal.topPoolsConsidered;
  if (withinBound(n, bound)) return n;
  throw new Error(
    "[config] price-services.json → geckoTerminal.topPoolsConsidered " +
      `must be ${boundText(bound)}; it is ${JSON.stringify(n)}.`,
  );
})();

/** A token's best-pool key: the active chain, the kind, then the token. */
function _tokenKey(tokenAddress) {
  return cacheKey(config.CHAIN_NAME, "token", tokenAddress);
}

/** Address out of a GeckoTerminal token id such as `pulsechain_0xabc…`. */
function _addrOf(tokenId) {
  return String(tokenId || "")
    .split("_")
    .pop()
    .toLowerCase();
}

/**
 * Which side of the pool the token sits on, as GeckoTerminal indexed it.
 * The OHLCV endpoint is asked for `base` or `quote`, so this is the same
 * question `getGeckoPoolOrientation` answers for a known pair — but the
 * token-pools response already carries it, so resolving it here saves a
 * second request per pool.
 */
function _sideOf(pool, tokenAddress) {
  const want = tokenAddress.toLowerCase();
  if (_addrOf(pool?.relationships?.base_token?.data?.id) === want)
    return "base";
  if (_addrOf(pool?.relationships?.quote_token?.data?.id) === want)
    return "quote";
  return null;
}

/** One GeckoTerminal token-pools request. Returns `{ok, status, pools}`. */
async function _fetchTokenPoolsOnce(network, tokenAddress) {
  await geckoRateLimit();
  const url =
    `${GECKO_TERMINAL_API}/networks/${network}` +
    `/tokens/${tokenAddress.toLowerCase()}/pools`;
  const r = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!r.ok) return { ok: false, status: r.status, pools: [] };
  const json = await r.json();
  const pools = (json?.data || []).map((p) => ({
    address: p?.attributes?.address || "",
    name: p?.attributes?.name || "",
    liquidity: Number(p?.attributes?.reserve_in_usd ?? 0),
    volume: Number(p?.attributes?.volume_usd?.h24 ?? 0),
    side: _sideOf(p, tokenAddress),
  }));
  return { ok: true, status: r.status, pools };
}

/**
 * Choose the pool to read a token's price from.
 *
 * Deepest first, skipping any pool that is not trading. Depth decides
 * whose candles actually track the token rather than a thin quote, and a
 * pool with no volume has no candle to read at all — so it is passed
 * over here rather than chosen and found empty later, when the caller
 * can no longer tell "no trade that day" from "wrong pool".
 *
 * A pool the token is on neither side of is dropped too: the OHLCV
 * endpoint can only be asked for `base` or `quote`, so there would be no
 * way to read this token's price out of it.
 *
 * @param {Array<{address: string, liquidity: number, volume: number,
 *   side: string|null}>} pools
 * @returns {object|null} The chosen pool, or null when none is trading.
 */
function _pickBestPool(pools) {
  const candidates = pools
    .slice(0, _TOP_POOLS_CONSIDERED)
    .filter((p) => p.address && p.volume > 0 && p.side !== null);
  if (candidates.length === 0) return null;
  return candidates.reduce((best, p) =>
    p.liquidity > best.liquidity ? p : best,
  );
}

/**
 * Resolve which GeckoTerminal pool a token's price should be read from.
 *
 * Hits the disk cache first, then asks GeckoTerminal for the token's
 * pools and applies `_pickBestPool`.
 *
 * Unlike an orientation, a pool choice is not immutable — liquidity
 * moves. It is cached without expiry anyway, because a stale choice
 * cannot produce a wrong number: the pool it names either still has
 * candles, in which case it is still a real market for the token, or it
 * does not, in which case the OHLCV read answers zero. The one caller,
 * the past-price lookup for one token (src/bot/price-sources-historical.js),
 * then asks the price services that follow, and answers that none could
 * price the token when none does. The failure mode is a missing price,
 * never a misleading one.
 *
 * @param {string} network       GeckoTerminal network identifier.
 * @param {string} tokenAddress  Token contract address.
 * @returns {Promise<{pool: string, side: 'base'|'quote'}|null>} The pool to
 *   read from and which side of it the token is, or null when none found.
 */
async function getBestPoolForToken(network, tokenAddress) {
  if (!network || !tokenAddress) return null;
  _ensureLoaded();
  const k = _tokenKey(tokenAddress);
  if (_cache[k] !== undefined && _cache[k] !== null) return _cache[k];
  let res;
  try {
    res = await _with429Retry(`token-pools ${tokenAddress}`, () =>
      _fetchTokenPoolsOnce(network, tokenAddress),
    );
  } catch (err) {
    log.warn(
      "[gecko-pool-cache] token-pools %s fetch failed: %s",
      tokenAddress,
      err.message ?? err,
    );
    return null;
  }
  if (!res.ok) return null;
  const best = _pickBestPool(res.pools);
  if (!best) {
    log.warn(
      "[gecko-pool-cache] token-pools %s — no trading pool among the top %d",
      tokenAddress,
      _TOP_POOLS_CONSIDERED,
    );
    return null;
  }
  _cache[k] = { pool: best.address, side: best.side };
  _dirty = true;
  log.info(
    "[gecko-pool-cache] %s price pool → %s (%s, %s side, liquidity $%s, 24h volume $%s)",
    tokenAddress,
    best.address,
    best.name,
    best.side,
    best.liquidity.toFixed(0),
    best.volume.toFixed(0),
  );
  return _cache[k];
}

/**
 * Write the cache to disk if any new entries were added since last flush:
 * the file as it is now, with this process's entries over it. Memory then
 * holds what the file does. A write that fails stays dirty, for the next.
 */
function flushGeckoPoolCache() {
  if (!_dirty || _cache === null) return;
  try {
    const merged = Object.assign(readJsonObject(_CACHE_PATH), _cache);
    replaceJsonFile(_CACHE_PATH, merged);
    _cache = merged;
    _dirty = false;
  } catch (err) {
    tellFileProblem({ doing: "write to", file: _CACHE_PATH, err });
  }
}

/** Reset in-memory state (for testing). */
function _resetForTest() {
  _cache = null;
  _dirty = false;
}

module.exports = {
  getGeckoPoolOrientation,
  getBestPoolForToken,
  flushGeckoPoolCache,
  _pickBestPool, // exported for tests
  _resetForTest,
  _CACHE_PATH,
};
