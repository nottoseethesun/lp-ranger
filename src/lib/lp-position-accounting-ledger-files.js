"use strict";

/**
 * @file src/lib/lp-position-accounting-ledger-files.js
 * @module lp-position-accounting-ledger-files
 * @description
 * The LP Position Accounting Ledgers' files: where they are, and every
 * read, write, rename and delete of one.
 *
 * Each managed position's ledger is a JSON file of its own, named for the
 * position (src/lib/lp-position-accounting-ledger-names.js), in a folder
 * of its own inside the scan cache folder, since a ledger is worked out
 * from the blockchain. Beside the ledgers, each wallet has one more file:
 * the deposits that wait, which no position has used yet and so are in no
 * ledger.
 *
 * ```text
 * app-data/scan-cache/lp-position-accounting-ledgers/
 *   lp-position-accounting-ledger_<chain>-<wallet>-<contract>-<tokenId>.json
 *   lp-position-accounting-waiting-deposits_<chain>-<wallet>.json
 * ```
 *
 * Three programs come through here, which is why the module is shared.
 * The start-up check of the server and of the headless bot lists every
 * problem with every file in the folder and refuses to start on any
 * (`ledgerProblems`, src/lib/settings-check.js), and the settings
 * diagnostic in util/ gives the same verdict without starting. The bot
 * reads, writes, renames and deletes the files as its scans build them.
 *
 * A write replaces the file whole through the one writer every such file
 * uses (`replaceJsonFile`, src/lib/shared-json-file.js): the text goes
 * into a new folder beside the file and is renamed over it, so a write
 * cut short leaves the file as it was, never half written. A rebalance
 * gives a position a new NFT and so a new key; its ledger follows by a
 * rename, which the file system does in one step.
 *
 * What is read and what is written are both held to the file's schema
 * (src/lib/lp-position-accounting-ledger-schema.js). A file that cannot
 * be read, written, renamed or deleted, or that does not hold what it
 * must, is told as every file failure is (src/lib/file-problem.js), which
 * stops LP Ranger: its figures are worked out from the ledgers, and a
 * figure from a damaged one would be wrong with nothing to show it.
 *
 * Under `node --test` the scan cache folder is the test process's own
 * (src/lib/scan-cache-dir.js), so no test reads or writes the operator's
 * ledgers.
 */

const fs = require("fs");
const path = require("path");
const { scanCacheDir } = require("./scan-cache-dir");
const { replaceJsonFile } = require("./shared-json-file");
const { tellFileProblem } = require("./file-problem");
const {
  LEDGERS_FOLDER,
  LEDGER_FILE_SHAPE,
  WAITING_FILE_SHAPE,
  ledgerFileName,
  positionKeyOfLedgerFile,
  waitingFileName,
  walletOfWaitingFile,
} = require("./lp-position-accounting-ledger-names");
const {
  LEDGER_SCHEMA_VERSION,
  ledgerContentProblems,
  waitingContentProblems,
} = require("./lp-position-accounting-ledger-schema");

/**
 * The folder the ledgers are kept in.
 * @returns {string}
 */
function ledgersDir() {
  return path.join(scanCacheDir(), LEDGERS_FOLDER);
}

/**
 * Where a position's ledger file is.
 *
 * @param {string} positionKey  The position's key.
 * @param {string} [dir]  The ledgers' folder; the install's unless a test
 *   or a tool names another.
 * @returns {string}
 * @throws {Error} When that is not a position's key.
 */
function ledgerPath(positionKey, dir = ledgersDir()) {
  return path.join(dir, ledgerFileName(positionKey));
}

/**
 * Where a wallet's file of deposits that wait is.
 *
 * @param {string} blockchain  The chain's name.
 * @param {string} wallet  The wallet's address, as its positions' keys
 *   hold it.
 * @param {string} [dir]  The ledgers' folder.
 * @returns {string}
 * @throws {Error} When either is not what a position's key holds.
 */
function waitingPath(blockchain, wallet, dir = ledgersDir()) {
  return path.join(dir, waitingFileName(blockchain, wallet));
}

/** A path as the operator would find it: from the install's folder. */
const _shown = (p) => path.relative(process.cwd(), p) || p;

/**
 * A ledger with no entries, built to a block.
 *
 * @param {number} lastBlock  The last block it is built to.
 * @returns {{schemaVersion: number, lastBlock: number, entries: object[]}}
 */
function emptyLedger(lastBlock) {
  return { schemaVersion: LEDGER_SCHEMA_VERSION, lastBlock, entries: [] };
}

/**
 * A wallet's deposits that wait, as its file holds them.
 *
 * @param {number} lastBlock  The last block they are built to.
 * @param {object[]} [deposits]  Each deposit that waits, oldest first.
 * @returns {{schemaVersion: number, lastBlock: number, deposits: object[]}}
 */
function waitingDeposits(lastBlock, deposits = []) {
  return { schemaVersion: LEDGER_SCHEMA_VERSION, lastBlock, deposits };
}

/**
 * The check a file in the ledgers' folder is held to, by its name: a
 * ledger's, a wallet's waiting deposits', or none for any other name.
 *
 * @param {string} name  The file's name, with no folder.
 * @returns {((file: string, value: *) => string[])|null}
 */
function _checkFor(name) {
  if (positionKeyOfLedgerFile(name) !== null) return ledgerContentProblems;
  if (walletOfWaitingFile(name) !== null) return waitingContentProblems;
  return null;
}

/**
 * Every problem with one file in the ledgers' folder: its name, its JSON,
 * and what it holds.
 *
 * @param {string} file  The file's path.
 * @returns {string[]}  Empty for a file that holds what it must.
 */
function _fileProblems(file) {
  const shown = _shown(file);
  const check = _checkFor(path.basename(file));
  if (check === null)
    return [
      `${shown} is neither an LP Position Accounting Ledger nor a wallet's deposits that wait: a ledger's file is named ${LEDGER_FILE_SHAPE}, and a wallet's deposits that wait ${WAITING_FILE_SHAPE}`,
    ];
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    const why =
      err.name === "SyntaxError" ? "is not valid JSON" : "cannot be read";
    return [`${shown} ${why}: ${err.message}`];
  }
  return check(shown, value);
}

/**
 * Every problem with every file in the ledgers' folder, each worded in
 * full: the file, the entry's place, the field, what it must be and what
 * it is. No folder yet is no problem: the first scan makes it.
 *
 * A folder whose name begins with a dot is passed over: the writer makes
 * one beside a file for the moment of a write, and a process killed in
 * that moment leaves it.
 *
 * @param {string} [dir]  The ledgers' folder; the install's unless a test
 *   or a tool names another.
 * @returns {string[]}  Empty when every file holds what it must.
 */
function ledgerProblems(dir = ledgersDir()) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") return [];
    return [`${_shown(dir)} cannot be read: ${err.message}`];
  }
  const problems = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const file = path.join(dir, entry.name);
    if (entry.isFile()) problems.push(..._fileProblems(file));
    else
      problems.push(
        `${_shown(file)} is not an LP Position Accounting Ledger: the folder holds ledger files and nothing else`,
      );
  }
  return problems;
}

/**
 * The positions that have a ledger, by their keys.
 *
 * @param {string} [dir]  The ledgers' folder.
 * @returns {string[]}
 */
function ledgerKeys(dir = ledgersDir()) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    if (err.code !== "ENOENT")
      tellFileProblem({ doing: "read", file: dir, err });
    return [];
  }
  return names.map(positionKeyOfLedgerFile).filter((key) => key !== null);
}

/**
 * The wallets that have a file of deposits that wait, each by its chain
 * and its address.
 *
 * @param {string} [dir]  The ledgers' folder.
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
 * What a file holds, held to its check; null when the file is not there.
 * A file that is there and cannot be read, or does not hold what it must,
 * is told as a file failure and answers null.
 *
 * @param {string} file  The file's path.
 * @param {(file: string, value: *) => string[]} problemsOf  Its check.
 * @returns {object|null}
 */
function _readChecked(file, problemsOf) {
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    tellFileProblem({ doing: "read", file, err });
    return null;
  }
  const problems = problemsOf(_shown(file), value);
  if (problems.length === 0) return value;
  tellFileProblem({
    doing: "read",
    file,
    err: { message: problems.join("; "), invalidContent: true },
  });
  return null;
}

/**
 * Replace a file with a value, whole, once the value passes its check. A
 * value that fails is not written: it is told as a file failure, and the
 * file stays as it was.
 *
 * @param {string} file  The file's path.
 * @param {object} value  What to write.
 * @param {(file: string, value: *) => string[]} problemsOf  Its check.
 * @returns {boolean}  Whether it was written.
 */
function _writeChecked(file, value, problemsOf) {
  const problems = problemsOf(_shown(file), value);
  if (problems.length > 0) {
    tellFileProblem({
      doing: "write to",
      file,
      err: { message: problems.join("; "), invalidContent: true },
    });
    return false;
  }
  try {
    replaceJsonFile(file, value);
  } catch (err) {
    tellFileProblem({ doing: "write to", file, err });
    return false;
  }
  return true;
}

/**
 * Delete a file. One that is not there has nothing to delete.
 *
 * @param {string} file  The file's path.
 * @returns {boolean}  Whether a file was deleted.
 */
function _delete(file) {
  try {
    fs.unlinkSync(file);
  } catch (err) {
    tellFileProblem({ doing: "delete", file, err });
    return false;
  }
  return true;
}

/**
 * A position's ledger, or null when it has none yet.
 *
 * A ledger that is there and cannot be read, or does not hold what a
 * ledger holds, is told as a file failure and answers null.
 *
 * @param {string} positionKey  The position's key.
 * @param {string} [dir]  The ledgers' folder.
 * @returns {{schemaVersion: number, lastBlock: number,
 *   entries: object[]}|null}
 */
function readLedger(positionKey, dir = ledgersDir()) {
  return _readChecked(ledgerPath(positionKey, dir), ledgerContentProblems);
}

/**
 * Replace a position's ledger file with a ledger, whole. A ledger that
 * does not hold what a ledger holds is not written: it is told as a file
 * failure, and the file stays as it was.
 *
 * @param {string} positionKey  The position's key.
 * @param {{schemaVersion: number, lastBlock: number, entries: object[]}}
 *   ledger  The ledger.
 * @param {string} [dir]  The ledgers' folder.
 * @returns {boolean}  Whether it was written.
 */
function writeLedger(positionKey, ledger, dir = ledgersDir()) {
  return _writeChecked(
    ledgerPath(positionKey, dir),
    ledger,
    ledgerContentProblems,
  );
}

/**
 * Give a position's ledger its new name, when a rebalance has given the
 * position a new NFT and so a new key. A position with no ledger yet has
 * nothing to rename.
 *
 * @param {string} oldKey  The key the position had.
 * @param {string} newKey  The key it has now.
 * @param {string} [dir]  The ledgers' folder.
 * @returns {boolean}  Whether a ledger was renamed.
 */
function renameLedger(oldKey, newKey, dir = ledgersDir()) {
  const from = ledgerPath(oldKey, dir);
  const to = ledgerPath(newKey, dir);
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (err.code === "ENOENT") return false;
    tellFileProblem({
      doing: "write to",
      file: to,
      what: `${to}, the new name of ${from}`,
      err,
    });
    return false;
  }
  return true;
}

/**
 * Delete a position's ledger, for the scan that follows to build it
 * again. A position with no ledger has nothing to delete.
 *
 * @param {string} positionKey  The position's key.
 * @param {string} [dir]  The ledgers' folder.
 * @returns {boolean}  Whether a ledger was deleted.
 */
function deleteLedger(positionKey, dir = ledgersDir()) {
  return _delete(ledgerPath(positionKey, dir));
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
  return _readChecked(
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
  return _writeChecked(
    waitingPath(blockchain, wallet, dir),
    waiting,
    waitingContentProblems,
  );
}

/**
 * Delete a wallet's file of deposits that wait, for the scan that follows
 * to build it again with the wallet's ledgers.
 *
 * @param {string} blockchain  The chain's name.
 * @param {string} wallet  The wallet's address.
 * @param {string} [dir]  The ledgers' folder.
 * @returns {boolean}  Whether a file was deleted.
 */
function deleteWaitingDeposits(blockchain, wallet, dir = ledgersDir()) {
  return _delete(waitingPath(blockchain, wallet, dir));
}

module.exports = {
  ledgersDir,
  ledgerPath,
  waitingPath,
  emptyLedger,
  waitingDeposits,
  ledgerProblems,
  ledgerKeys,
  waitingWallets,
  readLedger,
  writeLedger,
  renameLedger,
  deleteLedger,
  readWaitingDeposits,
  writeWaitingDeposits,
  deleteWaitingDeposits,
};
