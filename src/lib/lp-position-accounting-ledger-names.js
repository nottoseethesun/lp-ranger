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
 * One more file for each wallet is kept in that folder: the deposits
 * that wait, which no position has used yet and so are in no ledger. It
 * is named for the chain and the wallet:
 *
 * ```text
 * lp-position-accounting-waiting-deposits_<chain>-<wallet>.json
 * ```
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
 * What the name of a wallet's file of deposits that wait begins with: the
 * deposits no position has used yet, kept beside the wallet's ledgers.
 */
const WAITING_FILE_PREFIX = "lp-position-accounting-waiting-deposits_";

/** That file's name as a message names it, its parts in words. */
const WAITING_FILE_SHAPE = `${WAITING_FILE_PREFIX}<chain>-<wallet>${LEDGER_FILE_SUFFIX}`;

/** A wallet's address, as a position's key holds it. */
const _WALLET = /^0x[0-9a-fA-F]{40}$/;

/**
 * Whether a chain's name can lead a file's name: not empty, and no part
 * of it an address, as a position's key requires of its chain.
 *
 * @param {*} blockchain  The chain's name.
 * @returns {boolean}
 */
function _isChainName(blockchain) {
  return (
    typeof blockchain === "string" &&
    blockchain !== "" &&
    !blockchain.split("-").some((part) => part.startsWith("0x"))
  );
}

/**
 * The name of a wallet's file of deposits that wait.
 *
 * @param {string} blockchain  The chain's name.
 * @param {string} wallet  The wallet's address, as its positions' keys
 *   hold it.
 * @returns {string}
 * @throws {Error} When either is not what a position's key holds.
 */
function waitingFileName(blockchain, wallet) {
  if (!_isChainName(blockchain) || !_WALLET.test(wallet))
    throw new Error(
      `A wallet's file of deposits that wait is named for a chain and a wallet's address; ${JSON.stringify(blockchain)} and ${JSON.stringify(wallet)} are not those`,
    );
  return `${WAITING_FILE_PREFIX}${blockchain}-${wallet}${LEDGER_FILE_SUFFIX}`;
}

/**
 * The chain and the wallet a file of deposits that wait is for, read from
 * the file's name.
 *
 * @param {string} fileName  A file's name, with no folder.
 * @returns {{blockchain: string, wallet: string}|null}  Null when the
 *   name is not such a file's.
 */
function walletOfWaitingFile(fileName) {
  if (typeof fileName !== "string") return null;
  if (!fileName.startsWith(WAITING_FILE_PREFIX)) return null;
  if (!fileName.endsWith(LEDGER_FILE_SUFFIX)) return null;
  const named = fileName.slice(
    WAITING_FILE_PREFIX.length,
    fileName.length - LEDGER_FILE_SUFFIX.length,
  );
  const cut = named.lastIndexOf("-");
  const blockchain = named.slice(0, Math.max(cut, 0));
  const wallet = named.slice(cut + 1);
  if (!_isChainName(blockchain) || !_WALLET.test(wallet)) return null;
  return { blockchain, wallet };
}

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
  WAITING_FILE_PREFIX,
  WAITING_FILE_SHAPE,
  ledgerFileName,
  positionKeyOfLedgerFile,
  waitingFileName,
  walletOfWaitingFile,
};
