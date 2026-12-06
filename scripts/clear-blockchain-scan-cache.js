#!/usr/bin/env node
/**
 * @file scripts/clear-blockchain-scan-cache.js
 * @description Delete everything on disk that was derived from scanning
 *   the chain, so the next start rebuilds it from scratch.
 *
 * Two places hold it:
 *
 * - **The scan-cache folder**, `app-data/scan-cache/`
 *   (src/lib/scan-cache-dir.js) — event scans, LP position enumeration, P&L
 *   epochs and the lifetime HODL amounts kept beside them, block
 *   timestamps, pool creation blocks, token symbols, fetched prices, the
 *   wallet's coin moves; and
 *   each position's LP Position Accounting Ledger, in the folder
 *   `lp-position-accounting-ledgers/` inside it.
 * - **Scan-derived records for each position** in
 *   `app-data/position-records.json` — compounded totals, per-NFT gas
 *   and compound figures, and the HODL baseline
 *   (`CHAIN_DERIVED_POSITION_KEYS`). The file is written again with only
 *   the records LP Ranger keeps, so a record it does not keep goes too.
 *
 * The second matters as much as the first. The lifetime scan treats a
 * record already saved as settled and does not re-derive it, so
 * clearing the cache folder alone gives a start that is cold for the
 * caches and warm for everything the records remember — including any
 * error in them. Settings, managed status and records kept live that a scan
 * cannot reproduce are left alone. So is the compound history: the next
 * start's scan replaces it whole, keeping the Auto or Manual and the
 * Activity Log figures recorded in it when each compound happened.
 *
 * Only that folder's files go; the server's PID file stays in `tmp/`,
 * which this command does not touch.
 *
 * Clearing both is how you test scan behavior from cold.
 *
 * Also the single definition of "the scan cache" for
 * `scripts/clean.js`, so neither command needs a hand-written list of
 * cache filenames — a list that goes stale still reports success, and
 * the surviving cache is exactly what the caller asked to be rid of. The
 * blockchain scan cache transfer tool carries and clears what it names
 * the same way (util/end-user/blockchain-scan-cache-transfer/).
 *
 * Usage:
 *   npm run clear-blockchain-scan-cache
 *   npm run clear-blockchain-scan-cache -- --dry-run
 *   npm run clear-blockchain-scan-cache -- --help
 * An argument it does not take is refused before anything is deleted
 * (scripts/_script-args.js).
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { readScriptArgs, answeredWithoutWork } = require("./_script-args");

const HELP_TEXT = `
clear-blockchain-scan-cache — rebuild the scan caches from the chain

USAGE
  npm run clear-blockchain-scan-cache             Delete every scan cache
                                                  in app-data/scan-cache/,
                                                  the LP Position
                                                  Accounting Ledgers in
                                                  it, and the scan-derived
                                                  values in the position
                                                  records. Refused while
                                                  LP Ranger runs.
  npm run clear-blockchain-scan-cache -- --dry-run
                                                  List what would be
                                                  deleted, deleting
                                                  nothing.
  npm run clear-blockchain-scan-cache -- --help   Show this text.

Anything else is refused before anything is deleted. The next start
scans from the chain again, at about an hour per position.
`.trim();
const { loadConfig, saveConfig } = require("../src/lib/bot-config-v2");
const {
  CHAIN_DERIVED_POSITION_KEYS,
  RECORD_POSITION_KEYS,
} = require("../src/lib/bot-config-keys");
const { readPositionRecords } = require("../src/lib/util/position-records");
const { scanCacheDir } = require("../src/lib/scan-cache-dir");
const {
  LEDGERS_FOLDER,
} = require("../src/lib/lp-position-accounting-ledger-names");

const ROOT = path.resolve(__dirname, "..");
const PID_FILE = path.join(ROOT, "tmp", "lp-ranger.pid");

/**
 * The PID of a running server, or null.
 *
 * Deleting the cache under a live server achieves nothing: it rewrites
 * the files within seconds and keeps its in-memory copies regardless,
 * so the cold scan being tested would not be cold.
 * @returns {number|null}
 */
function runningPid() {
  let pid;
  try {
    pid = parseInt(fs.readFileSync(PID_FILE, "utf8").trim(), 10);
  } catch {
    return null;
  }
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    /*- Signal 0 tests for existence without delivering anything. */
    process.kill(pid, 0);
    return pid;
  } catch {
    /*- Stale PID file from a crash; the process is gone. */
    return null;
  }
}

/**
 * Wait for a shutting-down server to actually exit.
 *
 * `npm run clean` sends SIGTERM and then clears the cache. Shutdown is
 * not instant — the server stops every position and closes the HTTP
 * listener first — so checking once would refuse on a server that is
 * two seconds from gone. Polls instead, and only gives up if the
 * process is genuinely still there.
 * @param {number} [timeoutMs=15000]
 * @returns {number|null}  Surviving PID, or null once it is gone.
 */
function waitForServerExit(timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let pid = runningPid();
  while (pid !== null && Date.now() < deadline) {
    /*- Synchronous sleep: this is a CLI step that must finish before
     *  the next one starts, and there is nothing else to do meanwhile. */
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    pid = runningPid();
  }
  return pid;
}

/** Human-readable byte count. */
function human(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The names of the files a folder holds, its subfolders left out; none
 * for a folder that is not there.
 * @param {string} dir
 * @returns {string[]}
 */
function _fileNamesIn(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

/**
 * Delete every file in the scan-cache folder, optionally keeping some
 * by name, and every LP Position Accounting Ledger in its folder inside
 * it (src/lib/lp-position-accounting-ledger-names.js). The folder holds
 * nothing but the scan caches, and a ledger is worked out from the
 * blockchain as they are, so all of it goes. The ledgers' folder goes
 * with its last file; the next scan makes it again.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun]      Report without deleting.
 * @param {string[]} [opts.preserve]   Bare filenames to keep, of the
 *   scan-cache folder's own files; no ledger is ever kept.
 * @param {string} [opts.dir]          The scan-cache folder; the
 *   install's unless a test names one of its own.
 * @returns {{files: string[], kept: string[], removed: number, bytes: number}}
 */
function clearScanCache({
  dryRun = false,
  preserve = [],
  dir = scanCacheDir(),
} = {}) {
  const keep = new Set(preserve);
  const entries = _fileNamesIn(dir);
  const ledgers = path.join(dir, LEDGERS_FOLDER);

  const kept = entries.filter((f) => keep.has(f));
  const files = [
    ...entries.filter((f) => !keep.has(f)).map((f) => path.join(dir, f)),
    ..._fileNamesIn(ledgers).map((f) => path.join(ledgers, f)),
  ];

  let bytes = 0;
  for (const f of files) {
    try {
      bytes += fs.statSync(f).size;
    } catch {
      /*- Raced with something else removing it; it is going anyway. */
    }
  }
  if (dryRun) return { files, kept, removed: 0, bytes };

  let removed = 0;
  for (const f of files) {
    try {
      fs.unlinkSync(f);
      removed++;
    } catch (e) {
      console.error(
        `[clear-cache] Could not delete ${path.relative(ROOT, f)}: ${e.message}`,
      );
    }
  }
  try {
    fs.rmdirSync(ledgers);
  } catch {
    /*- Not there, or not empty: a file that could not be deleted is
     *  named above, and anything else in it is not this command's. */
  }
  return { files, kept, removed, bytes };
}

/**
 * How many records the records file holds that LP Ranger does not keep:
 * keys of a position's entry outside `RECORD_POSITION_KEYS`. Loading
 * takes in only the records it keeps, so the save below writes the file
 * without them, and the start-up check, which refuses them, passes.
 *
 * @param {string} [dir]  Config directory (tests).
 * @returns {number}
 */
function _recordsNotKept(dir) {
  let count = 0;
  for (const rec of Object.values(readPositionRecords(dir))) {
    if (rec === null || typeof rec !== "object" || Array.isArray(rec)) continue;
    for (const k of Object.keys(rec))
      if (!RECORD_POSITION_KEYS.includes(k)) count++;
  }
  return count;
}

/**
 * Remove scan-derived values from every position slot in the config.
 *
 * Clears exactly `CHAIN_DERIVED_POSITION_KEYS` — the set Reload Current
 * Position clears for one position — so the two commands cannot drift
 * on what "derived from the chain" means. A record LP Ranger does not
 * keep goes too (`_recordsNotKept`): the start-up check refuses one, and
 * the update asks for this command before the first start (README, Step
 * Ten).
 *
 * Saves only when something was removed. That is also what makes a
 * config that fails to parse safe: `loadConfig` returns an empty config
 * then, nothing is removed, and the damaged file is left for the
 * operator rather than overwritten with an empty one.
 *
 * `loadConfig` snapshots the records file to
 * `position-records.backup.json` before anything here runs, so the
 * pre-clear values are recoverable from there — until the next start,
 * which snapshots the cleared file over it.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun]  Report without changing anything.
 * @param {string} [opts.dir]      Config directory (tests).
 * @returns {{positions: number, keys: number, unkept: number}}  Slots
 *   touched and scan-derived keys removed, and records LP Ranger does not
 *   keep removed (or that would be, on a dry run).
 */
function clearScanDerivedConfig({ dryRun = false, dir } = {}) {
  const unkept = _recordsNotKept(dir);
  const cfg = loadConfig(dir);
  let positions = 0;
  let keys = 0;
  for (const slot of Object.values(cfg.positions)) {
    let touched = false;
    for (const k of CHAIN_DERIVED_POSITION_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(slot, k)) continue;
      keys++;
      touched = true;
      if (!dryRun) delete slot[k];
    }
    if (touched) positions++;
  }
  if (!dryRun && (keys > 0 || unkept > 0)) saveConfig(cfg, dir);
  return { positions, keys, unkept };
}

/** Print what a dry run would do. */
function _reportDryRun(r, c) {
  console.log(
    `[clear-cache] DRY RUN — would delete ${r.files.length} cache file(s), ${human(r.bytes)}:`,
  );
  for (const f of r.files) console.log("    " + path.relative(ROOT, f));
  console.log(
    `[clear-cache] DRY RUN — would remove ${c.keys} scan-derived value(s) ` +
      `from ${c.positions} position(s) in app-data/position-records.json.`,
  );
  if (c.unkept > 0)
    console.log(
      `[clear-cache] DRY RUN — would remove ${c.unkept} record(s) LP Ranger ` +
        "does not keep from app-data/position-records.json.",
    );
}

function main() {
  const args = readScriptArgs(process.argv.slice(2), ["--dry-run"]);
  const text = {
    tag: "clear-cache",
    help: HELP_TEXT,
    nothing: "Nothing was deleted.",
  };
  if (answeredWithoutWork(args, text)) return;
  const dryRun = args.flags.has("--dry-run");
  const pid = waitForServerExit();
  if (pid !== null) {
    console.error(
      `[clear-cache] LP Ranger is running (PID ${pid}). Stop it first:\n\n    npm run gentle-stop\n`,
    );
    process.exitCode = 1;
    return;
  }

  const r = clearScanCache({ dryRun });
  const c = clearScanDerivedConfig({ dryRun });
  if (r.files.length === 0 && c.keys === 0 && c.unkept === 0) {
    console.log("[clear-cache] Nothing to clear — already cold.");
    return;
  }
  if (dryRun) {
    _reportDryRun(r, c);
    return;
  }

  console.log(
    `[clear-cache] Cleared ${r.removed} cache file(s), ${human(r.bytes)} freed.`,
  );
  if (c.keys > 0) {
    console.log(
      `[clear-cache] Removed ${c.keys} scan-derived value(s) from ` +
        `${c.positions} position(s) in app-data/position-records.json. ` +
        "The previous values are in app-data/position-records.backup.json " +
        "until the next start.",
    );
  }
  if (c.unkept > 0)
    console.log(
      `[clear-cache] Removed ${c.unkept} record(s) LP Ranger does not keep ` +
        "from app-data/position-records.json.",
    );
  console.log(
    "[clear-cache] Next start re-scans from chain. Let it finish so its " +
      "results are saved.",
  );
}

if (require.main === module) main();

module.exports = {
  clearScanCache,
  clearScanDerivedConfig,
  runningPid,
  waitForServerExit,
  human,
  HELP_TEXT,
};
