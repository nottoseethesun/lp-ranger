/**
 * @file util/cache/clean-pool-cache-ledgers.js
 * @description
 * The step of `clean-pool-cache.js` that deletes a pool's LP Position
 * Accounting Ledgers (docs/engineering.md § "LP Position Accounting
 * Ledgers"). It is a module beside the tool, as the tool's help text is,
 * because the tool's own file is at the 500-line limit.
 *
 * A ledger's file is named for its position and not for its pool, so the
 * pool is told from what the ledger holds: a position's ledger holds its
 * pool's two coins and no other. A ledger of the chain and NFT contract
 * asked for is deleted when it holds an entry and every entry it holds
 * is in one of the pool's two coins, whatever its wallet.
 *
 * That takes with it the ledger of a position in a pool of the same two
 * coins at another fee, and of a position that so far has moved only a
 * coin the two pools share. Either costs a rebuild and nothing else: LP
 * Ranger builds all of a wallet's ledgers again from the blockchain at
 * the next scan that finds a running position without one
 * (src/bot/lp-position-accounting-ledger-build.js). The wallet's file of
 * deposits that wait is left alone, since that rebuild writes it again.
 *
 * The ledgers are read, listed and deleted through their own module
 * (src/lib/lp-position-accounting-ledger-files.js), so a ledger that
 * cannot be read is left where it is and its reader says why.
 */

"use strict";

const path = require("node:path");
const { parseCompositeKey } = require("../../src/lib/composite-key");
const {
  LEDGERS_FOLDER,
  LEDGER_FILE_PREFIX,
  ledgerFileName,
} = require("../../src/lib/lp-position-accounting-ledger-names");
const {
  ledgerKeys,
  readLedger,
  deleteLedger,
} = require("../../src/lib/lp-position-accounting-ledger-files");

/**
 * Whether a ledger is one of a pool's: it holds an entry, and every
 * entry it holds is in one of the pool's two coins.
 *
 * @param {{entries: Array<{coin: string}>}|null} ledger  The ledger, or
 *   null when it could not be read.
 * @param {string[]} coins  The pool's two coins, in lower case.
 * @returns {boolean}
 */
function _isOfPool(ledger, coins) {
  if (ledger === null || ledger.entries.length === 0) return false;
  return ledger.entries.every((e) => coins.includes(e.coin.toLowerCase()));
}

/**
 * Delete the ledger of every position in a pool, whatever its wallet,
 * and say which.
 *
 * @param {{blockchain: string, factory: string, token0: string,
 *   token1: string}} scope  The chain, the NFT contract and the pool's
 *   two coins.
 * @param {string} dir  The scan-cache folder, which holds the ledgers'
 *   folder; tests pass a scratch one.
 * @returns {number}  How many ledgers were deleted.
 */
function wipeLedgers(scope, dir) {
  const folder = path.join(dir, LEDGERS_FOLDER);
  const coins = [scope.token0, scope.token1].map((c) => c.toLowerCase());
  const factory = scope.factory.toLowerCase();
  let deleted = 0;
  for (const key of ledgerKeys(folder)) {
    const named = parseCompositeKey(key);
    if (named.blockchain !== scope.blockchain) continue;
    if (named.contract.toLowerCase() !== factory) continue;
    if (!_isOfPool(readLedger(key, folder), coins)) continue;
    if (!deleteLedger(key, folder)) continue;
    deleted += 1;
    console.log(`  ledger: deleted ${ledgerFileName(key)}`);
  }
  if (deleted === 0)
    console.log(`  ${LEDGER_FILE_PREFIX}*.json: no matching files`);
  return deleted;
}

module.exports = { wipeLedgers };
