"use strict";

/**
 * @file src/bot/wallet-pool-coins.js
 * @module wallet-pool-coins
 * @description
 * The wallet's whole balance of a pool's two coins, whoever's they are:
 * read from the chain, and valued in dollars.
 *
 * A poll reads it once (`ledgerFigures`, src/bot/bot-pnl-updater.js): the
 * position's LP Position Accounting Ledger is read only while the
 * balances are what its build saw, and the Automatic Residual Cleanup
 * measures their value against the position's
 * (src/bot/bot-cycle-residual.js). The cleanup reads them again once it
 * holds the rebalance lock, so it sends no rebalance for coins already
 * gone.
 */

const { formatUnits } = require("ethers");
const { coinsToUsd } = require("../lib/coin-value");

const _ERC20_BAL_ABI = ["function balanceOf(address) view returns (uint256)"];

/**
 * The wallet's balances of the position's two coins, in each coin's
 * smallest unit.
 *
 * @param {object} ethersLib  ethers, or a test's stand-in.
 * @param {object} provider  The chain's provider.
 * @param {string} wallet  The wallet.
 * @param {{token0: string, token1: string}} position  The position's coins.
 * @returns {Promise<{raw0: bigint, raw1: bigint}>}
 * @throws {Error} When a balance cannot be read.
 */
async function readWalletPoolCoins(ethersLib, provider, wallet, position) {
  const balanceOf = (coin) =>
    new ethersLib.Contract(coin, _ERC20_BAL_ABI, provider).balanceOf(wallet);
  const [raw0, raw1] = await Promise.all([
    balanceOf(position.token0),
    balanceOf(position.token1),
  ]);
  return { raw0: BigInt(raw0), raw1: BigInt(raw1) };
}

/**
 * The balances in dollars at the prices given, or null when the wallet
 * holds a coin that has no price: a sum missing a part would read as
 * fewer coins than there are.
 *
 * @param {{raw0: bigint, raw1: bigint}} balances  In each coin's smallest
 *   unit.
 * @param {{decimals0: number, decimals1: number}} decimals  The coins'
 *   decimals.
 * @param {number} price0  The first coin's price.
 * @param {number} price1  The second coin's price.
 * @returns {number|null}
 */
function walletCoinsUsd(balances, decimals, price0, price1) {
  const amount0 = Number(formatUnits(balances.raw0, decimals.decimals0));
  const amount1 = Number(formatUnits(balances.raw1, decimals.decimals1));
  const priced = (amount, price) =>
    amount === 0 || (Number.isFinite(price) && price > 0);
  if (!priced(amount0, price0) || !priced(amount1, price1)) return null;
  return coinsToUsd({ amount0, amount1 }, price0, price1);
}

module.exports = { readWalletPoolCoins, walletCoinsUsd };
