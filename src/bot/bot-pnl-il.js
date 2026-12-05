/**
 * @file src/bot/bot-pnl-il.js
 * @module bot-pnl-il
 * @description
 *   The two IL/G figures the dashboard shows, and the baseline resolution
 *   behind them.
 *
 *   `snap.totalIL` compares the position against the NFT it currently
 *   holds, at that NFT's own mint.  `snap.lifetimeIL` compares it against
 *   the first deposit of the whole rebalance chain.  They differ in more
 *   than window: each removes a different amount of compounded fees, for
 *   the reason spelled out in `ilFigures`, and they count the wallet's
 *   coins differently.
 *
 *   The current figure is an even comparison, the one the Impermanent
 *   Loss Guard measures with (src/bot/il-guard.js): the coins the NFT was
 *   minted with, held, against those coins as the position holds them
 *   now. It counts no coin in the wallet, so neither a rebalance's
 *   leftovers nor a deposit waiting there. The wallet's coins a compound
 *   took into the NFT after its mint, beyond its fees, are added to the
 *   coins it is measured against, since the position's value now holds
 *   them (`walletCoinsPutIn`, src/bot/compounded-coins.js).
 *
 *   The lifetime figure credits the position's own coins in the wallet,
 *   its Wallet Residual, to its side, and measures against the coins put
 *   into it less those taken out: both from one read of its LP Position
 *   Accounting Ledger (src/bot/lp-position-accounting-ledger-figures.js),
 *   so the two sides balance. While the ledger is not current, there is
 *   no lifetime figure.
 *
 *   The two figures live together, apart from `bot-pnl-updater.js`,
 *   because they share their baseline resolution and their fee-removal
 *   rule; each half makes sense only beside the other.
 */

"use strict";

const { computeHodlIL } = require("./il-calculator");
const { nftCoinsToUsd } = require("../lib/coin-value");
const { plusDeposits } = require("./counted-deposits");
const { walletCoinsPutIn } = require("./compounded-coins");

/** Compute HODL IL for a given pair of token amounts.
 *  `residualValueUsd`, the position's own coins in the wallet, is credited
 *  to the LP side of the comparison, so coins a rebalance left there are
 *  not read as a loss (see computeHodlIL's JSDoc). The lifetime figure
 *  passes it; the current figure passes none (`ilFigures`). */
function _ilFor(realValue, a0, a1, price0, price1, residualValueUsd) {
  return a0 > 0 || a1 > 0
    ? computeHodlIL({
        lpValue: realValue,
        hodlAmount0: a0,
        hodlAmount1: a1,
        currentPrice0: price0,
        currentPrice1: price1,
        residualValueUsd: residualValueUsd || 0,
      })
    : undefined;
}

/**
 * The coins the lifetime figure measures against: those put into the
 * position less those taken out, from its ledger. Null while the ledger is
 * not current, so no lifetime figure is shown from a guess.
 *
 * @param {{current: boolean, held?: {amount0: number, amount1: number}}|
 *   undefined} ledger  The poll's figures from the position's ledger
 *   (`ledgerPollFigures`, src/bot/lp-position-accounting-ledger-figures.js).
 * @returns {{amount0: number, amount1: number}|null}
 */
function _lifetimeAmounts(ledger) {
  return ledger?.current === true ? ledger.held : null;
}

/**
 * The coins the current NFT's compounds took in beyond their fees, from
 * the position's compound list, another wallet's additions included
 * (`walletCoinsPutIn`): coins put into the NFT after its mint, which the
 * Current IL/G measures against with its minted coins.
 *
 * @param {object} deps  Bot deps; `_botState` holds the compound list.
 * @param {string|number} tokenId  The current NFT.
 * @param {{decimals0: number, decimals1: number}} [decimals]
 * @returns {{amount0: number, amount1: number}}
 */
function _coinsPutInSinceMint(deps, tokenId, decimals) {
  if (!decimals) return { amount0: 0, amount1: 0 };
  return walletCoinsPutIn(
    deps._botState?.compoundHistory,
    tokenId,
    decimals.decimals0,
    decimals.decimals1,
  );
}

/**
 * The two IL/G figures, from the values each one compares.
 *
 * The single expression of the rule. The bot tier reaches it through
 * `_computeIL` below; the view tier, for an unmanaged position, calls it
 * directly (`_currentPnl`, src/bot/position-details-quick.js, which
 * src/bot/position-details.js builds on). Both must answer identically
 * for the same position — an operator who stops managing one has
 * changed nothing on chain, so nothing on screen may move.
 *
 * Pure: no bot state, no snapshot, no I/O. Everything it needs is an
 * argument, which is what lets two tiers with different state shapes
 * share it rather than keep a copy each.
 *
 * The current figure counts no coin in the wallet. The Impermanent Loss
 * Guard measures with it, and its purpose is to compare the position as
 * it was first minted directly against a hypothetical rebalanced one;
 * residual coins added in would make the comparison uneven. So a = the
 * position's value now, b = holding the coins the NFT was minted with,
 * plus the wallet's coins its compounds took in since, at current prices.
 *
 * The lifetime figure credits the position's Wallet Residual, its own
 * coins in the wallet, to the LP side, a simple "a vs b" comparison:
 * a = (LP value + Wallet Residual), b = the coins put in less those taken
 * out, at current prices: "the coins the position has, valued today, vs
 * the coins you put in, valued today."
 *
 * Fees are not impermanent loss. Compounding calls `increaseLiquidity`,
 * so compounded fees are part of the liquidity `lpValue` measures while
 * the HODL side stays fixed at the deposited amounts. Left in, a $100
 * compound reads as $100 of LP outperformance and Profit adds the same
 * $100 again as earnings. Taking them out keeps IL/G what the standard
 * definition says it is — divergence only, fees counted separately —
 * and matches `_epochIl` in pnl-tracker.js, which subtracts an epoch's
 * fees from its exit value for the Per-Day table.
 *
 * The two removals differ because the two comparisons start at
 * different points: the lifetime figure compares against the first
 * deposit, so every compound ever made sits in today's liquidity; the
 * current-NFT figure compares against this NFT's mint, which already
 * contained the earlier ones, so only compounds made since that mint
 * come off.
 *
 * Both removals are saved COINS priced at the caller's current prices.
 * A stored dollar total would drift by whatever the pair had done since
 * the compound — an error that grows with the position's age.
 *
 * @param {object} args
 * @param {number} args.lpValue   LP position value now (USD), fees included.
 * @param {number|null} [args.residualValueUsd]  The position's Wallet
 *   Residual, for the lifetime figure only; null while it is not known,
 *   which `ilInputs` keeps so the IL/G popover shows no figure for it.
 * @param {number} args.price0    Token0 USD price.
 * @param {number} args.price1    Token1 USD price.
 * @param {{amount0: number, amount1: number}} args.curHodl  Deposited
 *   amounts for the NFT currently held: its own mint, and the wallet's
 *   coins its compounds took in since.
 * @param {{amount0: number, amount1: number}} args.ltHodl   Deposited
 *   amounts across the position's whole life.
 * @param {number} args.curCompoundedUsd  What this NFT compounded, now.
 * @param {number} args.ltCompoundedUsd   What the position compounded, now.
 * @returns {{totalIL: number|undefined, lifetimeIL: number|undefined,
 *   ilInputs: object}}  `undefined` for a figure whose HODL side is
 *   empty, which the dashboard renders as a dash rather than a zero.
 */
function ilFigures({
  lpValue,
  residualValueUsd,
  price0,
  price1,
  curHodl,
  ltHodl,
  curCompoundedUsd,
  ltCompoundedUsd,
}) {
  const rUsd = residualValueUsd ?? 0;
  const curComp = curCompoundedUsd ?? 0;
  const ltComp = ltCompoundedUsd ?? 0;
  const curA0 = curHodl?.amount0 ?? 0,
    curA1 = curHodl?.amount1 ?? 0;
  const ltA0 = ltHodl?.amount0 ?? 0,
    ltA1 = ltHodl?.amount1 ?? 0;
  return {
    totalIL: _ilFor(lpValue - curComp, curA0, curA1, price0, price1, 0),
    lifetimeIL: _ilFor(lpValue - ltComp, ltA0, ltA1, price0, price1, rUsd),
    ilInputs: {
      lpValue,
      residualValueUsd: residualValueUsd ?? null,
      price0,
      price1,
      cur: {
        hodlAmount0: curA0,
        hodlAmount1: curA1,
        compoundedRemoved: curComp,
      },
      lt: { hodlAmount0: ltA0, hodlAmount1: ltA1, compoundedRemoved: ltComp },
    },
  };
}

/**
 * Write `totalIL` and `lifetimeIL` onto the snapshot — the bot tier's
 * wrapper around `ilFigures`, supplying the figures from bot state.
 *
 * @param {object} snap       P&L snapshot, mutated in place.
 * @param {object} deps       Bot deps; `_botState` supplies the baselines.
 * @param {number} realValue  LP position value now (USD), fees included.
 * @param {number} price0     Token0 USD price.
 * @param {number} price1     Token1 USD price.
 * @param {string|number} tokenId  Current NFT, for its compounded total.
 * @param {{decimals0: number, decimals1: number}} [decimals]  The pool's
 *   token decimals, for the coins the current NFT's compounds took from
 *   the wallet.
 * @param {object} [ledger]  The poll's figures from the position's ledger
 *   (`_lifetimeAmounts`).
 */
function _computeIL(
  snap,
  deps,
  realValue,
  price0,
  price1,
  tokenId,
  decimals,
  ledger,
) {
  const bl = deps._botState?.hodlBaseline;
  const lifetime = _lifetimeAmounts(ledger);
  const putIn = _coinsPutInSinceMint(deps, tokenId, decimals);
  const figures = ilFigures({
    lpValue: realValue,
    residualValueUsd: snap.residualValueUsd,
    price0,
    price1,
    curHodl: plusDeposits(
      { amount0: bl?.hodlAmount0, amount1: bl?.hodlAmount1 },
      putIn,
    ),
    ltHodl: lifetime,
    /*- Valued a few lines earlier in `overridePnlWithRealValues`, from
     *  the same saved coins. */
    curCompoundedUsd: nftCoinsToUsd(
      deps._botState?.nftCompoundedAmountsByTokenId,
      tokenId,
      price0,
      price1,
    ),
    ltCompoundedUsd: snap.totalCompoundedUsd,
  });
  snap.totalIL = figures.totalIL;
  snap.lifetimeIL = figures.lifetimeIL;
  snap.ilInputs = figures.ilInputs;
}

module.exports = { _ilFor, _lifetimeAmounts, _computeIL, ilFigures };
