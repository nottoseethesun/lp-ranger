"use strict";

/**
 * @file util/end-user/blockchain-scan-cache-transfer/transfer-file.js
 * @module transferFile
 * @description
 * The transfer file: what the blockchain scan cache transfer tool writes
 * on one installation and reads on another, how it is packed, and the
 * checks it passes before anything in it is used.
 *
 * It holds what `npm run clear-blockchain-scan-cache` removes, as the
 * exporting installation had it: every file of its scan cache folder,
 * the LP Position Accounting Ledgers included, each with its path in the
 * folder, its bytes and their sha256; and each position's records that a
 * scan builds (`SCAN_BUILT_RECORD_KEYS`). It names the LP Ranger version
 * that wrote it, by commit, and when. It is JSON, gzipped with Node's own
 * zlib, whose check of the compressed bytes finds a file damaged on its
 * way between the installations.
 *
 * Reading it takes two steps, so the importing side can check the version
 * first (./index.js): `openTransferFile` finds that the file is one, and
 * gives what it says about itself; `readTransferContents` then checks its
 * contents. Each cache file's path must name a file of the scan cache
 * folder or of the ledgers' folder in it and nothing else, so no file of
 * the transfer can be written outside them, and its bytes must match their
 * sha256. The records must hold only records a scan builds, and pass the
 * check LP Ranger makes of its records file at startup
 * (`positionRecordsProblems`), so an import cannot leave the installation
 * unable to start.
 */

const zlib = require("zlib");
const crypto = require("crypto");
const {
  CHAIN_DERIVED_POSITION_KEYS,
  RECORD_POSITION_KEYS,
} = require("../../../src/lib/bot-config-keys");
const {
  positionRecordsProblems,
} = require("../../../src/lib/bot-config-checks");
const {
  LEDGERS_FOLDER,
} = require("../../../src/lib/lp-position-accounting-ledger-names");
const { isPlainObject } = require("../../../src/lib/plain-object");

/** What a transfer file says it is. */
const FILE_KIND = "lp-ranger-blockchain-scan-cache";

/**
 * The records the transfer carries: those a scan builds. They are the
 * chain-derived records the clear removes, of those LP Ranger keeps, and
 * `compoundHistory`, which a scan rebuilds whole and the clear leaves
 * (src/lib/bot-config-keys.js). Every other record is recorded live by
 * the running bot alone, which no scan can reproduce, and stays with its
 * installation: `lastCompoundAt` and `failedMoveGas`.
 */
const SCAN_BUILT_RECORD_KEYS = Object.freeze([
  ...CHAIN_DERIVED_POSITION_KEYS.filter((k) =>
    RECORD_POSITION_KEYS.includes(k),
  ),
  "compoundHistory",
]);

/** A bare file name: no folder, and no climb out of one. */
const _BARE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The sha256 of some bytes, in hex.
 * @param {Buffer} bytes
 * @returns {string}
 */
function _sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * Whether a cache file's path, as a transfer file gives it, names a file
 * of the scan cache folder or of the ledgers' folder in it, and nothing
 * else: a bare name, or the ledgers' folder, a slash and a bare name. A
 * bare name that is the ledgers' folder's own is refused, since the
 * folder must be free to be made.
 *
 * @param {*} p
 * @returns {boolean}
 */
function isCachePath(p) {
  if (typeof p !== "string") return false;
  const parts = p.split("/");
  if (parts.length === 1)
    return _BARE_NAME.test(parts[0]) && parts[0] !== LEDGERS_FOLDER;
  return (
    parts.length === 2 &&
    parts[0] === LEDGERS_FOLDER &&
    _BARE_NAME.test(parts[1])
  );
}

/**
 * Each position's records a scan builds, by position key, from all its
 * records; a position with none is left out.
 *
 * @param {Record<string, object>} records  As the records file holds them.
 * @returns {Record<string, object>}
 */
function carriedRecords(records) {
  const carried = {};
  for (const [key, rec] of Object.entries(records)) {
    if (!isPlainObject(rec)) continue;
    const slot = {};
    for (const k of SCAN_BUILT_RECORD_KEYS)
      if (rec[k] !== undefined) slot[k] = rec[k];
    if (Object.keys(slot).length > 0) carried[key] = slot;
  }
  return carried;
}

/**
 * Pack a transfer file.
 *
 * @param {object} content
 * @param {{commit: string, tag: (string|null)}} content.madeBy  The
 *   version that writes it, as `getBuildInfo` gives it
 *   (src/server/build-info.js).
 * @param {string} content.madeAt  When, as an ISO time.
 * @param {{path: string, bytes: Buffer}[]} content.files  The scan cache
 *   folder's files, each by its path in the folder, with `/` between a
 *   folder and a name.
 * @param {Record<string, object>} content.records  As `carriedRecords`
 *   gives them.
 * @returns {Buffer}  The file's bytes.
 */
function packTransferFile({ madeBy, madeAt, files, records }) {
  const body = {
    kind: FILE_KIND,
    madeBy: { commit: madeBy.commit, tag: madeBy.tag ?? null },
    madeAt,
    files: files.map((f) => ({
      path: f.path,
      sha256: _sha256(f.bytes),
      base64: f.bytes.toString("base64"),
    })),
    records,
  };
  return zlib.gzipSync(Buffer.from(JSON.stringify(body), "utf8"));
}

/**
 * Open a transfer file: what it holds, as written, once it is found to
 * be one. Nothing in its contents is checked yet.
 *
 * @param {Buffer} bytes  The file's bytes.
 * @returns {object}  Its contents.
 * @throws {Error} When it is not a transfer file, or is damaged, saying
 *   so in words for the operator.
 */
function openTransferFile(bytes) {
  let body;
  try {
    body = JSON.parse(zlib.gunzipSync(bytes).toString("utf8"));
  } catch {
    throw new Error("it is not a transfer file of this tool, or is damaged");
  }
  if (!isPlainObject(body) || body.kind !== FILE_KIND)
    throw new Error("it is not a transfer file of this tool");
  return body;
}

/**
 * Whether two installations run the same LP Ranger version: the same
 * commit, known on both. A development checkout counts as its commit,
 * whatever it holds that is not committed.
 *
 * @param {{commit: *}} a
 * @param {{commit: *}} b
 * @returns {boolean}
 */
function sameVersion(a, b) {
  return (
    versionKnown(a) && versionKnown(b) && String(a.commit) === String(b.commit)
  );
}

/**
 * Whether a version names a commit.
 * @param {{commit: *}} v
 * @returns {boolean}
 */
function versionKnown(v) {
  return (
    isPlainObject(v) &&
    typeof v.commit === "string" &&
    v.commit !== "" &&
    v.commit !== "unknown"
  );
}

/**
 * A version in words: its release, when it has one, and its commit.
 * @param {{commit: string, tag: *}} v  A version that names its commit
 *   (`versionKnown`).
 * @returns {string}
 */
function describeVersion(v) {
  return typeof v.tag === "string" && v.tag !== ""
    ? `${v.tag} (commit ${v.commit})`
    : `commit ${v.commit}`;
}

/**
 * The cache files of an opened transfer file, each checked: its path, and
 * its bytes against their sha256.
 *
 * @param {*} list  The file's list of cache files.
 * @returns {{path: string, bytes: Buffer}[]}
 * @throws {Error} At the first that fails.
 */
function _checkedFiles(list) {
  if (!Array.isArray(list)) throw new Error("its list of files is missing");
  const seen = new Set();
  return list.map((f) => {
    const where = JSON.stringify(f?.path);
    if (!isPlainObject(f) || !isCachePath(f.path) || seen.has(f.path))
      throw new Error(`${where} is not a file of the scan cache folder`);
    seen.add(f.path);
    const bytes = Buffer.from(String(f.base64), "base64");
    if (_sha256(bytes) !== f.sha256)
      throw new Error(`${f.path} does not match its checksum`);
    return { path: f.path, bytes };
  });
}

/**
 * The records of an opened transfer file, checked: only records a scan
 * builds, each as LP Ranger's start-up check holds it.
 *
 * @param {*} records  The file's records.
 * @returns {Record<string, object>}
 * @throws {Error} At the first problem.
 */
function _checkedRecords(records) {
  if (!isPlainObject(records)) throw new Error("its records are missing");
  for (const [key, rec] of Object.entries(records)) {
    const other = isPlainObject(rec)
      ? Object.keys(rec).find((k) => !SCAN_BUILT_RECORD_KEYS.includes(k))
      : undefined;
    if (other !== undefined)
      throw new Error(`it holds ${other} for ${key}, which no scan builds`);
  }
  const problems = positionRecordsProblems(
    JSON.stringify({ positions: records }),
  );
  if (problems.length > 0) throw new Error(`its records: ${problems[0]}`);
  return records;
}

/**
 * The contents of an opened transfer file, checked.
 *
 * @param {object} body  As `openTransferFile` gives it.
 * @returns {{files: {path: string, bytes: Buffer}[],
 *   records: Record<string, object>}}
 * @throws {Error} At the first problem, saying what it is.
 */
function readTransferContents(body) {
  return {
    files: _checkedFiles(body.files),
    records: _checkedRecords(body.records),
  };
}

module.exports = {
  FILE_KIND,
  SCAN_BUILT_RECORD_KEYS,
  isCachePath,
  carriedRecords,
  packTransferFile,
  openTransferFile,
  sameVersion,
  versionKnown,
  describeVersion,
  readTransferContents,
};
