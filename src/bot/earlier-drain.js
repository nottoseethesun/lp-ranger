"use strict";

/**
 * @file src/bot/earlier-drain.js
 * @module earlier-drain
 * @description
 * What an NFT gave back when it was emptied, for a rebalance that found
 * the NFT already empty.
 *
 * A rebalance empties its NFT, swaps, and mints a new one. When it stops
 * after the first step (the price moved after a swap, or a swap or the
 * mint failed), the coins stay in the wallet and the NFT stays empty.
 * The rebalance that later goes through, whether the bot's own retry, a
 * Rebalance Now or a Manage on the closed position, finds nothing to
 * drain. Its removal step reads the wallet instead (`_walletBalances`,
 * src/bot/rebalancer-execute.js), so what it hands back as collected is
 * the wallet's whole balance of the pool's two coins: whatever else the
 * wallet held is in it, and so is whatever the earlier attempt's swaps
 * did to the coins.
 *
 * What the NFT gave back is on the chain. As soon as such a rebalance has
 * minted, before its dollar values are worked out and before it is
 * recorded, `applyEarlierDrain` searches back once:
 *
 * 1. It reads the old NFT's newest `Collect` events
 *    (`scanNewestCollect`, src/bot/position-history-scan-helpers.js):
 *    from the chain's head down, stopping at the first window of blocks
 *    that holds one. The floor beneath the read is that NFT's mint when
 *    the position's rebalance events name it, else the pool's floor.
 * 2. It puts the NFT's final `Collect` in as the coins collected. A
 *    rebuilt period takes its exit value from the same event
 *    (`finalCollectOf`), so the figure recorded live and one rebuilt from
 *    the chain agree. The closing period's exit value, the rebalance
 *    log's entry and the wallet-leftover record all follow from those
 *    coins (src/bot/bot-cycle.js, src/bot/bot-recorder.js).
 *
 * The Activity Log entry of such a rebalance needs nothing from here. Its
 * figures come from the position's LP Position Accounting Ledger, which
 * holds the earlier attempt's swaps with this rebalance's own
 * (src/bot/rebalance-ledger-coins.js).
 *
 * The search never stops the rebalance, which has already minted. It
 * runs under the rebalance lock, so another position's rebalance waits
 * for it, and a position re-opened with Manage is not saved as managed
 * until it ends. That is why it reads from the head down. The drain is
 * usually minutes or hours back, and the read ends at it. Read oldest
 * first, it would walk the NFT's whole life, or the pool's when no mint
 * is named, as for a re-opened position, whose rebalance runs before its
 * first scan has named any.
 *
 * When it cannot be read, the collected coins stay the wallet's, and the
 * log says so: Re-scan Prices works the period's exit value out again.
 */

const ethers = require("ethers");
const { log } = require("../lib/log");
const { emojiId, abbrAddr } = require("./logger");
const sendTx = require("./send-transaction");
const { getTokenSymbol } = require("../lib/token-symbol-cache");
const { coinsFromUnits, isCoinPair } = require("../lib/coin-value");
const { nftMintBlock } = require("./counted-deposits");
const { nftScanFromBlock } = require("./nft-mint-blocks");
const {
  scanNewestCollect,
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
 * The block the read of the old NFT's events goes no lower than: the
 * NFT's own mint, since it emitted nothing before it existed, when the
 * position's rebalance events name it; else the pool's floor. Either
 * goes through the one floor rule every per-NFT scan shares
 * (`nftScanFromBlock`, src/bot/nft-mint-blocks.js). The read starts at
 * the chain's head and stops at the events it wants, so it reaches this
 * block only for an NFT that has none.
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
 * The old NFT's newest `Collect` events, read from the chain's head
 * down.
 *
 * @param {string} tokenId  The NFT the rebalance found empty.
 * @param {object[]|undefined} events  The position's rebalance events.
 * @param {object} provider  The read provider.
 * @returns {Promise<{collectEvents: object[]}|null>}  Null when the NFT
 *   has no `Collect`.
 * @throws {Error} When the floor's lookup or the read fails.
 */
async function _historyOf(tokenId, events, provider) {
  const from = await _scanFloorOf(tokenId, events, provider);
  return scanNewestCollect(tokenId, provider, from);
}

/**
 * Two coin amounts as a log line names them, each with its token's
 * symbol, or with the token's short address while no symbol is cached
 * for it.
 *
 * @param {object} result  The rebalance result: the two tokens.
 * @param {{amount0: *, amount1: *}} coins  The amounts.
 * @returns {string}
 */
function _coinsText(result, coins) {
  const sym0 = getTokenSymbol(result.token0) ?? abbrAddr(result.token0);
  const sym1 = getTokenSymbol(result.token1) ?? abbrAddr(result.token1);
  return `${coins.amount0} ${sym0} and ${coins.amount1} ${sym1}`;
}

/**
 * Two amounts in each token's smallest unit as whole coins, turned into
 * coins the way the rebalance's own readings are.
 *
 * The result's decimals always can: they are the ones that made
 * `atStart` (`_walletReadings`, src/bot/rebalancer-execute.js), without
 * which no search runs (`foundNftEmpty`). The amounts are ones ethers
 * decoded from the chain, each a whole number of at least zero.
 *
 * @param {object} result  The rebalance result: each token's decimals.
 * @param {bigint} units0  Token0, in its smallest unit.
 * @param {bigint} units1  Token1, in its smallest unit.
 * @returns {{amount0: number, amount1: number}}
 */
function _coins(result, units0, units1) {
  return coinsFromUnits(units0, units1, result.decimals0, result.decimals1);
}

/**
 * Put the NFT's final `Collect` in as the coins the rebalance collected.
 *
 * @param {object} result  The rebalance result, changed in place.
 * @param {{collectEvents: object[]}} history  The old NFT's history.
 * @param {string} nft  The position and the NFT, as the log names them.
 */
function _countCollected(result, history, nft) {
  const collect = finalCollectOf(history);
  result.amount0Collected = collect.amount0;
  result.amount1Collected = collect.amount1;
  const coins = _coins(result, collect.amount0, collect.amount1);
  const gaveBack = _coinsText(result, coins);
  log.info(
    "[rebalance] %s was already empty when this rebalance began. Its final Collect, at block %d, gave back %s, which this rebalance counts as collected.",
    nft,
    collect.blockNumber,
    gaveBack,
  );
}

/**
 * The search back for one rebalance that found its NFT empty.
 *
 * @param {object} result  The rebalance result, changed in place.
 * @param {object} o  As `applyEarlierDrain` takes it.
 * @param {string} nft  The position and the NFT, as the log names them.
 * @returns {Promise<void>}
 */
async function _searchBack(result, o, nft) {
  const provider = sendTx.getManagedReadProvider();
  const tokenId = String(result.oldTokenId);
  let history = null;
  let why = "it has no Collect on the chain";
  try {
    history = await _historyOf(tokenId, o.events, provider);
  } catch (err) {
    why = err.message;
  }
  if (history === null) {
    log.warn(
      "[rebalance] %s was already empty when this rebalance began, and what it gave back could not be read from the chain (%s). The wallet's own balance of the two coins is counted as collected, so the closing period's exit value is off by whatever else the wallet held and by what earlier swaps did. Re-scan Prices works it out again.",
      nft,
      why,
    );
    return;
  }
  _countCollected(result, history, nft);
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
  const nft = `${o.ctx}: NFT #${tokenId} ${emojiId(tokenId)}`;
  try {
    await _searchBack(result, o, nft);
  } catch (err) {
    log.warn(
      "[rebalance] %s: the search for its earlier drain failed (%s). What it had found by then stands.",
      nft,
      err.message,
    );
  }
}

module.exports = { applyEarlierDrain, foundNftEmpty };
