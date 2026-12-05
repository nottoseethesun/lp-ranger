"use strict";

/**
 * @file src/bot/residual-warning.js
 * @module residual-warning
 * @description
 * The "Residual Above Threshold" dialog, after a rebalance whose
 * corrective swaps could not bring the leftover coins under the dust
 * threshold.
 *
 * The rebalance leaves the warning due on the position's state
 * (`_residualWarningDue`, src/bot/bot-recorder-patch.js). The end of the
 * scan pass that follows publishes it (`residualWarning`) once the
 * position's LP Position Accounting Ledger is built to the rebalance's
 * mint, with the position's Wallet Residual through that block at the
 * rebalance's prices: the coins the Lifetime panel's Wallet Residual
 * (Pool) line counts for it. A pass whose ledger falls short leaves it due
 * for the next, as it does the rebalance's Activity Log figures
 * (src/bot/bot-rebalance-figures.js). The dashboard shows it once, by its
 * `at`, and it is taken off the state once the dashboard has polled
 * (src/bot/dashboard-has-polled.js).
 */

const { log } = require("../lib/log");
const config = require("../lib/config");
const { compositeKey } = require("../lib/bot-config-v2");
const { isPlainObject } = require("../lib/plain-object");
const { readLedger } = require("../lib/lp-position-accounting-ledger-files");
const { ledgerHoldings } = require("./lp-position-accounting-ledger-sums");
const { walletCoinsUsd } = require("./wallet-pool-coins");
const { guaranteedDashboardHasPolledMs } = require("./dashboard-has-polled");
const { scanLogCtx } = require("./logger");

/** The position, for a log line: its coins, NFT and the NFT's emoji. */
function _label(position) {
  const ctx = scanLogCtx(position);
  return `${ctx.t0Sym}/${ctx.t1Sym} NFT #${ctx.tokenIdStr} ${ctx.tokenEmoji}`;
}

/**
 * The warning a rebalance leaves due, for its state patch: what the
 * rebalance reported of its corrective swaps, and what the warning's
 * figure needs later, or null when it reported nothing above the
 * threshold.
 *
 * @param {object} result  The rebalance's result: its `residualWarning`,
 *   its mint's `blockNumber`, the coins' decimals and prices.
 * @param {string} at  The mint's time, which the dashboard shows each
 *   warning once by.
 * @returns {object|null}
 */
function residualWarningDue(result, at) {
  if (!isPlainObject(result?.residualWarning)) return null;
  return {
    ...result.residualWarning,
    at,
    mintBlock: result.blockNumber,
    decimals0: result.decimals0,
    decimals1: result.decimals1,
    price0: result.token0UsdPrice,
    price1: result.token1UsdPrice,
  };
}

/**
 * The position's Wallet Residual through a block, in dollars at the
 * prices given: what its ledger's entries to that block leave it holding.
 * Null when it holds a coin that has no price.
 *
 * @param {object[]} entries  The ledger's entries.
 * @param {{token0: string, token1: string}} pool  The position's pool.
 * @param {object} due  The warning due (`residualWarningDue`).
 * @returns {number|null}
 */
function _residualThrough(entries, pool, due) {
  const held = ledgerHoldings(
    entries.filter((e) => e.block <= due.mintBlock),
    pool,
  );
  return walletCoinsUsd(held, due, due.price0, due.price1);
}

/**
 * Publish the position's due "Residual Above Threshold" warning, once its
 * ledger is built to the rebalance's mint. Never throws: a failure leaves
 * the warning due for the next pass.
 *
 * @param {object} o
 * @param {object} o.botState  The position's bot state.
 * @param {Function} o.updateState  Publishes a bot-state patch.
 * @param {string} o.address  The wallet.
 * @param {{tokenId: (string|number), token0: string, token1: string}}
 *   o.position  The NFT the position holds now, which names its ledger.
 * @param {string} [o.dir]  The ledgers' folder; the install's unless a
 *   test names another.
 * @returns {boolean}  Whether the warning was published.
 */
function publishDueResidualWarning(o) {
  const due = o.botState?._residualWarningDue;
  if (!isPlainObject(due)) return false;
  const label = _label(o.position);
  try {
    const key = compositeKey(
      config.CHAIN_NAME,
      o.address,
      config.POSITION_MANAGER,
      o.position.tokenId,
    );
    const ledger = readLedger(key, o.dir);
    if (
      ledger === null ||
      ledger.rebuildRequested === true ||
      ledger.lastBlock < due.mintBlock
    ) {
      log.info(
        "[bot] %s: the Residual Above Threshold warning waits for the position's LP Position Accounting Ledger to reach the rebalance's mint, block %d; the next scan pass tries again",
        label,
        due.mintBlock,
      );
      return false;
    }
    const pool = { token0: o.position.token0, token1: o.position.token1 };
    const walletResidualUsd = _residualThrough(ledger.entries, pool, due);
    const clearAfterMs = guaranteedDashboardHasPolledMs();
    const { iterations, imbalanceUsd, thresholdUsd, at } = due;
    o.updateState({
      _residualWarningDue: null,
      residualWarning: {
        iterations,
        imbalanceUsd,
        thresholdUsd,
        at,
        walletResidualUsd,
      },
    });
    /*- Taken off once the dashboard has polled, so a warning the operator
     *  dismissed does not come back; the dashboard shows each `at` once. */
    setTimeout(
      () => o.updateState({ residualWarning: null }),
      clearAfterMs,
    ).unref?.();
    log.info(
      "[bot] %s: Residual Above Threshold warning published: the position's Wallet Residual through the rebalance's mint is %s",
      label,
      walletResidualUsd === null
        ? "coins with no price"
        : `$${walletResidualUsd.toFixed(2)}`,
    );
    return true;
  } catch (err) {
    log.warn(
      "[bot] %s: the Residual Above Threshold warning is left for the next scan pass: %s",
      label,
      err.message,
    );
    return false;
  }
}

module.exports = { residualWarningDue, publishDueResidualWarning };
