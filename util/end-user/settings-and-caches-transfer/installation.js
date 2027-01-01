"use strict";

/**
 * @file util/end-user/settings-and-caches-transfer/installation.js
 * @module installation
 * @description
 * An installation's settings and caches as files: reading them for an
 * export, checking an export's before an import, and putting them in the
 * place of an installation's own.
 *
 * A transfer names each file by its place in an installation, and may
 * hold these and no other (`isCarriedPath`):
 *   - the wallet, `wallet.json`, and the copy a save of it writes first;
 *   - what LP Ranger itself keeps, as `npm run clean` names it
 *     (`STATE_FILES`, scripts/clean.js): bot-config.json with the managed
 *     positions, the api keys, each position's records, and today's
 *     rebalance counts;
 *   - the operator's copies of the settings files LP Ranger ships
 *     (`isOverridable`, src/lib/settings-check.js);
 *   - `.env`, less its secrets and its comments (`carriedEnv`);
 *   - the rebalance log, under one name wherever the settings keep it;
 *   - the blockchain scan cache (`readCacheFiles`,
 *     ../blockchain-scan-cache-transfer/transfer.js).
 *
 * An import removes the same files, and every other file in the scan
 * cache folder, as `npm run clear-blockchain-scan-cache` does. Any other
 * file an operator keeps in the installation is neither carried nor
 * removed.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const dotenv = require("dotenv");
const { STATE_FILES } = require("../../../scripts/clean");
const {
  clearScanCache,
} = require("../../../scripts/clear-blockchain-scan-cache");
const { ENV_SETTINGS } = require("../../../src/lib/env-settings");
const {
  LEDGERS_FOLDER,
} = require("../../../src/lib/lp-position-accounting-ledger-names");
const {
  rebalanceLogSetting,
} = require("../../../src/lib/rebalance-log-setting");
const {
  isOverridable,
  resolveSettings,
  startUpReports,
} = require("../../../src/lib/settings-check");
const {
  SETTINGS_FILE_SCHEMAS,
} = require("../../../src/lib/settings-file-rules");
const {
  readCacheFiles,
} = require("../blockchain-scan-cache-transfer/transfer");
const {
  isCachePath,
} = require("../blockchain-scan-cache-transfer/transfer-file");

/** The folder of the operator's settings, in an installation. */
const _SETTINGS = "app-config/user-configurable";

/** The folder of what LP Ranger records, in an installation. */
const _DATA = "app-data";

/** The scan cache's folder. */
const _SCAN_CACHE = `${_DATA}/scan-cache`;

/** The environment file. */
const _ENV_FILE = ".env";

/** The rebalance log's name in a transfer, wherever an installation keeps it. */
const _REBALANCE_LOG = `${_DATA}/rebalance_log.json`;

/** The saved api keys: the price services', and Telegram's bot token. */
const _API_KEYS = `${_SETTINGS}/api-keys.json`;

/**
 * The wallet: its file, and the copy a save writes first, which LP Ranger
 * reads the wallet from when the file is missing or damaged
 * (src/lib/wallet-manager.js).
 */
const _WALLET_FILES = Object.freeze([
  `${_SETTINGS}/wallet.json`,
  `${_SETTINGS}/wallet.json.tmp`,
]);

/** The quotes a value in `.env` may stand in, the plainest first. */
const _QUOTES = Object.freeze(["'", "`", '"']);

/** Permission for the owner alone, for a new file that replaces none. */
const _OWNER_ONLY = 0o600;

/**
 * Whether a file's path, as a transfer gives it, is one a transfer may
 * hold. Every other is refused, so no file of a transfer is ever written
 * anywhere else.
 * @param {string} p
 * @returns {boolean}
 */
function isCarriedPath(p) {
  if (p === _ENV_FILE || p === _REBALANCE_LOG) return true;
  if (_WALLET_FILES.includes(p) || STATE_FILES.includes(p)) return true;
  if (p.startsWith(`${_SETTINGS}/`))
    return isOverridable(p.slice(_SETTINGS.length + 1));
  return (
    p.startsWith(`${_SCAN_CACHE}/`) &&
    isCachePath(p.slice(_SCAN_CACHE.length + 1))
  );
}

/**
 * What a transfer's file is to the operator.
 * @param {string} p  A path a transfer may hold (`isCarriedPath`).
 * @returns {"wallet"|"keys"|"settings"|"records"|"cache"}
 */
function kindOf(p) {
  if (_WALLET_FILES.includes(p)) return "wallet";
  if (p === _API_KEYS) return "keys";
  if (p.startsWith(`${_SCAN_CACHE}/`)) return "cache";
  return p.startsWith(`${_DATA}/`) ? "records" : "settings";
}

/**
 * The address of the wallet some files hold, which stands in them
 * unencrypted.
 * @param {{path: string, bytes: Buffer}[]} files
 * @returns {string|null}  Null when they hold no wallet LP Ranger can read.
 */
function walletAddress(files) {
  for (const p of _WALLET_FILES) {
    const file = files.find((f) => f.path === p);
    if (file === undefined) continue;
    try {
      const { address } = JSON.parse(file.bytes.toString("utf8"));
      if (typeof address === "string") return address;
    } catch {
      // Not JSON, as a save cut short leaves it: the copy is next.
    }
  }
  return null;
}

/**
 * Whether a variable of `.env` is a secret, which stands there
 * unencrypted, and so which no transfer carries.
 * @param {*} name
 * @returns {boolean}
 */
function isSecretVariable(name) {
  return (
    Object.hasOwn(ENV_SETTINGS, name) && ENV_SETTINGS[name].secret === true
  );
}

/** Where a transfer's path lies in a folder laid out as an installation. */
const _at = (root, p) => path.join(root, ...p.split("/"));

/** A file's bytes, or null when there is no such file. */
function _bytesOf(file) {
  try {
    return fs.readFileSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

/**
 * A variable as a line of `.env` that dotenv reads back to the same value.
 * @param {string} name
 * @param {string} value
 * @returns {string}
 * @throws {Error} When the value holds every quote, so none can hold it.
 */
function _envLine(name, value) {
  if (/^[^\s#'"`]*$/.test(value)) return `${name}=${value}\n`;
  const quote = _QUOTES.find((q) => !value.includes(q));
  if (quote === undefined)
    throw new Error(`.env sets ${name} to a value no quotes can hold`);
  return `${name}=${quote}${value}${quote}\n`;
}

/**
 * What a transfer carries of a `.env` file: a line for each variable it
 * sets, the secrets left out. No comment is carried either, since one may
 * hold a key taken out of use.
 * @param {string} text  The file.
 * @returns {{text: string, leftOut: string[]}}  `leftOut` names each
 *   secret it sets.
 */
function carriedEnv(text) {
  const set = Object.entries(dotenv.parse(text)).filter(
    ([, value]) => value.trim() !== "",
  );
  return {
    text: set
      .filter(([name]) => !isSecretVariable(name))
      .map(([name, value]) => _envLine(name, value))
      .join(""),
    leftOut: set.map(([name]) => name).filter(isSecretVariable),
  };
}

/**
 * Where the settings in a folder laid out as an installation are, for the
 * checks LP Ranger makes of them as it starts.
 * @param {string} folder
 * @param {object} env  The environment, which goes over `.env` as it does
 *   for LP Ranger.
 * @returns {object}  As `startUpReports` takes it.
 */
function _settingsIn(folder, env) {
  return {
    userDir: _at(folder, _SETTINGS),
    envFile: _at(folder, _ENV_FILE),
    env,
    botConfigFile: _at(folder, `${_SETTINGS}/bot-config.json`),
    recordsFile: _at(folder, `${_DATA}/position-records.json`),
    ledgersDir: _at(folder, `${_SCAN_CACHE}/${LEDGERS_FOLDER}`),
  };
}

/**
 * Where the settings in a folder keep the rebalance log: the place
 * LP Ranger ships when they name none, as a copy of app-runtime.json it
 * refuses to start on may.
 * @param {object} where  As `_settingsIn` gives it.
 * @param {string} root  The installation the settings are for, which a
 *   relative path starts from.
 * @returns {string}  An absolute path.
 */
function _logPlace(where, root) {
  const { shipped, resolved, env } = resolveSettings(where);
  const named = resolved["app-runtime.json"]?.log?.file;
  const setting =
    typeof named === "string" ? named : shipped["app-runtime.json"].log.file;
  return path.resolve(root, rebalanceLogSetting(setting, env));
}

/**
 * An installation's settings and caches.
 * @param {string} root  The installation's folder.
 * @param {object} env  The environment.
 * @returns {{files: {path: string, bytes: Buffer}[], leftOut: string[],
 *   places: string[]}}  `files`, what a transfer carries of it; `leftOut`,
 *   the secrets its `.env` sets, which none does; and `places`, every file
 *   an import removes.
 */
function readInstallation(root, env) {
  const copies = Object.keys(SETTINGS_FILE_SCHEMAS).filter(isOverridable);
  const kept = [
    ..._WALLET_FILES,
    ...STATE_FILES,
    ...copies.map((name) => `${_SETTINGS}/${name}`),
  ].map((p) => ({ path: p, place: _at(root, p) }));
  kept.push({
    path: _REBALANCE_LOG,
    place: _logPlace(_settingsIn(root, env), root),
  });
  const there = kept
    .map((f) => ({ ...f, bytes: _bytesOf(f.place) }))
    .filter((f) => f.bytes !== null);
  const scanDir = _at(root, _SCAN_CACHE);
  const files = [
    ...there.map((f) => ({ path: f.path, bytes: f.bytes })),
    ...readCacheFiles(scanDir).map((f) => ({
      path: `${_SCAN_CACHE}/${f.path}`,
      bytes: f.bytes,
    })),
  ];
  const places = [
    ...there.map((f) => f.place),
    ...clearScanCache({ dryRun: true, dir: scanDir }).files,
  ];
  const envBytes = _bytesOf(_at(root, _ENV_FILE));
  if (envBytes === null) return { files, leftOut: [], places };
  const { text, leftOut } = carriedEnv(envBytes.toString("utf8"));
  if (text !== "") files.push({ path: _ENV_FILE, bytes: Buffer.from(text) });
  return { files, leftOut, places: [...places, _at(root, _ENV_FILE)] };
}

/**
 * Hold a transfer's settings to the checks LP Ranger makes as it starts
 * (`startUpReports`, src/lib/settings-check.js), and find where they keep
 * the rebalance log. They are read from a temporary folder of this call's
 * own, which only its owner may open, so nothing in an installation
 * changes. The wallet and the api keys are not written there: the checks
 * read neither.
 *
 * @param {{path: string, bytes: Buffer}[]} files  The transfer's.
 * @param {string} root  The installation they are for.
 * @param {object} env  The environment.
 * @returns {{reports: string[], logPlace: string}}  `reports`, what
 *   LP Ranger would print as it refused to start, naming each file by its
 *   place in an installation; none when it would start.
 */
function checkSettings(files, root, env) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lp-ranger-transfer-"));
  try {
    for (const f of files) {
      if (["wallet", "keys"].includes(kindOf(f.path))) continue;
      const file = _at(folder, f.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, f.bytes);
    }
    const where = _settingsIn(folder, env);
    const shown = path.relative(process.cwd(), folder) + path.sep;
    return {
      reports: startUpReports(where).map((r) => r.replaceAll(shown, "")),
      logPlace: _logPlace(where, root),
    };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Each file of a transfer with the place it goes to in an installation.
 * @param {{path: string, bytes: Buffer}[]} files
 * @param {string} root
 * @param {string} logPlace  The rebalance log's (`checkSettings`).
 * @returns {{place: string, bytes: Buffer}[]}
 */
function placed(files, root, logPlace) {
  return files.map((f) => ({
    place: f.path === _REBALANCE_LOG ? logPlace : _at(root, f.path),
    bytes: f.bytes,
  }));
}

/**
 * The files an import would write over that are not the installation's
 * own, so that it would neither name nor save them first. Only the
 * rebalance log can find one: settings may keep it anywhere on the
 * computer. A file there that is the same as the transfer's is no loss.
 * @param {{place: string, bytes: Buffer}[]} incoming  As `placed` gives it.
 * @param {string[]} places  The installation's own (`readInstallation`).
 * @returns {string[]}
 */
function inTheWay(incoming, places) {
  return incoming
    .filter(({ place, bytes }) => {
      if (places.includes(place)) return false;
      const there = _bytesOf(place);
      return there !== null && !there.equals(bytes);
    })
    .map(({ place }) => place);
}

/** The permission bits for a file put at `place`: those of the one there. */
function _modeFor(place) {
  const there = fs.statSync(place, { throwIfNoEntry: false });
  return there === undefined ? _OWNER_ONLY : there.mode & 0o777;
}

/**
 * Write a file's bytes beside its place, under a name LP Ranger reads
 * nowhere, with the permissions it will have there.
 * @param {{place: string, bytes: Buffer}} file
 * @returns {{beside: string, place: string}}
 */
function _writeBeside({ place, bytes }) {
  const folder = path.dirname(place);
  const beside = path.join(folder, `.${path.basename(place)}.importing`);
  fs.mkdirSync(folder, { recursive: true });
  try {
    fs.writeFileSync(beside, bytes, { mode: _OWNER_ONLY, flush: true });
    fs.chmodSync(beside, _modeFor(place));
  } catch (err) {
    fs.rmSync(beside, { force: true });
    throw err;
  }
  return { beside, place };
}

/**
 * Put a transfer's files in the place of an installation's own. Every new
 * file is on the disk before the first old one goes; then each takes its
 * place, over the old one when there is one; and the old files that none
 * replaced are deleted.
 *
 * @param {{place: string, bytes: Buffer}[]} incoming  As `placed` gives it.
 * @param {string[]} places  The installation's own (`readInstallation`).
 * @returns {string[]}  Each old file that could not be deleted, and why.
 * @throws {Error} When a new file cannot be written, as on a full disk, or
 *   cannot take its place, saying whether anything was changed.
 */
function replaceFiles(incoming, places) {
  const written = [];
  let changed = false;
  try {
    for (const file of incoming) written.push(_writeBeside(file));
    for (const { beside, place } of written) {
      fs.renameSync(beside, place);
      changed = true;
    }
  } catch (err) {
    for (const { beside } of written) fs.rmSync(beside, { force: true });
    throw new Error(
      changed
        ? `The import stopped part way, so some files are the old ones: ${err.message}. Run it again.`
        : `Nothing was changed: ${err.message}`,
      { cause: err },
    );
  }
  const replaced = new Set(written.map(({ place }) => place));
  const left = [];
  for (const place of places) {
    if (replaced.has(place)) continue;
    try {
      fs.unlinkSync(place);
    } catch (err) {
      left.push(`${place} (${err.message})`);
    }
  }
  return left;
}

module.exports = {
  isCarriedPath,
  kindOf,
  walletAddress,
  isSecretVariable,
  carriedEnv,
  readInstallation,
  checkSettings,
  placed,
  inTheWay,
  replaceFiles,
};
