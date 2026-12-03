"use strict";

/**
 * @file src/bot/earlier-drain.js
 * @module earlier-drain
 * @description
 * What an NFT gave back when it was emptied, and the wallet around that
 * moment, for a rebalance that found the NFT already empty.
 *
 * A rebalance empties its NFT, swaps, and mints a new one. When it stops
 * after the first step (the price moved after a swap, or a swap or the
 * mint failed), the coins stay in the wallet and the NFT stays empty.
 * The rebalance that later goes through, whether the bot's own retry, a
 * Rebalance Now or a Manage on the closed position, finds nothing to
 * drain. Its removal step reads the wallet instead (`_walletBalances`,
 * src/bot/rebalancer-execute.js), so two of its records start from the
 * wallet as that rebalance began, not from the position:
 *
 * - what it hands back as collected is the wallet's whole balance of the
 *   pool's two coins: whatever else the wallet held is in it, and so is
 *   whatever the earlier attempt's swaps did to the coins;
 * - its readings of the wallet "before the drain" and "after the drain"
 *   are that same balance, so its Activity Log entry compares the wallet
 *   with itself after the last swaps, and the earlier attempt's swaps are
 *   left out (src/bot/rebalance-activity-figures.js).
 *
 * What the NFT gave back, and when, is on the chain. As soon as such a
 * rebalance has minted, before its dollar values are worked out and
 * before anything is recorded, `applyEarlierDrain` searches back once:
 *
 * 1. It reads the old NFT's `Collect` and `DecreaseLiquidity` history
 *    (`scanCollectAndDrain`, src/bot/position-history-scan-helpers.js),
 *    from that NFT's mint when the position's rebalance events name it,
 *    else from the pool's floor.
 * 2. It puts the NFT's final `Collect` in as the coins collected. A
 *    rebuilt period takes its exit value from the same event
 *    (`finalCollectOf`), so the figure recorded live and one rebuilt from
 *    the chain agree. The closing period's exit value, the rebalance
 *    log's entry and the wallet-leftover record all follow from those
 *    coins (src/bot/bot-cycle.js, src/bot/bot-recorder.js).
 * 3. It finds the drain, the NFT's last `DecreaseLiquidity` at or before
 *    the new mint (`drainBefore`, src/bot/nft-move-rules.js), and reads the
 *    wallet's two coins at the end of the block before it and of its own
 *    block. LP Ranger waits for each transaction to be mined before it
 *    sends the next, so those two blocks fall just before the drain and
 *    just after it. They go into the result's readings as `beforeDrain`
 *    and `afterDrain`, with the drain's block as `drainBlock`, beside the
 *    wallet as the rebalance began (`atStart`). The scan pass that
 *    follows decides whether the entry's figures run from the drain
 *    (`settledReadings`, src/bot/rebalance-activity-figures.js).
 *
 * The search never stops the rebalance, which has already minted. It
 * runs under the rebalance lock, so another position's rebalance waits
 * for it. Each part that cannot be read leaves its record as it was and
 * says so in the log: the collected coins stay the wallet's, for Re-scan
 * Prices to work the period's exit value out again; the readings stay
 * the wallet as the rebalance began, so the entry's figures cover that
 * rebalance's own swaps alone.
 */

const ethers = require("ethers");
const { log } = require("../lib/log");
const { emojiId } = require("./logger");
const sendTx = require("./send-transaction");
const { getTokenSymbol } = require("../lib/token-symbol-cache");
const { coinsFromUnits, isCoinPair } = require("../lib/coin-value");
const { nftMintBlock } = require("./counted-deposits");
const { nftScanFromBlock } = require("./nft-mint-blocks");
const { drainBefore } = require("./nft-move-rules");
const { readBalanceUnitsAt } = require("./liquidity-pair-details");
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
 * @param {object} provider  The read provider.
 * @returns {Promise<{collectEvents: object[], dlEvents: object[]}|null>}
 *   Null when the history could not be read, or holds no `Collect`.
 */
async function _historyOf(tokenId, events, provider) {
  const from = await _scanFloorOf(tokenId, events, provider);
  return scanCollectAndDrain(tokenId, provider, from);
}

/**
 * Two coin amounts as a log line names them, each with its token's
 * symbol.
 *
 * @param {object} result  The rebalance result: the two tokens.
 * @param {{amount0: *, amount1: *}} coins  The amounts.
 * @returns {string}
 */
function _coinsText(result, coins) {
  const sym0 = getTokenSymbol(result.token0);
  const sym1 = getTokenSymbol(result.token1);
  return `${coins.amount0} ${sym0} and ${coins.amount1} ${sym1}`;
}

/**
 * Two amounts in each token's smallest unit as whole coins.
 *
 * @param {object} result  The rebalance result: each token's decimals.
 * @param {bigint} units0  Token0, in its smallest unit.
 * @param {bigint} units1  Token1, in its smallest unit.
 * @returns {{amount0: number, amount1: number}}
 * @throws {Error} When the result's decimals cannot turn them into coins.
 */
function _coins(result, units0, units1) {
  const coins = coinsFromUnits(
    units0,
    units1,
    result.decimals0,
    result.decimals1,
  );
  if (coins === null)
    throw new Error(
      `the result's decimals (${result.decimals0}, ${result.decimals1}) cannot turn its amounts into coins`,
    );
  return coins;
}

/**
 * The wallet's two coins at the end of a block, in whole coins, turned
 * into coins the way the rebalance's own readings are.
 *
 * @param {number} block  The block.
 * @param {object} result  The rebalance result: wallet, tokens, decimals.
 * @param {object} provider  The read provider.
 * @returns {Promise<{amount0: number, amount1: number}>}
 * @throws {Error} When a balance cannot be read as of that block.
 */
async function _walletAt(block, result, provider) {
  const read = (tokenAddress) =>
    readBalanceUnitsAt({
      tokenAddress,
      wallet: result.wallet,
      blockTag: block,
      provider,
      ethersLib: ethers,
    });
  const [units0, units1] = await Promise.all([
    read(result.token0),
    read(result.token1),
  ]);
  return _coins(result, units0, units1);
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
  /*-
   *  The amounts stand whatever the result's decimals are; only the log
   *  line needs them, and names the smallest units without.
   */
  const coins = coinsFromUnits(
    collect.amount0,
    collect.amount1,
    result.decimals0,
    result.decimals1,
  );
  const gaveBack =
    coins === null
      ? `${collect.amount0} and ${collect.amount1}, in each token's smallest unit`
      : _coinsText(result, coins);
  log.info(
    "[rebalance] %s was already empty when this rebalance began. Its final Collect, at block %d, gave back %s, which this rebalance counts as collected.",
    nft,
    collect.blockNumber,
    gaveBack,
  );
}

/**
 * Put the wallet's readings around the NFT's drain into the result's
 * readings, with the drain's block. Left as they were when the history
 * shows no drain at or before the mint, or the wallet cannot be read as
 * of the drain.
 *
 * @param {object} result  The rebalance result, changed in place.
 * @param {{dlEvents: object[]}} history  The old NFT's history.
 * @param {object} provider  The read provider.
 * @param {string} nft  The position and the NFT, as the log names them.
 * @returns {Promise<void>}
 */
async function _readAroundDrain(result, history, provider, nft) {
  const drain = drainBefore(history.dlEvents, result.blockNumber);
  if (drain === null) {
    log.warn(
      "[rebalance] %s: its history shows no drain at or before this mint, so the Activity Log entry's figures cover this rebalance's own swaps alone.",
      nft,
    );
    return;
  }
  let beforeDrain;
  let afterDrain;
  try {
    [beforeDrain, afterDrain] = await Promise.all([
      _walletAt(drain.blockNumber - 1, result, provider),
      _walletAt(drain.blockNumber, result, provider),
    ]);
  } catch (err) {
    log.warn(
      "[rebalance] %s: the wallet as of its drain at block %d could not be read (%s), so the Activity Log entry's figures cover this rebalance's own swaps alone.",
      nft,
      drain.blockNumber,
      err.message,
    );
    return;
  }
  result.walletReadings = {
    ...result.walletReadings,
    beforeDrain,
    afterDrain,
    drainBlock: drain.blockNumber,
  };
  const before = _coinsText(result, beforeDrain);
  const after = _coinsText(result, afterDrain);
  log.info(
    "[rebalance] %s: its drain was at block %d. The wallet held %s before it and %s after it, kept for the Activity Log entry's figures.",
    nft,
    drain.blockNumber,
    before,
    after,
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
  let why = "its history came back with no Collect, or not at all";
  try {
    history = await _historyOf(tokenId, o.events, provider);
  } catch (err) {
    why = err.message;
  }
  if (history === null) {
    log.warn(
      "[rebalance] %s was already empty when this rebalance began, and what it gave back could not be read from the chain (%s). The wallet's own balance of the two coins is counted as collected, so the closing period's exit value is off by whatever else the wallet held and by what earlier swaps did. Re-scan Prices works it out again. The Activity Log entry's figures cover this rebalance's own swaps alone.",
      nft,
      why,
    );
    return;
  }
  _countCollected(result, history, nft);
  await _readAroundDrain(result, history, provider, nft);
}

/**
 * For a rebalance that found its NFT already empty, put in what that NFT
 * gave back at its drain as the coins collected, and the wallet's
 * readings around that drain for its Activity Log entry. A rebalance
 * that drained its NFT itself is left as it is, and nothing is read for
 * it.
 *
 * Never throws: the rebalance has minted, and the caller records it next.
 *
 * @param {object} result  The successful rebalance's result, changed in
 *   place: `amount0Collected`, `amount1Collected`, and in
 *   `walletReadings`, `beforeDrain`, `afterDrain` and `drainBlock`.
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
