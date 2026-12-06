"use strict";

/**
 * @file util/migration/from-0.9.9/update-099-env.js
 * @description
 * A migration step: bring `.env` up to how LP Ranger reads it.
 *
 * LP Ranger checks `.env` at startup against the list of variables it
 * reads, and reads each one by a strict rule, so two kinds of line would
 * stop the server:
 *
 *   - a variable LP Ranger does not read: `SLIPPAGE_PCT`, since slippage
 *     is two settings of each position, and `AGGREGATOR_API_KEY`, since
 *     no aggregator takes a key. The line becomes a comment, so its
 *     value stays in the file to be seen;
 *   - `DRY_RUN` or `VERBOSE` written other than `true` or `false`. Each
 *     is written `true` for 1, true or yes in any letter case
 *     (`DRY_RUN`), or for 1 (`VERBOSE`), and `false` otherwise. So an
 *     install that ran dry still runs dry, and one that sent
 *     transactions still sends them.
 *
 * The file is read and rewritten by util/migration/env-file.js, which
 * keeps each changed line as a comment, makes no copy of the file, since
 * it holds the private key, and quotes no value in the report.
 */

const { valueOf, unreadVariable, rewriteEnv } = require("../env-file");

/** The variables LP Ranger does not read, and why. */
const _UNREAD = Object.freeze({
  SLIPPAGE_PCT: "slippage is two settings of each position",
  AGGREGATOR_API_KEY: "no aggregator takes a key",
});

/** How each on/off variable's value is taken: on for these, off otherwise. */
const _READ_AS_ON = Object.freeze({
  DRY_RUN: (t) => ["1", "true", "yes"].includes(t.toLowerCase()),
  VERBOSE: (t) => t === "1",
});

/**
 * One line's replacement, and the report's line for it, or null when the
 * line stands. `s` is what the line sets.
 */
function _change(line, s, v) {
  const { prefix, name, rest } = s;
  if (Object.hasOwn(_UNREAD, name))
    return unreadVariable(line, name, _UNREAD[name], v);
  const readAs = _READ_AS_ON[name];
  const value = valueOf(rest);
  if (readAs === undefined || value === "") return null;
  if (value === "true" || value === "false") return null;
  const now = readAs(value) ? "true" : "false";
  return {
    lines: [
      `# util/migration wrote this as true or false; it was: ${line}`,
      `${prefix}${name}=${now}`,
    ],
    said: `${v("wrote", "would write")} ${name} as ${now}, since LP Ranger reads only true or false`,
  };
}

/**
 * Bring the install's `.env` up to how LP Ranger reads it.
 * @param {object} o
 * @param {string} o.root     The install's folder.
 * @param {boolean} o.dryRun  Report what would change, and change nothing.
 * @returns {string[]}  One line for each change, or none.
 */
function update099Env({ root, dryRun }) {
  return rewriteEnv({ root, dryRun }, _change);
}

module.exports = { update099Env };
