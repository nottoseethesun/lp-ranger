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
 * from the blockchain:
 *
 * ```text
 * app-data/scan-cache/lp-position-accounting-ledgers/
 *   lp-position-accounting-ledger_<chain>-<wallet>-<contract>-<tokenId>.json
 * ```
 *
 * Three programs come through here, which is why the module is shared.
 * The start-up check of the server and of the headless bot lists every
 * problem with every ledger in the folder and refuses to start on any
 * (`ledgerProblems`, src/lib/settings-check.js), and the settings
 * diagnostic in util/ gives the same verdict without starting. The bot
 * reads, writes, renames and deletes the ledgers as its scans build them.
 *
 * A write replaces the file whole through the one writer every such file
 * uses (`replaceJsonFile`, src/lib/shared-json-file.js): the text goes
 * into a new folder beside the file and is renamed over it, so a write
 * cut short leaves the ledger as it was, never half written. A rebalance
 * gives a position a new NFT and so a new key; its ledger follows by a
 * rename, which the file system does in one step.
 *
 * What is read and what is written are both held to the ledger's schema
 * (src/lib/lp-position-accounting-ledger-schema.js). A ledger that cannot
 * be read, written, renamed or deleted, or that does not hold what a
 * ledger holds, is told as every file failure is (src/lib/file-problem.js),
 * which stops LP Ranger: its figures are worked out from the ledgers, and
 * a figure from a damaged one would be wrong with nothing to show it.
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
  ledgerFileName,
  positionKeyOfLedgerFile,
} = require("./lp-position-accounting-ledger-names");
const {
  LEDGER_SCHEMA_VERSION,
  ledgerContentProblems,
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
 * Every problem with one file in the ledgers' folder: its name, its JSON,
 * and what it holds.
 *
 * @param {string} file  The file's path.
 * @returns {string[]}  Empty for a ledger.
 */
function _fileProblems(file) {
  const shown = _shown(file);
  if (positionKeyOfLedgerFile(path.basename(file)) === null)
    return [
      `${shown} is not an LP Position Accounting Ledger: a ledger's file is named ${LEDGER_FILE_SHAPE}`,
    ];
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    const why =
      err.name === "SyntaxError" ? "is not valid JSON" : "cannot be read";
    return [`${shown} ${why}: ${err.message}`];
  }
  return ledgerContentProblems(shown, value);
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
 * @returns {string[]}  Empty when every file is a ledger.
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
  const file = ledgerPath(positionKey, dir);
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    tellFileProblem({ doing: "read", file, err });
    return null;
  }
  const problems = ledgerContentProblems(_shown(file), value);
  if (problems.length === 0) return value;
  tellFileProblem({
    doing: "read",
    file,
    err: { message: problems.join("; "), invalidContent: true },
  });
  return null;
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
  const file = ledgerPath(positionKey, dir);
  const problems = ledgerContentProblems(_shown(file), ledger);
  if (problems.length > 0) {
    tellFileProblem({
      doing: "write to",
      file,
      err: { message: problems.join("; "), invalidContent: true },
    });
    return false;
  }
  try {
    replaceJsonFile(file, ledger);
  } catch (err) {
    tellFileProblem({ doing: "write to", file, err });
    return false;
  }
  return true;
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
  const file = ledgerPath(positionKey, dir);
  try {
    fs.unlinkSync(file);
  } catch (err) {
    tellFileProblem({ doing: "delete", file, err });
    return false;
  }
  return true;
}

module.exports = {
  ledgersDir,
  ledgerPath,
  emptyLedger,
  ledgerProblems,
  ledgerKeys,
  readLedger,
  writeLedger,
  renameLedger,
  deleteLedger,
};
