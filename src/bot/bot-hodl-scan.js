/**
 * @file src/bot/bot-hodl-scan.js
 * @description Lifetime scan helpers: work out and save the pool's
 * Lifetime results, the additions of liquidity another wallet paid for
 * (src/bot/lifetime-hodl.js), price each at its own block, and re-value the
 * HODL baseline when Re-scan Prices asks for it. Extracted from
 * bot-recorder.js to stay within the 500-line limit.
 */

"use strict";

const { log } = require("../lib/log");
const ethers = require("ethers");
const config = require("../lib/config");
const sendTx = require("./send-transaction");
const { getPoolState } = require("./rebalancer-pools");
const _epochCache = require("./epoch-cache");
const { _totalLifetimeDeposit } = require("./bot-pnl-updater");
const { _publishBaseline } = require("./hodl-baseline");
const { fetchHistoricalPriceGecko: _fhp } = require("./price-fetcher");
const {
  getBlockTimestamp,
  flushBlockTimeCache,
} = require("./block-time-cache");
const { emojiId } = require("./logger");

/**
 * Work out the pool's Lifetime results and save them in the epoch cache.
 *
 * The tally takes the payer of each addition from the wallet's LP Position
 * Accounting Ledgers, through the reader the Lifetime scan hands in
 * (`opts.walletPaid`, src/bot/lp-position-accounting-ledger-reads.js), and
 * reads nothing from the chain for it. The results replace the saved
 * ones, each addition keeping the price they gave it.
 */
async function computeAndCacheHodl(
  computeFn,
  allNftEvents,
  rebalanceEvents,
  position,
  opts,
  walletAddress,
  epochKey,
) {
  const cachedHodl = epochKey
    ? _epochCache.getCachedLifetimeHodl(epochKey)
    : null;
  const ps = await getPoolState(ethers, {
    factoryAddress: config.FACTORY,
    token0: position.token0,
    token1: position.token1,
    fee: position.fee,
  }).catch(() => ({}));
  /*-
   *  The compound list as saved now, rebuilt earlier in this pass when a
   *  rebuild ran: it names the compounds LP Ranger made, which paid from
   *  the wallet, so the tally need not read their receipts
   *  (src/bot/lifetime-hodl.js).
   */
  const compoundHistory =
    typeof opts.savedCompoundHistory === "function"
      ? opts.savedCompoundHistory()
      : undefined;
  const hodl = await computeFn(allNftEvents, {
    rebalanceEvents,
    position,
    walletPaid: opts.walletPaid,
    cachedHodl,
    compoundHistory,
  });
  // Attach pool address BEFORE caching so the additions' pricing can read it
  // on subsequent bot restarts (it's needed to fetch historical prices from
  // GeckoTerminal; without it the historical lookup passes an empty pool and
  // silently falls back to current prices).
  if (ps.poolAddress) hodl.poolAddress = ps.poolAddress;
  if (epochKey) _epochCache.setCachedLifetimeHodl(epochKey, hodl);
  const tokenIdStr = String(position.tokenId || "");
  log.info(
    "[bot] %s/%s NFT #%s %s: Lifetime results: %d addition(s) another wallet paid for, pool=%s",
    position.token0Symbol || "Token0",
    position.token1Symbol || "Token1",
    tokenIdStr,
    emojiId(tokenIdStr),
    hodl.deposits.length,
    ps.poolAddress || "unknown",
  );
  return hodl;
}

/**
 * Ensure the cached Lifetime results have a pool address. An entry saved
 * without one is given it, resolved live via the factory and written back
 * to the cache so later restarts don't have to resolve it again.
 *
 * Without a pool address, `fetchHistoricalPriceGecko` silently fires with an
 * empty pool and returns 0, which then falls through to current-price
 * fallback — skewing the additions' dollar values.
 *
 * @param {object} botState  The bot's in-memory state.
 * @param {object} position  Position with token0/token1/fee.
 * @param {string|null} epochKey  Epoch cache key, or null if not cachable.
 * @param {object} ethers  ethers library.
 * @returns {Promise<string>} Resolved pool address ("" on failure).
 */
async function _ensureHodlPoolAddress(botState, position, epochKey, ethers) {
  const cached = botState.lifetimeHodlAmounts?.poolAddress;
  if (cached) return cached;
  try {
    const ps = await getPoolState(ethers, {
      factoryAddress: config.FACTORY,
      token0: position.token0,
      token1: position.token1,
      fee: position.fee,
    });
    if (!ps.poolAddress) return "";
    botState.lifetimeHodlAmounts.poolAddress = ps.poolAddress;
    if (epochKey)
      _epochCache.setCachedLifetimeHodl(epochKey, botState.lifetimeHodlAmounts);
    const tokenIdStr = String(position.tokenId || "");
    log.info(
      "[bot] %s/%s NFT #%s %s: Resolved lifetimeHodlAmounts.poolAddress → %s",
      position.token0Symbol || "Token0",
      position.token1Symbol || "Token1",
      tokenIdStr,
      emojiId(tokenIdStr),
      ps.poolAddress,
    );
    return ps.poolAddress;
  } catch (err) {
    const tokenIdStr = String(position.tokenId || "");
    log.warn(
      "[bot] %s/%s NFT #%s %s: Could not resolve the pool address to price its Lifetime results: %s",
      position.token0Symbol || "Token0",
      position.token1Symbol || "Token1",
      tokenIdStr,
      emojiId(tokenIdStr),
      err.message,
    );
    return "";
  }
}

/**
 * Value deposit entries, each at the historical price for its own block,
 * so their total is the money that went in, not what it would be worth
 * today. Each entry keeps the dollar figure it is given (`usd`), and one
 * already given a figure keeps it unless the caller re-values. The
 * Lifetime results' additions are priced this way (`priceAdditions`).
 *
 * @param {object} botState   Per-position bot state; its
 *   `lifetimeHodlAmounts` holds the pool's address.
 * @param {object} position   Live position (token0, token1, fee).
 * @param {object[]} deposits  Entries `{raw0, raw1, block}`.
 * @param {object} opts       `decimals0`, `decimals1`, and
 *   `refreshPrices` when the caller is re-valuing at fresh prices.
 * @param {string|null} epochKey  Epoch cache key, or null.
 * @returns {Promise<{total: number, usedFallback: boolean}>}
 */
async function priceDepositEntries(
  botState,
  position,
  deposits,
  opts,
  epochKey,
) {
  const provider = sendTx.getManagedReadProvider();
  const poolAddr = await _ensureHodlPoolAddress(
    botState,
    position,
    epochKey,
    ethers,
  );
  const pFn = async (block) => {
    // Resolve the real block timestamp so date-bucketed APIs (GeckoTerminal
    // OHLCV) return the historical candle, not today's.
    /*-
     *  Keyed by the active chain: block numbers mean different moments
     *  on mainnet and on the testnet, so one cache scope for both would
     *  hand a testnet block a mainnet timestamp.
     */
    const blockTs = await getBlockTimestamp(provider, config.CHAIN_NAME, block);
    /*-
     *  Without the block's time there is no historical candle to ask for.
     *  Today's would be cached under this block's key, which never
     *  expires, and would price the deposit at today's rate unflagged; no
     *  price instead lets the deposit fall back to the current one,
     *  marked as such. The deposit keeps that figure on later passes;
     *  Re-scan Prices is what prices it again.
     */
    if (blockTs <= 0) {
      log.warn(
        "[deposit] no timestamp for block %d — not pricing it historically",
        block,
      );
      return { price0: 0, price1: 0 };
    }
    return _fhp(poolAddr, blockTs, {
      token0Address: position.token0,
      token1Address: position.token1,
      blockNumber: block,
      /*- Set by the Re-scan Prices path: read past the cached price so
       *  the total is built from a freshly fetched one. */
      refresh: opts.refreshPrices === true,
    });
  };
  const result = await _totalLifetimeDeposit(
    deposits,
    opts.decimals0,
    opts.decimals1,
    pFn,
    {
      token0: position.token0,
      token1: position.token1,
      /*- Each deposit keeps the dollar figure it was last given, so a
       *  re-value has to say it wants them priced again. */
      refresh: opts.refreshPrices === true,
    },
  );
  flushBlockTimeCache();
  return result;
}

/**
 * Price the Lifetime results' additions, each at its own block's price
 * (`priceDepositEntries`), and save them priced: in the epoch cache, and
 * on the position's state, which Total Lifetime Deposit reads them from
 * at each poll (src/bot/lp-position-accounting-ledger-figures.js). An
 * addition already priced keeps its figure unless the caller re-values.
 *
 * @param {object} botState   Per-position bot state.
 * @param {Function} updateState  State-update channel.
 * @param {object} position   Live position (token0, token1, fee).
 * @param {object} opts       Scan options; `decimals0`, `decimals1`, and
 *   `refreshPrices` when the caller is re-valuing at fresh prices.
 * @param {string|null} epochKey  Epoch cache key, or null.
 * @returns {Promise<void>}
 */
async function priceAdditions(botState, updateState, position, opts, epochKey) {
  const hodl = botState.lifetimeHodlAmounts;
  if (!hodl?.deposits?.length) return;
  await priceDepositEntries(botState, position, hodl.deposits, opts, epochKey);
  if (epochKey) _epochCache.setCachedLifetimeHodl(epochKey, hodl);
  updateState({ lifetimeHodlAmounts: hodl });
}

/**
 * Re-value the saved HODL baseline at a freshly fetched historical price.
 *
 * The mint amounts and the mint date are what the chain recorded, so they
 * are kept. Only the price changes, and only when the lookup returns one:
 * a failed lookup leaves the saved figure as it was rather than replacing
 * it with zero.
 *
 * @param {object} botState   Per-position bot state.
 * @param {Function} updateState  State-update channel.
 * @param {object} position   Live position (token0, token1, fee).
 * @param {number|undefined} mintBlock  Block this NFT was minted in, for
 *   the block-scoped price lookup.
 * @param {string|null} epochKey  Epoch cache key, or null.
 * @returns {Promise<void>}
 */
async function revalueHodlBaseline(
  botState,
  updateState,
  position,
  mintBlock,
  epochKey,
) {
  const saved = botState?.hodlBaseline;
  if (saved === undefined || saved === null) return;
  /*- The mint's own moment is what the price is asked for, so without it
   *  there is nothing to re-value against. */
  if (typeof saved.mintTimestamp !== "number" || saved.mintTimestamp <= 0)
    return;
  /*- Both amounts come from the mint's own event, so a baseline without
   *  them is one no scan wrote. Re-pricing it would put NaN where a
   *  dollar figure belongs, in the Lifetime panel and in the value the
   *  IL Guard measures against. */
  const a0 = saved.hodlAmount0,
    a1 = saved.hodlAmount1;
  if (typeof a0 !== "number" || typeof a1 !== "number") return;
  const poolAddr = await _ensureHodlPoolAddress(
    botState,
    position,
    epochKey,
    ethers,
  );
  if (!poolAddr) return;
  const { price0, price1 } = await _fhp(poolAddr, saved.mintTimestamp, {
    token0Address: position.token0,
    token1Address: position.token1,
    blockNumber: mintBlock,
    refresh: true,
  });
  if (!(price0 > 0) && !(price1 > 0)) {
    log.warn(
      "[bot] %s/%s NFT #%s %s: no historical price at the mint, so the HODL baseline keeps its saved value",
      position.token0Symbol || "Token0",
      position.token1Symbol || "Token1",
      String(position.tokenId || ""),
      emojiId(String(position.tokenId || "")),
    );
    return;
  }
  _publishBaseline(
    {
      hodlAmount0: a0,
      hodlAmount1: a1,
      price0,
      price1,
      mintDate: saved.mintDate,
      mintTimestamp: saved.mintTimestamp,
      mintGasWei: saved.mintGasWei,
    },
    botState,
    updateState,
  );
}

module.exports = {
  computeAndCacheHodl,
  priceAdditions,
  priceDepositEntries,
  revalueHodlBaseline,
  _ensureHodlPoolAddress,
};
