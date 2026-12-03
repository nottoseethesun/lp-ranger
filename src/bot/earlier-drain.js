"use strict";

/**
 * @file src/bot/earlier-drain.js
 * @module earlier-drain
 * @description
 * What an NFT gave back when it was emptied, for a rebalance that found
 * it already empty.
 *
 * A rebalance empties its NFT, swaps, and mints a new one. When it stops
 * after the first step (the price moved after a swap, or a swap or the
 * mint failed), the coins stay in the wallet and the NFT stays empty.
 * The rebalance that later goes through, whether the bot's own retry, a
 * Rebalance Now or a Manage on the closed position, finds nothing to
 * drain. Its removal step reads the wallet instead (`_walletBalances`,
 * src/bot/rebalancer-execute.js), so what it hands back as collected is
 * the wallet's whole balance of the pool's two coins at that moment:
 * whatever else the wallet held is in it, and so is whatever the earlier
 * attempt's swaps did to the coins.
 *
 * What the NFT gave back is on the chain. As soon as such a rebalance
 * has minted, before its dollar values are worked out and before
 * anything is recorded, `applyEarlierDrain` reads the old NFT's `Collect`
 * and `DecreaseLiquidity` history (`scanCollectAndDrain`,
 * src/bot/position-history-scan-helpers.js), from that NFT's mint when the
 * position's rebalance events name it, else from the pool's floor, and
 * puts the NFT's final `Collect` in as the coins collected. A rebuilt
 * period takes its exit value from the same event (`finalCollectOf`), so
 * the figure recorded live and one rebuilt from the chain agree. The
 * closing period's exit value, the rebalance log's entry and the
 * wallet-leftover record all follow from those coins (src/bot/bot-cycle.js,
 * src/bot/bot-recorder.js).
 *
 * The search never stops the rebalance, which has already minted. It
 * runs under the rebalance lock, so another position's rebalance waits
 * for it. When the history cannot be read, the collected coins stay the
 * wallet's and the log says so; Re-scan Prices then works the period's
 * exit value out again from the chain.
 */

const ethers = require("ethers");
const { log } = require("../lib/log");
const { emojiId } = require("./logger");
const sendTx = require("./send-transaction");
const { getTokenSymbol } = require("../lib/token-symbol-cache");
const { coinsFromUnits, isCoinPair } = require("../lib/coin-value");
const { nftMintBlock } = require("./counted-deposits");
const { nftScanFromBlock } = require("./nft-mint-blocks");
const {
  scanCollectAndDrain,
  resolveScanFromBlock,
  finalCollectOf,
} = require("./position-history-scan-helpers");

/**
 * Whether a rebalance found its NFT already empty: whether its readings
 * hold the wallet as it began (`atStart`, set by `_walletReadings`,
 * src/bot/rebalancer-execute.js, for a removal step that drained nothing).
 *
 * @param {object} result  A rebalance result.
 * @returns {boolean}
 */
function foundNftEmpty(result) {
  return isCoinPair(result?.walletReadings?.atStart);
}

/**
 * The block the read of the old NFT's history starts at: the NFT's own
 * mint, since it emitted nothing before it existed, when the position's
 * rebalance events name it; else the pool's floor. Either goes through
 * the one floor rule every per-NFT scan shares (`nftScanFromBlock`,
 * src/bot/nft-mint-blocks.js).
 *
 * @param {string} tokenId  The NFT the rebalance found empty.
 * @param {object[]|undefined} events  The position's rebalance events,
 *   which name each NFT's mint block.
 * @param {object} provider  For the pool's floor, when it is needed.
 * @returns {Promise<number>}
 */
async function _scanFloorOf(tokenId, events, provider) {
  const mintBlock = nftMintBlock(tokenId, events);
  if (mintBlock !== null) return nftScanFromBlock({ mintBlock });
  const sharedFloor = await resolveScanFromBlock(provider, ethers, tokenId);
  return nftScanFromBlock({ sharedFloor });
}

/**
 * The old NFT's `Collect` and `DecreaseLiquidity` history, from its mint
 * to the chain's head.
 *
 * @param {string} tokenId  The NFT the rebalance found empty.
 * @param {object[]|undefined} events  The position's rebalance events.
 * @returns {Promise<{collectEvents: object[], dlEvents: object[]}|null>}
 *   Null when the history could not be read, or holds no `Collect`.
 */
async function _historyOf(tokenId, events) {
  const provider = sendTx.getManagedReadProvider();
  const from = await _scanFloorOf(tokenId, events, provider);
  return scanCollectAndDrain(tokenId, provider, from);
}

/**
 * Two coin amounts as a log line names them: whole coins with each
 * token's symbol, or the amounts in each token's smallest unit when the
 * result's decimals cannot turn them into coins.
 *
 * @param {object} result  The rebalance result: tokens and decimals.
 * @param {bigint} units0  Token0, in its smallest unit.
 * @param {bigint} units1  Token1, in its smallest unit.
 * @returns {string}
 */
function _coinsText(result, units0, units1) {
  const coins = coinsFromUnits(
    units0,
    units1,
    result.decimals0,
    result.decimals1,
  );
  const sym0 = getTokenSymbol(result.token0);
  const sym1 = getTokenSymbol(result.token1);
  return coins === null
    ? `${units0} units of ${sym0} and ${units1} units of ${sym1}`
    : `${coins.amount0} ${sym0} and ${coins.amount1} ${sym1}`;
}

/**
 * For a rebalance that found its NFT already empty, put in what that NFT
 * gave back at its drain as the coins collected. A rebalance that drained
 * its NFT itself is left as it is, and nothing is read for it.
 *
 * Never throws: the rebalance has minted, and the caller records it next.
 *
 * @param {object} result  The successful rebalance's result, changed in
 *   place: `amount0Collected` and `amount1Collected`.
 * @param {object} o
 * @param {object[]} [o.events]  The position's rebalance events.
 * @param {string} o.ctx  The position as its log lines name it.
 * @returns {Promise<void>}
 */
async function applyEarlierDrain(result, o) {
  if (!foundNftEmpty(result)) return;
  const tokenId = String(result.oldTokenId);
  let history = null;
  let why = "its history came back with no Collect, or not at all";
  try {
    history = await _historyOf(tokenId, o.events);
  } catch (err) {
    why = err.message;
  }
  if (history === null) {
    log.warn(
      "[rebalance] %s: NFT #%s %s was already empty when this rebalance began, and what it gave back could not be read from the chain (%s). The wallet's own balance of the two coins is counted as collected, so the closing period's exit value is off by whatever else the wallet held and by what earlier swaps did. Re-scan Prices works it out again.",
      o.ctx,
      tokenId,
      emojiId(tokenId),
      why,
    );
    return;
  }
  const collect = finalCollectOf(history);
  result.amount0Collected = collect.amount0;
  result.amount1Collected = collect.amount1;
  const gaveBack = _coinsText(result, collect.amount0, collect.amount1);
  log.info(
    "[rebalance] %s: NFT #%s %s was already empty when this rebalance began. Its final Collect, at block %d, gave back %s, which this rebalance counts as collected.",
    o.ctx,
    tokenId,
    emojiId(tokenId),
    collect.blockNumber,
    gaveBack,
  );
}

module.exports = { applyEarlierDrain, foundNftEmpty };
