"use strict";

/**
 * @file test/helpers/quick-bounded-reads.js
 * @description Settings of an operator's own, for one test process, in
 *   which a read asked within the budget of attempts (`boundedRead`,
 *   src/bot/bounded-read.js) waits one millisecond before it asks the
 *   same endpoint again. That is the least the timer rule allows
 *   (setting-bounds.json → `timers.minimum`), and not the wait that
 *   ships, which is seconds long: a test whose cases make such a read
 *   fail would otherwise sit through it at every repeated attempt.
 *
 *   The settings are a `bot-config-defaults.json` in a test temp folder,
 *   removed when the process exits, which src/lib/load-merged-defaults.js
 *   reads as the operator's folder (`LP_RANGER_USER_CONFIG_DIR`). The
 *   loader reads that variable when it loads, so a test calls
 *   `useQuickBoundedReads` in its own first lines, before it requires
 *   any module under src/ or any other helper.
 *
 *   A test that moves another setting for its whole run names it in the
 *   same call: `boundedReadAttemptsPerEndpoint`, to count a read's
 *   attempts at a figure other than the one that ships. A test that moves
 *   a setting between its cases writes the file again with `QUICK` among
 *   its settings, and has the settings read afresh.
 */

const fs = require("node:fs");
const path = require("node:path");
const { makeTestTempFolder } = require("../../src/lib/test-temp-folders");

/** One millisecond before an endpoint is asked again. */
const QUICK = Object.freeze({ boundedReadRetryDelayMs: 1 });

/**
 * Give this test process an operator's settings in which a bounded read
 * waits one millisecond before it asks the same endpoint again.
 *
 * @param {string} purpose  The test's name, for the folder's: letters,
 *   digits and hyphens.
 * @param {object} [more]  Other settings of bot-config-defaults.json the
 *   test moves for its whole run; none unless given.
 * @returns {string} The path of the operator's bot-config-defaults.json,
 *   for a test that writes other settings into it between its cases.
 */
function useQuickBoundedReads(purpose, more = {}) {
  const dir = makeTestTempFolder(`${purpose}-settings`);
  const file = path.join(dir, "bot-config-defaults.json");
  fs.writeFileSync(file, JSON.stringify({ ...QUICK, ...more }));
  process.env.LP_RANGER_USER_CONFIG_DIR = dir;
  return file;
}

module.exports = { QUICK, useQuickBoundedReads };
