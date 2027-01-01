"use strict";

/**
 * @file util/end-user/blockchain-scan-cache-transfer/transfer.js
 * @module transfer
 * @description
 * The transfer's work on an installation's files. An export reads what
 * `npm run clear-blockchain-scan-cache` would remove, and writes it as one
 * transfer file (./transfer-file.js) in the tool's own folder. An import
 * first works out what it would clear and what it would overwrite, for
 * the questions the operator answers before anything changes
 * (./index.js); then it clears, as that command does, and writes the
 * transfer file's contents in place of what it cleared.
 *
 * What the clear removes is the command's own answer, never a list kept
 * here: `clearScanCache` names the scan cache folder's files, the
 * LP Position Accounting Ledgers included, and `clearScanDerivedConfig`
 * removes each position's chain-derived records, after its load has
 * copied the records file to `position-records.backup.json`
 * (scripts/clear-blockchain-scan-cache.js). The records the transfer
 * carries beyond those, which a scan builds and the clear leaves
 * (`compoundHistory`), are what an import finds in the way when this
 * installation holds them with other values.
 *
 * Every folder comes from the caller, so a test works in folders of its
 * own. Each file is written whole (`writeWhole`, ../_helpers.js), so a
 * stop part way leaves no file cut short.
 */

const fs = require("fs");
const path = require("path");
const { writeWhole, timeStamp } = require("../_helpers");
const {
  clearScanCache,
  clearScanDerivedConfig,
} = require("../../../scripts/clear-blockchain-scan-cache");
const {
  CHAIN_DERIVED_POSITION_KEYS,
} = require("../../../src/lib/bot-config-keys");
const {
  readPositionRecords,
  writePositionRecords,
} = require("../../../src/lib/util/position-records");
const { isPlainObject } = require("../../../src/lib/plain-object");
const {
  packTransferFile,
  carriedRecords,
  isCachePath,
} = require("./transfer-file");

/** The tool's own folder in an installation, where an export is written. */
const TOOL_FOLDER = path.join(
  "app-data",
  "util",
  "blockchain-scan-cache-transfer",
);

/**
 * A transfer file's name: the commit that wrote it and when, to the
 * second, in UTC, so two exports never share one.
 *
 * @param {{commit: string}} madeBy
 * @param {Date} now
 * @returns {string}
 */
function transferFileName(madeBy, now) {
  return `blockchain-scan-cache-${madeBy.commit}-${timeStamp(now)}.json.gz`;
}

/**
 * The scan cache folder's files a transfer carries: each file
 * `clearScanCache` would remove, by its path in the folder, whose path an
 * import takes (`isCachePath`). One LP Ranger never wrote stays out, such
 * as the `.DS_Store` a Mac leaves in a folder it has shown: an import
 * refuses a whole transfer file over a path it does not take. The settings
 * and caches transfer tool reads the folder with it too
 * (../settings-and-caches-transfer/).
 *
 * @param {string} scanDir  The scan cache folder.
 * @returns {{path: string, bytes: Buffer}[]}
 */
function readCacheFiles(scanDir) {
  return clearScanCache({ dryRun: true, dir: scanDir })
    .files.map((abs) => ({
      path: path.relative(scanDir, abs).split(path.sep).join("/"),
      abs,
    }))
    .filter((f) => isCachePath(f.path))
    .map((f) => ({ path: f.path, bytes: fs.readFileSync(f.abs) }));
}

/**
 * What an export carries from an installation: its scan cache folder's
 * files and each position's records a scan builds.
 *
 * @param {object} places
 * @param {string} places.scanDir  The scan cache folder.
 * @param {string} [places.configDir]  bot-config.json's folder, which
 *   holds the records file beside it; omitted, the installation's own.
 * @returns {{files: {path: string, bytes: Buffer}[],
 *   records: Record<string, object>}}
 */
function readScanCache({ scanDir, configDir }) {
  return {
    files: readCacheFiles(scanDir),
    records: carriedRecords(readPositionRecords(configDir)),
  };
}

/**
 * Export an installation's blockchain scan cache as one transfer file in
 * the tool's own folder.
 *
 * @param {object} o
 * @param {string} o.root  The installation's folder.
 * @param {string} o.scanDir  Its scan cache folder.
 * @param {string} [o.configDir]  As for `readScanCache`.
 * @param {{commit: string, tag: (string|null)}} o.madeBy  Its version.
 * @param {Date} o.now
 * @returns {{file: string, files: number, positions: number,
 *   bytes: number}|null}  What was written; null when there was nothing to
 *   export, and nothing was written.
 */
function exportScanCache({ root, scanDir, configDir, madeBy, now }) {
  const { files, records } = readScanCache({ scanDir, configDir });
  const positions = Object.keys(records).length;
  if (files.length === 0 && positions === 0) return null;
  const bytes = packTransferFile({
    madeBy,
    madeAt: now.toISOString(),
    files,
    records,
  });
  const file = path.join(root, TOOL_FOLDER, transferFileName(madeBy, now));
  writeWhole(file, bytes);
  return { file, files: files.length, positions, bytes: bytes.length };
}

/**
 * The records an import would overwrite: each record the transfer carries
 * of a kind the clear leaves, which this installation holds for the same
 * position with another value.
 *
 * @param {Record<string, object>} incoming  The transfer file's records.
 * @param {Record<string, object>} current  This installation's.
 * @returns {{key: string, record: string}[]}
 */
function _inTheWay(incoming, current) {
  const found = [];
  for (const [key, rec] of Object.entries(incoming)) {
    const here = current[key];
    if (!isPlainObject(here)) continue;
    for (const record of Object.keys(rec)) {
      if (CHAIN_DERIVED_POSITION_KEYS.includes(record)) continue;
      if (here[record] === undefined) continue;
      if (JSON.stringify(here[record]) !== JSON.stringify(rec[record]))
        found.push({ key, record });
    }
  }
  return found;
}

/**
 * What an import would do to an installation, worked out without
 * changing anything: what it would clear, as
 * `npm run clear-blockchain-scan-cache` does, and what it would overwrite.
 *
 * @param {object} o
 * @param {{records: Record<string, object>}} o.transfer  The transfer
 *   file's checked contents (`readTransferContents`).
 * @param {string} o.scanDir  The installation's scan cache folder.
 * @param {string} [o.configDir]  As for `readScanCache`.
 * @returns {{clears: {files: number, bytes: number, positions: number},
 *   inTheWay: {key: string, record: string}[], records: number}}
 *   `positions` counts the positions with a chain-derived record to
 *   remove; `records`, the positions with any record, which the clear's
 *   load copies to `position-records.backup.json` first.
 */
function planImport({ transfer, scanDir, configDir }) {
  const cleared = clearScanCache({ dryRun: true, dir: scanDir });
  const current = readPositionRecords(configDir);
  const positions = Object.values(current).filter(
    (rec) =>
      isPlainObject(rec) &&
      CHAIN_DERIVED_POSITION_KEYS.some((k) => rec[k] !== undefined),
  ).length;
  return {
    clears: { files: cleared.files.length, bytes: cleared.bytes, positions },
    inTheWay: _inTheWay(transfer.records, current),
    records: Object.keys(current).length,
  };
}

/**
 * Import a transfer file's contents: clear the installation's blockchain
 * scan cache, as `npm run clear-blockchain-scan-cache` does, then write
 * each cache file in the scan cache folder and each position's records
 * into the records file, over any record in the way.
 *
 * @param {object} o
 * @param {{files: {path: string, bytes: Buffer}[],
 *   records: Record<string, object>}} o.transfer  The checked contents.
 * @param {string} o.scanDir  The installation's scan cache folder.
 * @param {string} [o.configDir]  As for `readScanCache`.
 * @returns {{files: number, positions: number}}  What was written.
 */
function applyImport({ transfer, scanDir, configDir }) {
  clearScanCache({ dir: scanDir });
  clearScanDerivedConfig({ dir: configDir });
  for (const f of transfer.files)
    writeWhole(path.join(scanDir, ...f.path.split("/")), f.bytes);
  const positions = Object.keys(transfer.records).length;
  if (positions > 0) {
    const records = readPositionRecords(configDir);
    for (const [key, rec] of Object.entries(transfer.records))
      records[key] = {
        ...(isPlainObject(records[key]) ? records[key] : {}),
        ...rec,
      };
    writePositionRecords(records, configDir);
  }
  return { files: transfer.files.length, positions };
}

module.exports = {
  TOOL_FOLDER,
  transferFileName,
  readCacheFiles,
  readScanCache,
  exportScanCache,
  planImport,
  applyImport,
};
