"use strict";

/**
 * @file src/bot/lp-position-accounting-waiting-deposits.js
 * @module lp-position-accounting-waiting-deposits
 * @description
 * A wallet's file of deposits that wait, which only the bot keeps: the
 * deposits no position has used yet, and so in no LP Position Accounting
 * Ledger, and the wallet's balance of each coin of its positions at the
 * block the file is built to (`balances`), which tells a poll whether
 * anything has moved those coins since (`savedBalances`).
 *
 * The file sits beside the wallet's ledgers, one for each wallet on each
 * chain, and the build of the wallet's ledgers reads and writes it with
 * them (src/bot/lp-position-accounting-ledger-build.js).
 * The bot alone names it (`waitingFileName`); the name's parts, the
 * folder and the check of every file in it at start-up are the shared
 * modules' (src/lib/lp-position-accounting-ledger-names.js,
 * src/lib/lp-position-accounting-ledger-files.js).
 *
 * It is read through the shared module's reader and written through the
 * ledgers' own writer
 * (`writeCheckedFile`, src/bot/lp-position-accounting-ledger-writes.js),
 * so it fails as a ledger's file does: what is read and what is written
 * are held to its schema (src/lib/lp-position-accounting-ledger-schema.js),
 * and a file that cannot be read or written, or that does not hold what it
 * must, is told as a file failure, which stops LP Ranger.
 */

const fs = require("fs");
const path = require("path");
const { getAddress } = require("ethers");
const { tellFileProblem } = require("../lib/file-problem");
const {
  WAITING_FILE_PREFIX,
  LEDGER_FILE_SUFFIX,
  isWaitingFileOwner,
  walletOfWaitingFile,
} = require("../lib/lp-position-accounting-ledger-names");
const {
  ledgersDir,
  readCheckedFile,
} = require("../lib/lp-position-accounting-ledger-files");
const {
  LEDGER_SCHEMA_VERSION,
  waitingContentProblems,
} = require("../lib/lp-position-accounting-ledger-schema");
const { writeCheckedFile } = require("./lp-position-accounting-ledger-writes");

/**
 * The name of a wallet's file of deposits that wait. The start-up check
 * reads the chain and the wallet back from it by the same rule
 * (`isWaitingFileOwner`, `walletOfWaitingFile`,
 * src/lib/lp-position-accounting-ledger-names.js).
 *
 * @param {string} blockchain  The chain's name.
 * @param {string} wallet  The wallet's address, as its positions' keys
 *   hold it.
 * @returns {string}
 * @throws {Error} When either is not what a position's key holds.
 */
function waitingFileName(blockchain, wallet) {
  if (!isWaitingFileOwner(blockchain, wallet))
    throw new Error(
      `A wallet's file of deposits that wait is named for a chain and a wallet's address; ${JSON.stringify(blockchain)} and ${JSON.stringify(wallet)} are not those`,
    );
  return `${WAITING_FILE_PREFIX}${blockchain}-${wallet}${LEDGER_FILE_SUFFIX}`;
}

/**
 * Where a wallet's file of deposits that wait is.
 *
 * @param {string} blockchain  The chain's name.
 * @param {string} wallet  The wallet's address, as its positions' keys
 *   hold it.
 * @param {string} [dir]  The ledgers' folder; the install's unless a test
 *   names another.
 * @returns {string}
 * @throws {Error} When either is not what a position's key holds.
 */
function waitingPath(blockchain, wallet, dir = ledgersDir()) {
  return path.join(dir, waitingFileName(blockchain, wallet));
}

/**
 * A wallet's deposits that wait, and its balances, as its file holds
 * them.
 *
 * @param {number} lastBlock  The last block they are built to.
 * @param {object[]} [deposits]  Each deposit that waits, oldest first.
 * @param {Object<string, string>} [balances]  The wallet's balance of each
 *   coin at `lastBlock`, by the coin's address, in digits.
 * @returns {{schemaVersion: number, lastBlock: number,
 *   balances: Object<string, string>, deposits: object[]}}
 */
function waitingDeposits(lastBlock, deposits = [], balances = {}) {
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    lastBlock,
    balances,
    deposits,
  };
}

/**
 * The wallets that have a file of deposits that wait, each by its chain
 * and its address.
 *
 * @param {string} [dir]  The ledgers' folder; the install's unless a test
 *   names another.
 * @returns {Array<{blockchain: string, wallet: string}>}
 */
function waitingWallets(dir = ledgersDir()) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    if (err.code !== "ENOENT")
      tellFileProblem({ doing: "read", file: dir, err });
    return [];
  }
  return names.map(walletOfWaitingFile).filter((named) => named !== null);
}

/**
 * A wallet's deposits that wait, or null when it has no such file yet.
 * A file that is there and cannot be read, or does not hold what it
 * must, is told as a file failure and answers null.
 *
 * @param {string} blockchain  The chain's name.
 * @param {string} wallet  The wallet's address.
 * @param {string} [dir]  The ledgers' folder.
 * @returns {{schemaVersion: number, lastBlock: number,
 *   deposits: object[]}|null}
 */
function readWaitingDeposits(blockchain, wallet, dir = ledgersDir()) {
  return readCheckedFile(
    waitingPath(blockchain, wallet, dir),
    waitingContentProblems,
  );
}

/**
 * Replace a wallet's file of deposits that wait, whole. What does not
 * pass its check is not written: it is told as a file failure, and the
 * file stays as it was.
 *
 * @param {string} blockchain  The chain's name.
 * @param {string} wallet  The wallet's address.
 * @param {{schemaVersion: number, lastBlock: number, deposits: object[]}}
 *   waiting  From `waitingDeposits`.
 * @param {string} [dir]  The ledgers' folder.
 * @returns {boolean}  Whether it was written.
 */
function writeWaitingDeposits(blockchain, wallet, waiting, dir = ledgersDir()) {
  return writeCheckedFile(
    waitingPath(blockchain, wallet, dir),
    waiting,
    waitingContentProblems,
  );
}

/**
 * The wallet's balances its file saved, and the block they are at: what a
 * poll compares with the balances it reads, to tell whether anything has
 * moved the coins since the ledgers' last block.
 *
 * @param {string} blockchain  The chain's name.
 * @param {string} wallet  The wallet's address, in any case.
 * @param {string} [dir]  The ledgers' folder; the install's unless a test
 *   names another.
 * @returns {{lastBlock: number, balances: Map<string, bigint>}|null}  The
 *   balances by the coin's address, lower-cased; null while the wallet has
 *   no such file.
 */
function savedBalances(blockchain, wallet, dir = ledgersDir()) {
  const file = readWaitingDeposits(blockchain, getAddress(wallet), dir);
  if (file === null) return null;
  const balances = new Map();
  for (const [coin, amount] of Object.entries(file.balances))
    balances.set(coin.toLowerCase(), BigInt(amount));
  return { lastBlock: file.lastBlock, balances };
}

module.exports = {
  waitingFileName,
  waitingPath,
  waitingDeposits,
  waitingWallets,
  readWaitingDeposits,
  writeWaitingDeposits,
  savedBalances,
};
