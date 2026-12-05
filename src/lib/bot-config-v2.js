/**
 * @file src/lib/bot-config-v2.js
 * @module bot-config-v2
 * @description
 * Load and save `app-config/user-configurable/bot-config.json` for
 * multi-position management.
 *
 * Structure:
 *   { global: { rpcUrls, moralisEnabled, approvalMultiple, … },
 *     positions: { [compositeKey]: { status,
 *       rebalanceOutOfRangeThresholdPercent, … } } }
 *
 * The `positions` object is the single source of truth.
 * Managed positions are derived: any key with
 * status 'running'.  Status semantics:
 *   - 'running' → actively managed, auto-start on restart
 *   - 'stopped' (or absent) → unmanaged, data kept for history
 *
 * Focus is entirely client-side (determined by the URL
 * in each browser tab).
 *
 * Storage location: `app-config/user-configurable/bot-config.json`
 * (gitignored) holds the settings and each position's status; the bot's
 * records for each position (`RECORD_POSITION_KEYS`) are in
 * `app-data/position-records.json` (src/lib/util/position-records.js). In memory a
 * position's slot holds both. See "The app-config Directory" in
 * docs/engineering.md for the full layout. Tests pass a `dir` override to `loadConfig(dir)` /
 * `saveConfig(cfg, dir)` and write directly to `${dir}/bot-config.json`
 * and `${dir}/position-records.json`, bypassing those folders.
 */

"use strict";

const { log } = require("./log");
const { tellFileProblem } = require("./file-problem");
const fs = require("fs");
const path = require("path");
const { getAddress } = require("ethers");
const {
  RETIRED_POSITION_KEYS,
  RETIRED_GLOBAL_KEYS,
} = require("./bot-config-keys");
const { makeTestTempFolder } = require("./test-temp-folders");
const {
  positionRecordsPath,
  readPositionRecords,
  mergePositionRecords,
  splitPositionSlots,
  backUpPositionRecords,
  writePositionRecords,
} = require("./util/position-records");

const CONFIG_FILE = "bot-config.json";

/*-
 *  Per-process sandbox standing in for the operator's config directory
 *  while tests run. Created on first use, so a run that never touches an
 *  undirected path creates nothing, and removed when the process exits
 *  (src/lib/test-temp-folders.js).
 */
let _testConfigDir = null;

/**
 * @private Directory holding the runtime bot config file.
 *
 * Under `node --test` this is a sandbox, not the operator's directory.
 * Node sets `NODE_TEST_CONTEXT` in every test worker, so the redirect
 * cannot be forgotten the way a per-file one can: a test that reaches
 * this path is one that did not ask for a directory, and no test wants
 * the operator's own config — the ones that need a config pass an
 * explicit `dir`, and `scripts/check.js` only has to back the real file
 * up because writes used to land on it.
 *
 * Resolved per call rather than once at load, so the answer cannot be
 * fixed before a test process has identified itself. Production is
 * unaffected: `NODE_TEST_CONTEXT` is undefined and `process.cwd()` does
 * not move, so this returns what the module constant always did.
 *
 * @returns {string}
 */
function _appConfigDir() {
  if (process.env.NODE_TEST_CONTEXT === undefined)
    return path.join(process.cwd(), "app-config", "user-configurable");
  if (_testConfigDir === null) _testConfigDir = makeTestTempFolder("config");
  return _testConfigDir;
}

/**
 * Build a composite key from URL-style components.
 * Format: `blockchain-wallet-contract-tokenId` (dash-separated).
 * `parseCompositeKey` in `src/lib/composite-key.js` reads one back.
 * @param {string} blockchain  e.g. 'pulsechain'
 * @param {string} wallet      Checksummed wallet address.
 * @param {string} contract    NFT contract address.
 * @param {string} tokenId     NFT token ID.
 * @returns {string}
 */
function compositeKey(blockchain, wallet, contract, tokenId) {
  const w = wallet && wallet.startsWith("0x") ? getAddress(wallet) : wallet;
  const c =
    contract && contract.startsWith("0x") ? getAddress(contract) : contract;
  return `${blockchain}-${w}-${c}-${tokenId}`;
}

/**
 * Resolve the config file path.
 * Production calls `loadConfig()` / `saveConfig(cfg)` with no `dir` — the
 * file resolves to `<cwd>/app-config/user-configurable/bot-config.json`.
 * Tests pass an explicit `dir = tmpDir()` and get `${dir}/bot-config.json`.
 * @param {string} [dir]  Directory override (default:
 *                        `app-config/user-configurable/`).
 * @returns {string}
 */
function _configPath(dir) {
  return path.join(dir || _appConfigDir(), CONFIG_FILE);
}

/** @private Empty config structure. */
function _empty() {
  return { global: {}, positions: {} };
}

/**
 * Load bot config from disk: the settings in bot-config.json, with each
 * position's records from the records file merged into its slot
 * (src/lib/util/position-records.js), so a position's figures are read from one
 * place. The records are merged before the phantom purge, since a
 * managed position's slot in bot-config.json can hold its status alone
 * when everything else it has is a record.
 *
 * A load also copies each of the two files beside itself, as
 * bot-config.backup.json and position-records.backup.json
 * (`backUpSettings`): a way back from a save that went wrong. The
 * headless bot loads twice as it starts, its own load and the price
 * library's (`readPriceSettings`, src/bot/price-fetcher-gate.js),
 * with nothing saved between, so the copies hold the files as they were
 * before that run saved anything. A caller that only reads a setting
 * passes `skipBackups`, and leaves the copies as the last start made
 * them: a tool under util/ that reads the price library's settings does
 * (`readPriceSettings(true)`), so it never replaces the app's
 * copies. So does the server as it loads, which calls `backUpSettings`
 * itself once it holds its port: a second start, which fails on the
 * port, then replaces neither copy of the server already running.
 * @param {string} [dir]  Directory override for both files (default:
 *   `app-config/user-configurable/` for bot-config.json and `app-data/`
 *   for the records file).
 * @param {boolean} [skipBackups]  True to make no copies. Default false.
 * @returns {object}       Config object (or empty structure if no file).
 */
function loadConfig(dir, skipBackups = false) {
  const cfg = _loadSettingsFile(_configPath(dir));
  const records = readPositionRecords(dir);
  const count = Object.keys(records).length;
  if (count > 0)
    log.info(
      "[config] loadConfig: records for %d positions from %s",
      count,
      positionRecordsPath(dir),
    );
  if (skipBackups !== true) backUpSettings(dir);
  mergePositionRecords(cfg, records);
  _purgePhantomEntries(cfg);
  return cfg;
}

/**
 * Copy bot-config.json beside itself, as bot-config.backup.json, when it
 * holds a position, and the records file, as position-records.backup.json,
 * when it holds a record: a way back from a save that went wrong. A file
 * that holds nothing, or is missing or not json, leaves its copy as it
 * was. `loadConfig` calls it unless asked not to; the server calls it
 * once it holds its port (src/server.js).
 * @param {string} [dir]  Directory override for both files (default:
 *   `app-config/user-configurable/` for bot-config.json and `app-data/`
 *   for the records file).
 */
function backUpSettings(dir) {
  const file = _configPath(dir);
  const backup = file.replace(".json", ".backup.json");
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Object.keys(raw.positions || {}).length > 0)
      fs.copyFileSync(file, backup);
  } catch (err) {
    // No file means nothing to keep; any other failure is told.
    tellFileProblem({
      doing: "copy",
      file: backup,
      err,
      what: `${file} to ${backup}`,
    });
  }
  if (Object.keys(readPositionRecords(dir)).length > 0)
    backUpPositionRecords(dir);
}

/**
 * Read bot-config.json, or an empty config when it is missing. A file
 * that is empty, cannot be read or is not valid JSON is told as every
 * file failure is (src/lib/file-problem.js), which stops LP Ranger, and
 * reads as an empty config meanwhile.
 * @param {string} filePath
 * @returns {{global: object, positions: object}}
 */
function _loadSettingsFile(filePath) {
  try {
    const text = fs.readFileSync(filePath, "utf8");
    // Empty is not valid JSON: JSON.parse names it so.
    const raw = JSON.parse(text);
    const posCount = Object.keys(raw.positions || {}).length;
    const managed = Object.values(raw.positions || {}).filter(
      (p) => p.status === "running",
    ).length;
    log.info(
      "[config] loadConfig: %d positions (%d running) from %s (%d bytes)",
      posCount,
      managed,
      filePath,
      text.length,
    );
    return {
      global: raw.global || {},
      positions: raw.positions || {},
    };
  } catch (err) {
    tellFileProblem({ doing: "read", file: filePath, err });
    log.info(
      "[config] loadConfig: no file or parse error — starting empty (%s)",
      err.message,
    );
    return _empty();
  }
}

/**
 * Remove phantom managed-position stubs left on disk by prior runs.
 *
 * Phantom signature: `status === "running"` AND the entry has EXACTLY
 * one key (`"status"`).  Legitimate entries always carry additional
 * fields (`hodlBaseline`, `autoCompoundEnabled`, settings overrides,
 * etc.) — by the time a position is started, `_persistPositionConfig`
 * has at minimum written `nftGasWeiByTokenId` or similar.
 *
 * A phantom is a slot left under a composite key a force-rebalance has
 * migrated away from, carrying nothing but its status. Manage saves its
 * slot before the bot loop starts, and a re-open's first rebalance moves
 * that slot to the new key (`migratePositionKey`; `_start`,
 * src/bot/position-lifecycle.js), so it makes none, and the purge runs on
 * load for any a saved file already holds.
 *
 * Conservative — never touches an entry with any field besides status
 * (no false positives possible for a legitimately-running position).
 *
 * @param {object} cfg  Mutated in place.
 */
function _purgePhantomEntries(cfg) {
  if (!cfg || !cfg.positions) return;
  const removed = [];
  for (const [key, pos] of Object.entries(cfg.positions)) {
    if (!pos || pos.status !== "running") continue;
    const fields = Object.keys(pos);
    if (fields.length === 1 && fields[0] === "status") {
      delete cfg.positions[key];
      removed.push(key);
    }
  }
  if (removed.length > 0) {
    log.warn(
      "[config] Purged %d phantom managed-position stub(s) (status=running, no other fields): %s",
      removed.length,
      removed.join(", "),
    );
  }
}

/**
 * Save bot config to disk.
 * @param {object} cfg   Config object.
 * @param {string} [dir] Directory override.
 */
/** Read disk config for guard comparison. */
function _readDiskConfig(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const pos = raw.positions || {};
    return {
      count: Object.keys(pos).length,
      running: Object.values(pos).filter((p) => p.status === "running").length,
      positions: pos,
    };
  } catch (err) {
    // None saved yet is no failure; a file there that cannot be read is told.
    tellFileProblem({ doing: "read", file: filePath, err });
    return { count: 0, running: 0, positions: {} };
  }
}

/**
 * Drop every `RETIRED_POSITION_KEYS` entry from every position slot,
 * and every `RETIRED_GLOBAL_KEYS` entry from the global section.
 *
 * Runs on the save path rather than the load path so the file is cleaned
 * exactly once per write, and so a slot the app never touches is still
 * cleaned the next time anything saves.
 *
 * **Never strips a RUNNING slot down to its status alone.** That is the
 * phantom signature `_purgePhantomEntries` deletes on the next load,
 * and the position would stop being managed with nothing said — the
 * operator restarts and finds it gone. The purge calls itself
 * conservative because "legitimate entries always carry additional
 * fields"; a strip that removes the last of those fields is what would
 * make that false, so the strip is what gives way. The key stays in
 * that one slot, unread by anything, and goes on the next save that
 * leaves the slot with real content — which is any save that follows
 * an operator setting or a persisted figure.
 *
 * Running, because that is the whole of what the purge takes: a
 * stopped slot is never a phantom, so holding a retired key back there
 * would preserve it against a danger that does not exist.
 *
 * @param {object} cfg  Config object, mutated in place.
 */
function _stripRetiredKeys(cfg) {
  if (cfg.global !== undefined && cfg.global !== null)
    for (const key of RETIRED_GLOBAL_KEYS) delete cfg.global[key];
  for (const slot of Object.values(cfg.positions || {})) {
    if (slot === undefined || slot === null) continue;
    const retired = RETIRED_POSITION_KEYS.filter((k) => k in slot);
    if (retired.length === 0) continue;
    if (slot.status === "running") {
      const keeping = Object.keys(slot).filter((k) => !retired.includes(k));
      if (keeping.length === 1 && keeping[0] === "status") continue;
    }
    for (const key of retired) delete slot[key];
  }
}

/**
 * Guard: refuse to write if running positions would silently vanish.
 * Returns true if the save should be blocked.
 */
function _guardRunningPositions(cfg, disk) {
  const lost = Object.entries(disk.positions).filter(
    ([k, v]) =>
      v.status === "running" && cfg.positions[k]?.status !== "running",
  );
  const unexplained = lost.filter(
    ([k]) => !cfg.positions[k] || cfg.positions[k].status === undefined,
  );
  if (unexplained.length === 0) return false;
  log.warn(
    "[config] saveConfig: REFUSING — %d running positions would vanish:",
    unexplained.length,
  );
  for (const [k] of unexplained) log.warn("[config]   LOST: %s", k);
  log.warn("[config]   caller=%s", new Error().stack?.split("\n")[3]?.trim());
  return true;
}

function saveConfig(cfg, dir) {
  delete cfg.version; // strip legacy field if present
  delete cfg.managedPositions; // strip obsolete field
  _stripRetiredKeys(cfg);
  const posKeys = Object.keys(cfg.positions || {});
  const running = posKeys.filter(
    (k) => cfg.positions[k]?.status === "running",
  ).length;
  const filePath = _configPath(dir);
  const disk = _readDiskConfig(filePath);
  // Refuse to overwrite a non-empty config with an empty one
  if (posKeys.length === 0 && disk.count > 0 && !dir) {
    log.warn(
      "[config] saveConfig: REFUSING to overwrite %d positions with empty config",
      disk.count,
    );
    return;
  }
  // Refuse to reduce running count unless positions were explicitly stopped
  if (running < disk.running && !dir && _guardRunningPositions(cfg, disk))
    return;
  // ── Diagnostic logging ─────────────────────────────────────────────────
  const caller = new Error().stack?.split("\n")[2]?.trim() || "";
  if (posKeys.length < disk.count)
    log.warn(
      "[config] saveConfig: position count DECREASED %d → %d caller=%s",
      disk.count,
      posKeys.length,
      caller,
    );
  else
    log.info(
      "[config] saveConfig: %d positions (%d running) caller=%s",
      posKeys.length,
      running,
      caller,
    );
  for (const k of posKeys) {
    const v = cfg.positions[k];
    log.info(
      "[config]   %s status=%s keys=%s",
      k,
      v.status || "—",
      Object.keys(v).join(","),
    );
  }
  _writeSplit(cfg, filePath, dir);
}

/**
 * Write a config, each key to its own file: the records to the records
 * file, the rest to bot-config.json (src/lib/util/position-records.js), each
 * atomically. The slots in memory keep both.
 * @param {object} cfg
 * @param {string} filePath  bot-config.json.
 * @param {string} [dir]     As for `saveConfig`.
 */
function _writeSplit(cfg, filePath, dir) {
  const { settings, records } = splitPositionSlots(cfg.positions || {});
  try {
    writePositionRecords(records, dir);
  } catch (err) {
    tellFileProblem({ doing: "write to", file: positionRecordsPath(dir), err });
  }
  // Ensure the parent directory exists (e.g. app-config/user-configurable/ on first run
  // after a fresh install, or a test tmp dir that hasn't been populated).
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = filePath + ".tmp";
  try {
    const text = JSON.stringify({ ...cfg, positions: settings }, null, 2);
    fs.writeFileSync(tmpPath, text, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    tellFileProblem({ doing: "write to", file: filePath, err });
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      /* tmp cleanup */
    }
  }
}

/**
 * Return composite keys of all managed positions: those whose status is
 * 'running'. A slot with any other status, or none, is not managed.
 * @param {object} cfg  Config object.
 * @returns {string[]}
 */
function managedKeys(cfg) {
  return Object.keys(cfg.positions).filter(
    (k) => cfg.positions[k].status === "running",
  );
}

/**
 * Look up a position's config section WITHOUT creating it.  Returns the
 * mutable reference when present, or `null` when the slot is absent.
 *
 * Use this for all read/update sites.  Lazy-create was the source of
 * the phantom-key bug: a stale composite key passed in after a key
 * migration would auto-create an empty slot under the now-dead old
 * tokenId, leaving a `{ status: "running" }`-only stub that the
 * dashboard's `isPositionManaged` then treated as a live managed
 * position forever.  Callers that legitimately need to create a fresh
 * slot (Manage's first-time creation, addManagedPosition's status
 * flip, a settings save for a position not yet managed) use
 * `getOrCreatePositionConfig` explicitly.
 *
 * @param {object} cfg          Config object.
 * @param {string} positionKey  Composite key.
 * @returns {object|null}       Mutable reference, or null if missing.
 */
function getPositionConfig(cfg, positionKey) {
  return cfg.positions[positionKey] || null;
}

/**
 * Look up a position's config section, creating an empty slot if
 * absent.  Its three legitimate callers: `addManagedPosition` (which
 * flips `status="running"` immediately after); Manage's first-time
 * fresh-position creation path (`_start`, src/bot/position-lifecycle.js);
 * and a settings save (src/bot/settings-save.js), so settings saved
 * before Manage carry into the managed position, its key first
 * resolved to the live one (`resolveLiveKey`).  ANY other caller should
 * use the non-lazy `getPositionConfig` to avoid resurrecting phantoms.
 *
 * @param {object} cfg          Config object.
 * @param {string} positionKey  Composite key.
 * @returns {object}            Mutable reference to position config.
 */
function getOrCreatePositionConfig(cfg, positionKey) {
  if (!cfg.positions[positionKey]) {
    cfg.positions[positionKey] = {};
  }
  return cfg.positions[positionKey];
}

/**
 * Add a position to the managed set.
 * @param {object} cfg          Config object.
 * @param {string} positionKey  Composite key.
 */
function addManagedPosition(cfg, positionKey) {
  const pos = getOrCreatePositionConfig(cfg, positionKey);
  const prev = pos.status;
  pos.status = "running";
  log.info(
    "[config] addManagedPosition %s (was %s → running)",
    positionKey.slice(-10),
    prev || "undefined",
  );
}

/**
 * Remove a position from management (keeps config for history).
 * @param {object} cfg          Config object.
 * @param {string} positionKey  Composite key.
 */
function removeManagedPosition(cfg, positionKey) {
  if (cfg.positions[positionKey]) {
    log.info(
      "[config] removeManagedPosition %s (was %s → stopped)",
      positionKey.slice(-10),
      cfg.positions[positionKey].status || "undefined",
    );
    cfg.positions[positionKey].status = "stopped";
  }
}

/**
 * Update a position's composite key after rebalance (tokenId changes).
 * Carries over all config, HODL baseline, and residuals.
 * @param {object} cfg     Config object.
 * @param {string} oldKey  Previous composite key.
 * @param {string} newKey  New composite key.
 */
function migratePositionKey(cfg, oldKey, newKey) {
  if (oldKey === newKey) return;
  const data = cfg.positions[oldKey];
  if (data) {
    cfg.positions[newKey] = data;
    delete cfg.positions[oldKey];
  }
}

/**
 * Read a single value from the `global` section.
 *
 * Deliberately NOT `loadConfig`: this runs during module initialisation
 * of `src/lib/config.js`, on every import including every test, so there
 * it must not log, must not warn, and must not throw: any problem reading
 * the file means "not set". The server and the headless bot run the
 * startup check before they load `src/lib/config.js`, and it refuses a
 * file that cannot be read or is not valid JSON. A caller that
 * reads while LP Ranger runs passes `tell`, so a file gone bad since is
 * told as every file failure is (src/lib/file-problem.js), which stops LP
 * Ranger; an empty file is not valid JSON then.
 * @param {string} key    Global setting name.
 * @param {string} [dir]  Directory override (default: app-config dir).
 * @param {boolean} [tell]  Tell a file that cannot be read or is not
 *   valid JSON; quiet unless given.
 * @returns {*}  The value, or undefined when unset or unreadable.
 */
function readGlobalSetting(key, dir, tell = false) {
  const file = _configPath(dir);
  try {
    const text = fs.readFileSync(file, "utf8");
    if (!tell && (!text || text.trim().length === 0)) return undefined;
    const raw = JSON.parse(text);
    const v = raw && raw.global ? raw.global[key] : undefined;
    return v === null ? undefined : v;
  } catch (err) {
    if (tell) tellFileProblem({ doing: "read", file, err });
    return undefined;
  }
}

/**
 * Read a config value for a position, falling back to global.
 * Single lookup path — no copies, no sync.
 * @param {object} cfg           Config object (source of truth).
 * @param {string} positionKey   Composite key.
 * @param {string} key           Config key to read.
 * @returns {*}  The value, or undefined if not set in either scope.
 */
function readConfigValue(cfg, positionKey, key) {
  const pos = cfg.positions[positionKey];
  if (pos && pos[key] !== undefined) return pos[key];
  if (cfg.global[key] !== undefined) return cfg.global[key];
  return undefined;
}

/**
 * Where bot-config.json is, for the settings check
 * (src/lib/settings-check.js), which reads it before the app does.
 * @returns {string}
 */
function botConfigPath() {
  return _configPath();
}

module.exports = {
  compositeKey,
  botConfigPath,
  loadConfig,
  backUpSettings,
  saveConfig,
  getPositionConfig,
  getOrCreatePositionConfig,
  readConfigValue,
  readGlobalSetting,
  addManagedPosition,
  removeManagedPosition,
  migratePositionKey,
  managedKeys,
};
