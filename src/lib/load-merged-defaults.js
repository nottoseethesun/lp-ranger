/**
 * @file src/lib/load-merged-defaults.js
 * @module loadMergedDefaults
 * @description
 * Two-layer config loader for the layered-override pattern:
 *
 *   1. Shipped defaults live under `app-config/app-defaults-for-user-configurable/`
 *      (tracked by git, overwritten on every tarball upgrade).
 *   2. Per-install user overrides live under `app-config/user-configurable/`
 *      (gitignored — preserved across tarball upgrades).
 *
 * Filenames in the two directories match 1:1.  When a consumer asks for
 * a tunable file, this module reads the shipped defaults first, then
 * (if a matching user file exists) deep-merges the user file on top
 * with user values winning on every key.  Arrays REPLACE rather than
 * merge — merging arrays at the index level is rarely what callers
 * want.
 *
 * The shipped defaults file is REQUIRED — a missing or malformed
 * defaults file throws because that means the install is broken.  The
 * user override is OPTIONAL — its absence is the normal case (the user
 * accepts every default).  A user file that cannot be read, or is not
 * valid JSON, is told as every file failure is (src/lib/file-problem.js),
 * and this read answers with the shipped defaults.  In the server or the
 * headless bot the telling stops LP Ranger; a script such as `npm stop`
 * sets no stop, so it logs the failure and still runs.  The server and
 * the bot refuse to start on such a file before they read anything
 * (src/lib/settings-check.js).
 *
 * Each file is read once and the parsed result is kept for the life of
 * the process, frozen all the way down.  Every file loaded here is
 * operator-tunable plumbing documented as taking effect on restart, and
 * its readers include a poll cycle and per-request paths; caching here
 * rather than in each reader is what gives that guarantee to readers
 * not yet written.  `_resetMemoForTests` is how a test stands in for
 * the restart.
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { tellFileProblem } = require("./file-problem");

const _APP_CONFIG_DIR = path.join(__dirname, "..", "..", "app-config");

/**
 * Absolute path to the shipped-defaults directory.
 *
 * `LP_RANGER_DEFAULTS_DIR` redirects it, for the tests alone, as
 * `LP_RANGER_USER_CONFIG_DIR` below redirects the operator's directory.
 * A test that has to replace or remove a shipped file, to show how its
 * reader copes, does so in a copy of its own rather than in the tracked
 * file that every other test process, and the next `npm start`, reads.
 * Read once, at module load.
 */
const DEFAULTS_DIR = process.env.LP_RANGER_DEFAULTS_DIR
  ? path.resolve(process.env.LP_RANGER_DEFAULTS_DIR)
  : path.join(_APP_CONFIG_DIR, "app-defaults-for-user-configurable");

/**
 * Absolute path to the per-install user-overrides directory.
 *
 * `LP_RANGER_USER_CONFIG_DIR` redirects it, and exists for the tests
 * alone — nothing ships that sets it, and an operator has no reason to.
 * The tests need it because this directory is ONE directory shared by
 * every process on the machine, while the test runner starts a separate
 * process per file and runs 24 at once. A test that writes a deliberately
 * bad override here to prove the reader refuses it is, for as long as
 * that file exists, corrupting the config of 23 unrelated test processes
 * — and one of them requiring `src/lib/config.js` in that window takes the
 * startup throw and fails for a reason that has nothing to do with it.
 * That is a real intermittent, seen once in CI and not reproducible on
 * demand. Pointing each such test at its own directory removes the
 * shared resource rather than narrowing the window.
 *
 * Read once, at module load: the path a process reads its config from
 * must not change underneath it mid-run.
 */
const USER_DIR = process.env.LP_RANGER_USER_CONFIG_DIR
  ? path.resolve(process.env.LP_RANGER_USER_CONFIG_DIR)
  : path.join(_APP_CONFIG_DIR, "user-configurable");

/**
 * Recursively strip top-level and nested keys beginning with `_` from
 * parsed JSON.  JSON has no comment syntax; the project-wide convention
 * is `_comment`-prefixed keys carry documentation that no consumer wants
 * in the data flow.  Exported for the settings check
 * (src/lib/settings-check.js), which reads each file as this module does.
 * @param {*} node
 * @returns {*} A fresh object; an array comes back as a fresh array of
 *   its entries, each stripped the same way; primitives pass through
 *   unchanged.
 */
function stripDocKeys(node) {
  if (Array.isArray(node)) return node.map(stripDocKeys);
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith("_")) continue;
    out[k] = stripDocKeys(v);
  }
  return out;
}

/**
 * Deep-merge `user` on top of `defaults`.  Plain-object branches
 * recurse; arrays REPLACE; everything else takes the user value when
 * present.  Exported for the settings check, which merges an operator's
 * copy as this module does.
 * @param {*} defaults
 * @param {*} user
 * @returns {*} A fresh object — neither argument is mutated.
 */
function deepMerge(defaults, user) {
  if (user === undefined) return defaults;
  if (user === null) return null;
  if (Array.isArray(user)) return [...user];
  if (typeof user !== "object") return user;
  if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)) {
    return { ...user };
  }
  const out = { ...defaults };
  for (const [key, val] of Object.entries(user)) {
    out[key] = deepMerge(defaults[key], val);
  }
  return out;
}

/*- Read + parse the shipped defaults file.  Throws with a clear
 *  message on either read or parse failure — these are install errors
 *  and should fail loudly.  The error carries the file's path (`path`)
 *  and the error met (`cause`), so a caller that tells it
 *  (src/lib/file-problem.js) names the file and the real cause: not
 *  there, its permissions, or JSON that is not valid. */
function _readDefaults(filename) {
  const p = path.join(DEFAULTS_DIR, filename);
  let raw;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch (err) {
    throw Object.assign(
      new Error(
        `[load-merged-defaults] Cannot read shipped defaults at ${p}: ` +
          err.message,
        { cause: err },
      ),
      { path: p },
    );
  }
  try {
    return stripDocKeys(JSON.parse(raw));
  } catch (err) {
    throw Object.assign(
      new Error(
        `[load-merged-defaults] Malformed shipped defaults JSON at ${p}: ` +
          err.message,
        { cause: err },
      ),
      { path: p },
    );
  }
}

/*- Read + parse the optional user override file.  Returns `undefined`
 *  if the file is absent (normal case).  A read or parse failure is told
 *  as every file failure is (src/lib/file-problem.js), with its cause,
 *  which stops LP Ranger (the user's ruling, 2026-11-27: "LP Ranger
 *  always exits gracefully ... if any json file is not valid"); until the
 *  exit the consumer goes on with the shipped defaults.  The startup
 *  check refuses such a file before this runs at a start. */
function _readUserOverride(filename) {
  const p = path.join(USER_DIR, filename);
  if (!fs.existsSync(p)) return undefined;
  let raw;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch (err) {
    tellFileProblem({ doing: "read", file: p, err });
    return undefined;
  }
  try {
    return stripDocKeys(JSON.parse(raw));
  } catch (err) {
    tellFileProblem({ doing: "read", file: p, err });
    return undefined;
  }
}

/**
 * Read the shipped defaults for `filename` and deep-merge any
 * matching user override on top.  User values win.  Throws when the
 * shipped defaults file is missing or malformed.  Logs and falls
 * back to shipped defaults on user-file read/parse errors.
 * @param {string} filename  Bare filename, e.g. `"chains.json"`.
 * @returns {object}  The merged config object.
 */
/*- One read per file, held for the life of the process.
 *
 *  Every config file this loads is operator-tunable plumbing that the
 *  docs describe as taking effect on restart, and its readers include a
 *  poll cycle and per-request paths. Memoizing here rather than in each
 *  reader is what makes that true for readers not yet written: a new
 *  one gets the guarantee by calling this, without having to remember
 *  to cache. Results are frozen because callers now share one object.
 *  `deepMerge` is pure, so a frozen shipped default is safe as its
 *  left-hand side. */
const _merged = new Map();
const _shipped = new Map();

/**
 * Freeze a config object and everything under it.
 *
 * Shallow freezing would leave the nested objects — `chains.json`'s
 * `rpc`, `contracts` and `aggregator` among them — writable and, now
 * that one object is handed to every caller, shared. A single stray
 * assignment would then change that value for the whole process, for
 * its whole life, silently and from anywhere. Freezing all the way
 * down turns that into a throw at the assignment.
 *
 * Costs one recursive walk per file, once.
 *
 * @param {*} node
 * @returns {*} The same node, frozen.
 */
function _freezeDeep(node) {
  if (node && typeof node === "object" && !Object.isFrozen(node)) {
    Object.freeze(node);
    for (const value of Object.values(node)) _freezeDeep(value);
  }
  return node;
}

function loadMergedDefaults(filename) {
  if (_merged.has(filename)) return _merged.get(filename);
  const defaults = _readDefaults(filename);
  const user = _readUserOverride(filename);
  const out = _freezeDeep(
    user === undefined ? defaults : deepMerge(defaults, user),
  );
  _merged.set(filename, out);
  return out;
}

/**
 * Read ONLY the shipped defaults for `filename` (no user overlay).
 * Use this for the trustworthy baseline that consumers fall back to
 * when an operator's live user-override value fails per-key
 * validation.  Throws when the shipped defaults file is missing or
 * malformed — same install-error semantics as `loadMergedDefaults`.
 * @param {string} filename  Bare filename, e.g. `"chains.json"`.
 * @returns {object}  The shipped-defaults object.
 */
function loadShippedDefaults(filename) {
  if (_shipped.has(filename)) return _shipped.get(filename);
  const out = _freezeDeep(_readDefaults(filename));
  _shipped.set(filename, out);
  return out;
}

/** Forget every memoized file, so the next read goes to disk (tests only). */
function _resetMemoForTests() {
  _merged.clear();
  _shipped.clear();
}

module.exports = {
  loadMergedDefaults,
  loadShippedDefaults,
  stripDocKeys,
  deepMerge,
  _resetMemoForTests,
  DEFAULTS_DIR,
  USER_DIR,
};
