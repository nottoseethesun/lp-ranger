"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-figures.js
 * @module lp-position-accounting-ledger-figures
 * @description
 * A managed position's figures at a poll, from its LP Position Accounting
 * Ledger, one read giving both sides of the Lifetime figures so they
 * always balance:
 *
 * - **its Wallet Residual**: what the ledger holds of its two coins, at the
 *   poll's prices;
 * - **the holding side of the Lifetime IL/G**: the coins put into it less
 *   the coins taken out of it (`ledgerMoneyFlows`,
 *   src/bot/lp-position-accounting-ledger-sums.js), and the liquidity
 *   another wallet added to its NFT, which never passed the wallet (the
 *   Lifetime scan's additions, kind `external`, src/bot/lifetime-hodl.js);
 * - **Total Lifetime Deposit**: the dollars of the same, each at its own
 *   block. Null while one has no price yet;
 * - **Fees Left Over**: the fees the current NFT's compounds could not put
 *   back, less what of them left the position since (`feesLeftOver`,
 *   src/bot/compounded-coins.js), at the poll's prices.
 *
 * A coin no position has used yet, a deposit still waiting among them, is
 * in no ledger and on neither side of any position's figures.
 *
 * Only a current ledger is read (`isLedgerCurrent`): built past the
 * position's own last move, with the wallet's balances of the two coins
 * what the build read at its last block. Otherwise every figure is null,
 * shown as no figure, and the caller asks for a scan pass, whose Lifetime
 * scan builds the ledgers (src/bot/bot-pnl-updater.js). Fees Left Over is
 * zero then all the same when the NFT's compounds left no fees, since
 * nothing can have left of none.
 */

const { formatUnits } = require("ethers");
const config = require("../lib/config");
const { compositeKey } = require("../lib/bot-config-v2");
const { coinsToUsd } = require("../lib/coin-value");
const { readLedger } = require("../lib/lp-position-accounting-ledger-files");
const { isAdditionEntry } = require("./counted-deposits");
const { feesLeftOver } = require("./compounded-coins");
const { savedBalances } = require("./lp-position-accounting-waiting-deposits");
const {
  ledgerHoldings,
  ledgerMoneyFlows,
  takenOutEntries,
  isLedgerCurrent,
} = require("./lp-position-accounting-ledger-sums");

/** Whole coins from an amount in the coin's smallest unit, either sign. */
const _coins = (raw, decimals) => Number(formatUnits(raw, decimals));

/**
 * Fees Left Over in dollars at the poll's prices, or null when it is not
 * known (`feesLeftOver`).
 *
 * @param {object} o  `ledgerPollFigures`' options.
 * @param {Array<{block: number, side: (0|1), raw: bigint}>|null} outflows
 *   The coins taken out of the position, or null with no current ledger.
 * @returns {number|null}
 */
function _feesLeftUsd(o, outflows) {
  const left = feesLeftOver(
    o.botState?.compoundHistory,
    o.position.tokenId,
    outflows,
  );
  if (left === null) return null;
  return coinsToUsd(
    {
      amount0: _coins(left.raw0, o.decimals0),
      amount1: _coins(left.raw1, o.decimals1),
    },
    o.price0,
    o.price1,
  );
}

/**
 * The answer while the ledger is not current: every figure unknown, but
 * Fees Left Over when the NFT's compounds left none.
 *
 * @param {object} o  `ledgerPollFigures`' options.
 * @returns {{current: false, feesLeftUsd: number|null}}
 */
function _notCurrent(o) {
  return { current: false, feesLeftUsd: _feesLeftUsd(o, null) };
}

/**
 * The block of the position's own last rebalance or compound, from its
 * records: each rebalance's mint and each compound's deposit. Null when
 * none names its block.
 *
 * @param {object|undefined} botState  The position's bot state.
 * @returns {number|null}
 */
function lastMoveBlock(botState) {
  let last = null;
  const take = (b) => {
    if (typeof b === "number" && b > 0 && (last === null || b > last)) last = b;
  };
  for (const e of botState?.rebalanceEvents ?? []) take(e?.blockNumber);
  for (const c of botState?.compoundHistory ?? []) take(c?.blockNumber);
  return last;
}

/**
 * The liquidity other wallets added to the position's NFTs, coin by coin,
 * and its dollars; the dollars are null while one has no price yet.
 *
 * @param {object[]|undefined} deposits  The Lifetime scan's list.
 * @param {number} d0  The first coin's decimals.
 * @param {number} d1  The second coin's decimals.
 * @returns {{amount0: number, amount1: number, usd: number|null,
 *   fallback: boolean}}  `fallback` when one was priced at today's price,
 *   no service having its price at its block.
 */
function _additions(deposits, d0, d1) {
  let amount0 = 0;
  let amount1 = 0;
  let usd = 0;
  let fallback = false;
  for (const d of Array.isArray(deposits) ? deposits : []) {
    if (!isAdditionEntry(d)) continue;
    amount0 += _coins(BigInt(d.raw0), d0);
    amount1 += _coins(BigInt(d.raw1), d1);
    usd = usd !== null && typeof d.usd === "number" ? usd + d.usd : null;
    if (d.fallback === true) fallback = true;
  }
  return { amount0, amount1, usd, fallback };
}

/**
 * The position's figures from its ledger at this poll, or that its ledger
 * is not current.
 *
 * @param {object} o
 * @param {string} o.wallet  The wallet.
 * @param {{tokenId: (string|number), token0: string, token1: string}}
 *   o.position  The NFT it holds, which names its ledger, and its coins.
 * @param {number} o.decimals0  The first coin's decimals.
 * @param {number} o.decimals1  The second coin's decimals.
 * @param {number} o.price0  The first coin's price now.
 * @param {number} o.price1  The second coin's price now.
 * @param {{raw0: bigint, raw1: bigint}} o.balancesNow  The wallet's
 *   balances of the two coins, read at this poll.
 * @param {object|undefined} o.botState  The position's bot state: its
 *   moves' records and the Lifetime scan's list.
 * @param {string} [o.dir]  The ledgers' folder; the install's unless a
 *   test names another.
 * @returns {{current: false, feesLeftUsd: number|null}|{current: true,
 *   residual: {amount0: number, amount1: number, usd0: number,
 *   usd1: number, usd: number}, held: {amount0: number, amount1: number},
 *   depositUsd: number|null, usedFallback: boolean, feesLeftUsd: number}}
 */
function ledgerPollFigures(o) {
  const key = compositeKey(
    config.CHAIN_NAME,
    o.wallet,
    config.POSITION_MANAGER,
    o.position.tokenId,
  );
  const ledger = readLedger(key, o.dir);
  if (ledger === null) return _notCurrent(o);
  const pool = { token0: o.position.token0, token1: o.position.token1 };
  const current = isLedgerCurrent({
    ledger,
    saved: savedBalances(config.CHAIN_NAME, o.wallet, o.dir),
    lastMoveBlock: lastMoveBlock(o.botState),
    balancesNow: o.balancesNow,
    pool,
  });
  if (!current) return _notCurrent(o);
  const holds = ledgerHoldings(ledger.entries, pool);
  const flows = ledgerMoneyFlows(ledger.entries, pool);
  const others = _additions(
    o.botState?.lifetimeHodlAmounts?.deposits,
    o.decimals0,
    o.decimals1,
  );
  const amount0 = _coins(holds.raw0, o.decimals0);
  const amount1 = _coins(holds.raw1, o.decimals1);
  const usd0 = amount0 * o.price0;
  const usd1 = amount1 * o.price1;
  const priced =
    flows.usdPutIn !== null &&
    flows.usdTakenOut !== null &&
    others.usd !== null;
  return {
    current: true,
    residual: { amount0, amount1, usd0, usd1, usd: usd0 + usd1 },
    held: {
      amount0:
        _coins(flows.putIn.raw0 - flows.takenOut.raw0, o.decimals0) +
        others.amount0,
      amount1:
        _coins(flows.putIn.raw1 - flows.takenOut.raw1, o.decimals1) +
        others.amount1,
    },
    depositUsd: priced ? flows.usdPutIn - flows.usdTakenOut + others.usd : null,
    usedFallback: others.fallback,
    feesLeftUsd: _feesLeftUsd(o, takenOutEntries(ledger.entries, pool)),
  };
}

/**
 * Whether the position's ledger can give its Lifetime figures, as a
 * Lifetime scan ends: the ledger is there, not marked to be built again,
 * built past the position's own last move, and every entry of money put
 * in or taken out has its price. What makes the end of a Lifetime scan a
 * useful one (`_recordScanSuccess`, src/bot/bot-recorder-lifetime.js). The
 * wallet's balances are not compared: each poll does that
 * (`ledgerPollFigures`).
 *
 * @param {object} o
 * @param {string} o.wallet  The wallet.
 * @param {{tokenId: (string|number), token0: string, token1: string}}
 *   o.position  The NFT it holds, which names its ledger, and its coins.
 * @param {object|undefined} o.botState  The position's bot state, its
 *   moves' records.
 * @param {string} [o.dir]  The ledgers' folder; the install's unless a
 *   test names another.
 * @returns {boolean}
 */
function ledgerReady(o) {
  const key = compositeKey(
    config.CHAIN_NAME,
    o.wallet,
    config.POSITION_MANAGER,
    o.position.tokenId,
  );
  const ledger = readLedger(key, o.dir);
  if (ledger === null || ledger.rebuildRequested === true) return false;
  const last = lastMoveBlock(o.botState);
  if (last !== null && ledger.lastBlock < last) return false;
  const pool = { token0: o.position.token0, token1: o.position.token1 };
  const flows = ledgerMoneyFlows(ledger.entries, pool);
  return flows.usdPutIn !== null && flows.usdTakenOut !== null;
}

module.exports = { ledgerPollFigures, ledgerReady, lastMoveBlock };
