"use strict";

/**
 * @file test/lp-position-accounting-ledger-scripts.test.js
 * @description What each npm command that deletes the install's data, or
 *   sets it aside, does with the LP Position Accounting Ledgers.
 *
 *   The ledgers are worked out from the blockchain and kept in a folder
 *   of their own inside the scan-cache folder
 *   (src/lib/lp-position-accounting-ledger-names.js). The commands that
 *   handle that folder take a folder's files and not its subfolders, so
 *   each has to name the ledgers' folder itself:
 *
 *   - `npm run clear-blockchain-scan-cache`, `npm run clean`,
 *     `npm run dev-clean` and `npm run delete-all-caches-and-logs` delete
 *     the scan caches through one function (`clearScanCache`,
 *     scripts/clear-blockchain-scan-cache.js; test/clean-script.test.js
 *     shows `clean` hands the caches to it), which deletes the ledgers
 *     with them;
 *   - `npm run wipe-settings` and `npm run check` set the operator's data
 *     aside around a test run and put it back, the ledgers included.
 *
 *   `clearScanCache` deletes here, in a folder of the test's own. The
 *   other commands act on the install as they load, so their source is
 *   read and none is run.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const {
  LEDGERS_FOLDER,
  ledgerFileName,
} = require("../src/lib/lp-position-accounting-ledger-names");
const { clearScanCache } = require("../scripts/clear-blockchain-scan-cache");
const { DEV_PRESERVE } = require("../scripts/clean");

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const LEDGER_A = ledgerFileName(`pulsechain-${WALLET}-${MANAGER}-157149`);
const LEDGER_B = ledgerFileName(`pulsechain-${WALLET}-${MANAGER}-200001`);

/**
 * A scan-cache folder of the test's own: one cache a scan builds, the
 * three caches dev-clean keeps, and two ledgers in their folder.
 * @returns {{dir: string, ledgers: string}}
 */
function scanCache() {
  const dir = makeTestTempFolder("ledger-scripts");
  for (const name of ["event-cache-pool.json", ...DEV_PRESERVE])
    fs.writeFileSync(path.join(dir, name), "{}");
  const ledgers = path.join(dir, LEDGERS_FOLDER);
  fs.mkdirSync(ledgers);
  for (const name of [LEDGER_A, LEDGER_B])
    fs.writeFileSync(path.join(ledgers, name), "{}");
  return { dir, ledgers };
}

/** The source of a script, its comments removed. */
const source = (name) =>
  fs
    .readFileSync(path.join(__dirname, "..", "scripts", name), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("clearing the scan caches", () => {
  it("deletes every ledger with them, and the ledgers' folder with its last file", () => {
    const { dir, ledgers } = scanCache();
    const r = clearScanCache({ dir });
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.equal(r.removed, 6);
    assert.ok(r.files.includes(path.join(ledgers, LEDGER_A)));
    assert.ok(r.files.includes(path.join(ledgers, LEDGER_B)));
  });

  it("keeps the three caches dev-clean keeps, and no ledger", () => {
    const { dir } = scanCache();
    const r = clearScanCache({
      dir,
      // A ledger is never one of the files kept, even when named.
      preserve: [...DEV_PRESERVE, LEDGER_A],
    });
    assert.deepEqual(fs.readdirSync(dir).sort(), [...DEV_PRESERVE].sort());
    assert.deepEqual(r.kept.sort(), [...DEV_PRESERVE].sort());
    assert.equal(r.removed, 3);
  });

  it("lists the ledgers in a dry run, and deletes nothing", () => {
    const { dir, ledgers } = scanCache();
    const r = clearScanCache({ dir, dryRun: true });
    assert.equal(r.removed, 0);
    assert.equal(r.files.length, 6);
    assert.ok(r.files.includes(path.join(ledgers, LEDGER_A)));
    assert.equal(r.bytes, 12, "each file's size is counted, the ledgers' too");
    assert.deepEqual(fs.readdirSync(ledgers).sort(), [LEDGER_A, LEDGER_B]);
    assert.equal(fs.readdirSync(dir).length, 5);
  });

  it("leaves in the ledgers' folder what is no file of it", () => {
    const { dir, ledgers } = scanCache();
    // What a write cut short leaves beside a ledger: a folder.
    fs.mkdirSync(path.join(ledgers, `.${LEDGER_A}-Ab12Cd`));
    clearScanCache({ dir });
    assert.deepEqual(fs.readdirSync(dir), [LEDGERS_FOLDER]);
    assert.deepEqual(fs.readdirSync(ledgers), [`.${LEDGER_A}-Ab12Cd`]);
  });

  it("clears an install that has no ledgers' folder yet", () => {
    const { dir, ledgers } = scanCache();
    fs.rmSync(ledgers, { recursive: true });
    const r = clearScanCache({ dir });
    assert.equal(r.removed, 4);
    assert.deepEqual(fs.readdirSync(dir), []);
  });
});

describe("setting the operator's data aside", () => {
  it("npm run wipe-settings takes the ledgers' folder, by the name the app keeps it under", () => {
    const src = source("wipe-settings.js");
    assert.match(
      src,
      /LEDGERS_FOLDER,?\s*\} = require\("\.\.\/src\/lib\/lp-position-accounting-ledger-names"\)/,
    );
    assert.match(
      src,
      /_OPERATOR_STATE_DIRS = \[[^\]]*path\.join\("app-data", "scan-cache", LEDGERS_FOLDER\)[^\]]*\]/,
    );
  });

  it("npm run restore-settings puts back the files of a folder inside a folder", () => {
    // It walks the whole backup, so the ledgers return to their folder.
    assert.match(
      source("restore-settings.js"),
      /if \(entry\.isDirectory\(\)\) out\.push\(\.\.\.walkFiles\(full\)\);/,
    );
  });

  it("npm run check sets the ledgers' folder aside around the tests, and puts it back", () => {
    const src = source("check.js");
    assert.match(
      src,
      /LEDGERS_FOLDER,?\s*\} = require\("\.\.\/src\/lib\/lp-position-accounting-ledger-names"\)/,
    );
    assert.match(
      src,
      /_LEDGERS_DIR = path\.join\(_SCAN_CACHE_DIR, LEDGERS_FOLDER\)/,
    );
    assert.match(src, /_OPERATOR_STATE_DIRS = \[[^\]]*_LEDGERS_DIR[^\]]*\]/);
    // One list serves the copy, the wipe and the restore.
    for (const fn of [
      "backupProdFiles",
      "wipeRuntimeFiles",
      "restoreProdFiles",
    ]) {
      const at = src.indexOf(`function ${fn}(`);
      assert.ok(at > -1, `${fn} is there`);
      assert.match(
        src.slice(at, at + 400),
        /for \(const dir of _OPERATOR_STATE_DIRS\)/,
        `${fn} goes through every folder set aside`,
      );
    }
  });

  it("npm run check makes no folder in the install that it did not have", () => {
    /*-
     *  The ledgers' folder is made by the first scan. A folder the
     *  install lacks gets no copy, so the restore, which makes each
     *  folder it has a copy of, makes none.
     */
    const src = source("check.js");
    const body = src.slice(src.indexOf("function backupProdFiles("));
    const skip = body.indexOf("if (!fs.existsSync(dir)) continue;");
    const copy = body.indexOf("fs.mkdirSync(path.join(backup, dir)");
    assert.ok(skip > -1 && copy > -1, "both steps are there");
    assert.ok(skip < copy, "a missing folder is passed over before its copy");
  });
});
