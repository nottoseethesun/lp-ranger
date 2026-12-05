/**
 * @file src/bot/epoch-cache.js
 * @module epochCache
 * @description
 * Disk-backed JSON cache for reconstructed P&L epochs.  Keyed by pool
 * identity, `blockchain.contract.wallet.token0.token1.fee` (`_cacheKey`),
 * so a position's history survives the new NFT every rebalance mints.
 * Each entry also holds the pool's Lifetime results, the additions of
 * liquidity another wallet paid for and the pool's address, written by
 * the bot's lifetime scan (src/bot/bot-hodl-scan.js).
 *
 * The blockchain segment is the active chain, which this module reads
 * itself rather than taking from callers: a process runs one chain, so
 * every reader, writer and clearer of an entry names the same one, and
 * none can name another.
 *
 * Cache file: `app-data/scan-cache/pnl-epochs-cache.json` (gitignored;
 * src/lib/scan-cache-dir.js).
 */

"use strict";

const { tellFileProblem } = require("../lib/file-problem");
const config = require("../lib/config");
const fs = require("fs");
const { scanCachePath } = require("../lib/scan-cache-dir");
const { replaceJsonFile } = require("../lib/shared-json-file");

let _CACHE_PATH = scanCachePath("pnl-epochs-cache.json");

/**
 * Read the full cache from disk: empty when it is not written yet, or
 * null when it cannot be read, which is told as every caught file failure
 * is (src/lib/file-problem.js) and stops LP Ranger. A reader takes null as
 * empty; a writer writes nothing then, as the rebalance log does, so a
 * save while LP Ranger stops cannot write its own pool alone over every
 * other pool's history.
 * @returns {object|null}
 */
function _readCache() {
  try {
    return JSON.parse(fs.readFileSync(_CACHE_PATH, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return {};
    tellFileProblem({ doing: "read", file: _CACHE_PATH, err });
    return null;
  }
}

/**
 * Write the full cache to disk, replaced whole through a copy
 * (src/lib/shared-json-file.js): a full disk or a process killed mid-write
 * leaves the last copy whole, where a write in place left part of it,
 * which the next save, reading nothing, wrote back as its own pool alone.
 * A failure is told, never thrown.
 */
function _writeCache(data) {
  try {
    replaceJsonFile(_CACHE_PATH, data);
  } catch (err) {
    tellFileProblem({ doing: "write to", file: _CACHE_PATH, err });
  }
}

/**
 * Build the cache key for a pool on the active chain.
 * @param {object} opts
 * @param {string} opts.contract  NFT factory/position manager address.
 * @param {string} opts.wallet   Wallet address.
 * @param {string} opts.token0   Pool token0 address.
 * @param {string} opts.token1   Pool token1 address.
 * @param {number|string} opts.fee  Pool fee tier.
 * @returns {string} Dot-separated key.
 */
function _cacheKey({ contract, wallet, token0, token1, fee }) {
  return [
    config.CHAIN_NAME,
    contract.toLowerCase(),
    (wallet || "").toLowerCase(),
    token0.toLowerCase(),
    token1.toLowerCase(),
    String(fee),
  ].join(".");
}

/**
 * Look up cached P&L tracker state for a position.
 * @param {object} keyOpts  Options for _cacheKey.
 * @returns {object|null}  Tracker state ({ closedEpochs, liveEpoch }), or null.
 */
function getCachedEpochs(keyOpts) {
  const cache = _readCache() ?? {};
  const key = _cacheKey(keyOpts);
  const entry = cache[key];
  if (!entry) return null;
  // Two shapes: the full tracker state, or a bare list of closed epochs
  if (entry.closedEpochs && entry.closedEpochs.closedEpochs)
    return entry.closedEpochs; // full tracker state wrapped
  if (Array.isArray(entry.closedEpochs))
    return {
      closedEpochs: entry.closedEpochs,
      liveEpoch: entry.liveEpoch || null,
    };
  return null;
}

/**
 * Save P&L tracker state to the cache for a position.
 *
 * Pass a full tracker state — `tracker.serialize()`. Every caller does.
 *
 * A bare array is also accepted, and asserts something: that there is no
 * live epoch. It stores `null` for one. That is destructive to say by
 * accident, because the live epoch holds gas, gas only accumulates, and
 * nothing can re-derive it — so a `null` written in passing erases a
 * period's cost permanently. Pass an array only to mean it.
 *
 * @param {object}         keyOpts  Options for _cacheKey.
 * @param {object|object[]} data    Tracker state, or a closedEpochs
 *   array to store with no live epoch.
 */
function setCachedEpochs(keyOpts, data) {
  const cache = _readCache();
  if (cache === null) return;
  const key = _cacheKey(keyOpts);
  const value = Array.isArray(data)
    ? { closedEpochs: data, liveEpoch: null }
    : data;
  /* Never lose historical epochs — if the existing cache has more
     closed epochs than the incoming data, prepend the missing ones.
     This prevents a fresh tracker (1 epoch after rebalance) from
     overwriting the full reconstructed history. */
  const existing = cache[key];
  const existingEpochs = existing?.closedEpochs || [];
  const incomingEpochs = value.closedEpochs || [];
  if (existingEpochs.length > incomingEpochs.length) {
    const missing = existingEpochs.slice(
      0,
      existingEpochs.length - incomingEpochs.length,
    );
    value.closedEpochs = [...missing, ...incomingEpochs];
  }
  /*-
   *  Merge — do NOT replace. The entry also holds `lifetimeHodlAmounts`,
   *  written by the lifetime scans. A naked
   *  `cache[key] = {...value, cachedAt}` silently wipes that sibling
   *  every time epochs are persisted, which drops the additions another
   *  wallet paid for from Total Lifetime Deposit. Preserve the existing
   *  entry and only overwrite the epoch-shaped keys.
   */
  cache[key] = {
    ...(existing || {}),
    ...value,
    cachedAt: new Date().toISOString(),
  };
  _writeCache(cache);
}

/**
 * Read a pool's cached Lifetime results.
 * @param {object} keyOpts  Options for _cacheKey.
 * @returns {{ deposits: object[], poolAddress?: string }|null}
 */
function getCachedLifetimeHodl(keyOpts) {
  const cache = _readCache() ?? {};
  const entry = cache[_cacheKey(keyOpts)];
  return entry?.lifetimeHodlAmounts || null;
}

/**
 * Save a pool's Lifetime results.
 * @param {object} keyOpts  Options for _cacheKey.
 * @param {{ deposits: object[], poolAddress?: string }} hodl
 */
function setCachedLifetimeHodl(keyOpts, hodl) {
  const cache = _readCache();
  if (cache === null) return;
  const key = _cacheKey(keyOpts);
  cache[key] = { ...(cache[key] || {}), lifetimeHodlAmounts: hodl };
  _writeCache(cache);
}

/**
 * Delete every field cached under a pool's key (closedEpochs,
 * liveEpoch, lifetimeHodlAmounts).
 * Used by the "Reload Current Position" endpoint to reset a position's
 * on-chain-derived state so the next scan starts from pool creation
 * with no stale data merged in.  No-op when the key is not present.
 * @param {object} keyOpts  Options for _cacheKey.
 */
function clearCacheEntry(keyOpts) {
  const cache = _readCache();
  if (cache === null) return;
  const key = _cacheKey(keyOpts);
  if (!cache[key]) return;
  delete cache[key];
  _writeCache(cache);
}

/** Override cache file path (test isolation only). */
function _setCachePath(p) {
  _CACHE_PATH = p;
}

module.exports = {
  getCachedEpochs,
  setCachedEpochs,
  getCachedLifetimeHodl,
  setCachedLifetimeHodl,
  clearCacheEntry,
  _setCachePath,
};
