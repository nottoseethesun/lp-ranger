"use strict";

/**
 * @file src/lib/lp-position-accounting-ledger-files.js
 * @module lp-position-accounting-ledger-files
 * @description
 * The LP Position Accounting Ledgers' files: where they are, the check of
 * every file in their folder, and the reads and the delete that more than
 * the bot makes.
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
 * The module is shared because more than the bot comes through here. The
 * start-up check of the server and of the headless bot lists every
 * problem with every file in the folder and refuses to start on any
 * (`ledgerProblems`, src/lib/settings-check.js), and the settings
 * diagnostic in util/ gives the same verdict without starting. The
 * per-pool cache tool in util/ reads the ledgers and deletes a pool's
 * (util/cache/clean-pool-cache-ledgers.js). The bot reads and deletes
 * them too, as its scans build them.
 *
 * What only the bot does is in the bot's own modules: it alone writes and
 * renames a ledger (src/bot/lp-position-accounting-ledger-writes.js), and
 * it alone keeps each wallet's file of deposits that wait
 * (src/bot/lp-position-accounting-waiting-deposits.js). They read and
 * delete through the two helpers here (`readCheckedFile`, `deleteFile`),
 * so every file in the folder fails the same way.
 *
 * What is read is held to the file's schema
 * (src/lib/lp-position-accounting-ledger-schema.js). A file that cannot
 * be read or deleted, or that does not hold what it must, is told as
 * every file failure is (src/lib/file-problem.js), which stops LP Ranger:
 * its figures are worked out from the ledgers, and a figure from a
 * damaged one would be wrong with nothing to show it.
 *
 * Under `node --test` the scan cache folder is the test process's own
 * (src/lib/scan-cache-dir.js), so no test reads or writes the operator's
 * ledgers.
 */

const fs = require("fs");
const path = require("path");
const { scanCacheDir } = require("./scan-cache-dir");
const { tellFileProblem } = require("./file-problem");
const {
  LEDGERS_FOLDER,
  LEDGER_FILE_SHAPE,
  WAITING_FILE_SHAPE,
  ledgerFileName,
  positionKeyOfLedgerFile,
  walletOfWaitingFile,
} = require("./lp-position-accounting-ledger-names");
const {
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
 * A path as the operator would find it: from the install's folder.
 *
 * @param {string} p  The path.
 * @returns {string}
 */
function shownPath(p) {
  return path.relative(process.cwd(), p) || p;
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
  const shown = shownPath(file);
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
    return [`${shownPath(dir)} cannot be read: ${err.message}`];
  }
  const problems = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const file = path.join(dir, entry.name);
    if (entry.isFile()) problems.push(..._fileProblems(file));
    else
      problems.push(
        `${shownPath(file)} is not a file: the ledgers' folder holds the positions' ledgers and the wallets' deposits that wait, each a file, and nothing else`,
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
 * What a file in the ledgers' folder holds, held to its check; null when
 * the file is not there. A file that is there and cannot be read, or does
 * not hold what it must, is told as a file failure and answers null.
 *
 * @param {string} file  The file's path.
 * @param {(file: string, value: *) => string[]} problemsOf  Its check.
 * @returns {object|null}
 */
function readCheckedFile(file, problemsOf) {
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    tellFileProblem({ doing: "read", file, err });
    return null;
  }
  const problems = problemsOf(shownPath(file), value);
  if (problems.length === 0) return value;
  tellFileProblem({
    doing: "read",
    file,
    err: { message: problems.join("; "), invalidContent: true },
  });
  return null;
}

/**
 * Delete a file in the ledgers' folder. One that is not there has nothing
 * to delete.
 *
 * @param {string} file  The file's path.
 * @returns {boolean}  Whether a file was deleted.
 */
function deleteFile(file) {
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
  return readCheckedFile(ledgerPath(positionKey, dir), ledgerContentProblems);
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
  return deleteFile(ledgerPath(positionKey, dir));
}

module.exports = {
  ledgersDir,
  ledgerPath,
  shownPath,
  ledgerProblems,
  ledgerKeys,
  readCheckedFile,
  deleteFile,
  readLedger,
  deleteLedger,
};
