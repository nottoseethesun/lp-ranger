/**
 * @file scripts/build.js
 * @description Builds LP Ranger. `npm run build` runs it for one full
 *   build. `npm run build:watch` runs it with `--watch`, and
 *   `npm run build-and-start` calls it to watch while the server runs.
 *
 *   A full build puts the fonts in place, records the version, builds the
 *   API reference, and then builds the front end: the dashboard, the User
 *   Manual and the other pages, as the server sends them.
 *
 *   Watching starts with a full build, then builds the front end again
 *   whenever one of its files changes, so reloading the browser tab shows
 *   the edit. It builds nothing else again: the API reference waits for the
 *   next full build, and a change to the server or the bot for a restart.
 *
 *   Each step is a script of its own, run in a process of its own. The
 *   settings a process has read are kept until it ends, so only a new
 *   process reads the ones just saved.
 */

"use strict";

const path = require("path");
const { spawn } = require("child_process");
const { log } = require("../src/lib/log");
const { buildBundles } = require("./build-bundles");

const ROOT = path.join(__dirname, "..");

/** What a full build does first, once, in this order. */
const ONCE = ["copy-fonts.js", "build-info.js", "build-api-doc.js"];

/** What makes the front-end files that are made from others. */
const GENERATORS = [
  "build-manual-content.js",
  "build-disclosure-content.js",
  "build-ui-tokens.js",
];

/**
 * Run one step, which says in the terminal what it did or why it failed.
 * @param {string} script  Its file in scripts/.
 * @returns {Promise<void>}  Rejects when the step fails.
 */
function runStep(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, script)], {
      cwd: ROOT,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (status) => {
      if (status === 0) resolve();
      else reject(new Error(`scripts/${script} failed`));
    });
  });
}

/**
 * Build LP Ranger in full, and with `watch` go on building the front end
 * as its files change.
 * @param {boolean} watch
 * @param {Function} [step]  Runs a step, given its script; `runStep` unless
 *   a test passes its own.
 * @param {Function} [bundle]  Builds the front end; `buildBundles` unless a
 *   test passes its own.
 * @returns {Promise<boolean>}  Settles once the full build has ended, true
 *   when it is written. Rejects when it fails, but for one case: watching,
 *   a fault in the front end gives false, and the watch goes on, to build
 *   once it is put right.
 */
async function build(watch, step = runStep, bundle = buildBundles) {
  for (const script of ONCE) await step(script);
  return bundle(watch, async () => {
    await Promise.all(GENERATORS.map((script) => step(script)));
  });
}

if (require.main === module)
  build(process.argv.includes("--watch")).catch((err) => {
    log.error("[build] %s", err.message);
    process.exit(1);
  });

module.exports = { build, runStep };
