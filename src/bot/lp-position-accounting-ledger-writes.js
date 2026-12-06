"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-writes.js
 * @module lp-position-accounting-ledger-writes
 * @description
 * The writes of an LP Position Accounting Ledger's file, which only the
 * bot makes: a ledger written whole, a ledger renamed, and a ledger marked
 * to be built again.
 *
 * Where the files are, the check of each and the reads that the start-up
 * check and the tools in util/ make too are shared
 * (src/lib/lp-position-accounting-ledger-files.js). Nothing but the bot
 * writes a ledger: the build, the first step of a scan pass's Lifetime
 * scan, writes each one (src/bot/lp-position-accounting-ledger-build.js),
 * the step that moves a position to its new NFT's key renames its ledger
 * (src/bot/position-states.js), and Reload Current Position marks it to be
 * built again (src/bot/reload-position.js).
 *
 * A write replaces the file whole through the one writer every such file
 * uses (`replaceJsonFile`, src/lib/shared-json-file.js): the text goes
 * into a new folder beside the file and is renamed over it, so a write
 * cut short leaves the file as it was, never half written. A rebalance
 * gives a position a new NFT and so a new key; its ledger follows by a
 * rename, which the file system does in one step.
 *
 * What is written is held to the file's schema first
 * (src/lib/lp-position-accounting-ledger-schema.js). A file that cannot
 * be written or renamed, or a value that does not hold what it must, is
 * told as every file failure is (src/lib/file-problem.js), which stops LP
 * Ranger.
 */

const fs = require("fs");
const { replaceJsonFile } = require("../lib/shared-json-file");
const { tellFileProblem } = require("../lib/file-problem");
const {
  ledgersDir,
  ledgerPath,
  shownPath,
  readLedger,
} = require("../lib/lp-position-accounting-ledger-files");
const {
  LEDGER_SCHEMA_VERSION,
  ledgerContentProblems,
} = require("../lib/lp-position-accounting-ledger-schema");

/**
 * A ledger with no entries, built to a block, for a position in a pool.
 *
 * @param {number} lastBlock  The last block it is built to.
 * @param {{address: string, token0: string, token1: string, fee: number}}
 *   pool  The position's pool.
 * @returns {{schemaVersion: number, lastBlock: number, pool: object,
 *   entries: object[]}}
 */
function emptyLedger(lastBlock, pool) {
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    lastBlock,
    pool: { ...pool },
    entries: [],
  };
}

/**
 * Replace a file in the ledgers' folder with a value, whole, once the
 * value passes its check. A value that fails is not written: it is told
 * as a file failure, and the file stays as it was.
 *
 * @param {string} file  The file's path.
 * @param {object} value  What to write.
 * @param {(file: string, value: *) => string[]} problemsOf  Its check.
 * @returns {boolean}  Whether it was written.
 */
function writeCheckedFile(file, value, problemsOf) {
  const problems = problemsOf(shownPath(file), value);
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
 * Replace a position's ledger file with a ledger, whole. A ledger that
 * does not hold what a ledger holds is not written: it is told as a file
 * failure, and the file stays as it was.
 *
 * @param {string} positionKey  The position's key.
 * @param {{schemaVersion: number, lastBlock: number, entries: object[]}}
 *   ledger  The ledger.
 * @param {string} [dir]  The ledgers' folder; the install's unless a test
 *   names another.
 * @returns {boolean}  Whether it was written.
 */
function writeLedger(positionKey, ledger, dir = ledgersDir()) {
  return writeCheckedFile(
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
 * Mark a position's ledger to be built again from the blockchain
 * (`rebuildRequested`): a request, so nothing is cleared first. The next
 * build that covers the position builds the wallet's ledgers again from
 * the first mint, and writes this one whole and unmarked. Read and written
 * in one step, so a build's check of the files before it writes sees the
 * mark or does not, never half of it. A position with no ledger has
 * nothing to mark.
 *
 * @param {string} positionKey  The position's key.
 * @param {string} [dir]  The ledgers' folder; the install's unless a test
 *   names another.
 * @returns {boolean}  Whether a ledger was marked.
 */
function markLedger(positionKey, dir = ledgersDir()) {
  const ledger = readLedger(positionKey, dir);
  if (ledger === null) return false;
  return writeLedger(positionKey, { ...ledger, rebuildRequested: true }, dir);
}

module.exports = {
  emptyLedger,
  writeCheckedFile,
  writeLedger,
  renameLedger,
  markLedger,
};
