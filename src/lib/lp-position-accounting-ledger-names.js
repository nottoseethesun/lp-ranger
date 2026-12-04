"use strict";

/**
 * @file src/lib/lp-position-accounting-ledger-names.js
 * @module lp-position-accounting-ledger-names
 * @description
 * What an LP Position Accounting Ledger's file is called, and the folder
 * the ledgers are kept in.
 *
 * Each managed position has one ledger: the list of every transfer of a
 * group of coins into or out of that position's coins in the wallet
 * (src/lib/lp-position-accounting-ledger-schema.js). Each is a JSON file
 * of its own, named for its position (the user's design, 2026-12-03):
 *
 * ```text
 * lp-position-accounting-ledger_<chain>-<wallet>-<contract>-<tokenId>.json
 * ```
 *
 * What follows the underscore is the position's key, the name the app
 * keeps every position under (`compositeKey`, src/lib/bot-config-v2.js).
 * It ends in the NFT's id, so a rebalance, which gives the position a new
 * NFT, renames the file. Naming a ledger for its position and not for its
 * pool leaves room for a wallet to hold two positions in one pool later.
 *
 * The ledgers are worked out from the blockchain, so their folder is one
 * of its own inside the scan cache folder (src/lib/scan-cache-dir.js).
 *
 * The scripts that set the operator's data aside, or delete it, need the
 * folder's name and nothing else of the app, so this module loads only
 * src/lib/composite-key.js, which loads nothing. Add no other `require`.
 */

const { parseCompositeKey } = require("./composite-key");

/** The ledgers' folder, inside the scan cache folder. */
const LEDGERS_FOLDER = "lp-position-accounting-ledgers";

/** What every ledger's file name begins with. */
const LEDGER_FILE_PREFIX = "lp-position-accounting-ledger_";

/** What every ledger's file name ends with. */
const LEDGER_FILE_SUFFIX = ".json";

/** A ledger's file name as a message names it, its parts in words. */
const LEDGER_FILE_SHAPE = `${LEDGER_FILE_PREFIX}<chain>-<wallet>-<contract>-<NFT id>${LEDGER_FILE_SUFFIX}`;

/**
 * The name of a position's ledger file.
 *
 * @param {string} positionKey  The position's key.
 * @returns {string}
 * @throws {Error} When that is not a position's key.
 */
function ledgerFileName(positionKey) {
  if (parseCompositeKey(positionKey) === null)
    throw new Error(
      `A ledger is named for a position's key, which is chain-wallet-contract-NFT; ${JSON.stringify(positionKey)} is not one`,
    );
  return `${LEDGER_FILE_PREFIX}${positionKey}${LEDGER_FILE_SUFFIX}`;
}

/**
 * The position a ledger file is for, read from the file's name.
 *
 * @param {string} fileName  A file's name, with no folder.
 * @returns {string|null}  The position's key, or null when the name is
 *   not a ledger's.
 */
function positionKeyOfLedgerFile(fileName) {
  if (typeof fileName !== "string") return null;
  if (!fileName.startsWith(LEDGER_FILE_PREFIX)) return null;
  if (!fileName.endsWith(LEDGER_FILE_SUFFIX)) return null;
  const key = fileName.slice(
    LEDGER_FILE_PREFIX.length,
    fileName.length - LEDGER_FILE_SUFFIX.length,
  );
  return parseCompositeKey(key) === null ? null : key;
}

module.exports = {
  LEDGERS_FOLDER,
  LEDGER_FILE_PREFIX,
  LEDGER_FILE_SHAPE,
  ledgerFileName,
  positionKeyOfLedgerFile,
};
