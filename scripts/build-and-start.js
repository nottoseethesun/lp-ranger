/**
 * @file scripts/build-and-start.js
 * @description
 * `npm run build-and-start`: a full build (scripts/build.js), then the
 * server, with the build watching for as long as the server runs. An edit
 * to any front-end file, the User Manual included, is built as it is saved,
 * and reloading the browser tab shows it. An edit to the server or the bot,
 * or to a setting they read, takes a restart, and one to the API reference
 * the next full build.
 *
 * **Why this is a script and not two commands chained in package.json.**
 * npm appends everything after `--` to the end of the script line. With two
 * chained commands, `npm run build-and-start -- --help` would run the whole
 * build before the server printed its help. Asking what a command does
 * should not perform the command.
 *
 * A flag that must be seen BEFORE the first step therefore needs
 * something in front of both steps, which is this file. So does
 * `--delete-all-caches-and-logs`, which deletes all of LP Ranger's caches
 * and logs before the build, once the operator has typed YES
 * (scripts/delete-all-caches-and-logs.js), telling that step the server
 * starts after it. Run on its own, as `npm run delete-all-caches-and-logs`,
 * the step starts nothing after: the way when the headless bot is what
 * runs.
 *
 * Signals and exit codes behave as a shell's would. The server runs with
 * `stdio: "inherit"`, so the terminal talks to it directly, and Ctrl+C or
 * `npm stop` reaches `server.js` itself, which owns the PID file and the
 * shutdown handler. A failed build ends the run before the server starts.
 * Once the server ends, this process ends with its exit code, and the watch
 * ends with it.
 */

"use strict";

const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { log } = require("../src/lib/log");
const cliHelp = require("../src/server/server-cli-help");
const { build } = require("./build");
const {
  DELETE_ALL_FLAG,
  SERVER_STARTS_AFTER,
  DECLINED_EXIT,
} = require("./_delete-all-flag");

const ROOT = path.join(__dirname, "..");

/**
 * Delete all of LP Ranger's caches and logs, once the operator has typed
 * YES, in a process of its own (scripts/delete-all-caches-and-logs.js),
 * since it loads the `.env` this one must not: the server takes this
 * process's environment, and would take `.env`'s values for ones the shell
 * set. Told the server starts after it, the step says so. Any other answer
 * ends the run, with no error.
 */
function _deleteAll() {
  const deletion = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "scripts", "delete-all-caches-and-logs.js"),
      SERVER_STARTS_AFTER,
    ],
    { cwd: ROOT, stdio: "inherit" },
  );
  if (deletion.status === DECLINED_EXIT) process.exit(0);
  if (deletion.status !== 0)
    process.exit(deletion.status === null ? 1 : deletion.status);
}

/**
 * Build LP Ranger in full, start the server, and end as it ends. The build
 * goes on watching in this process.
 *
 * The server is not started by `npm start`, which would run the `prestart`
 * artifact check the build has just satisfied, and would put a second npm
 * process between the terminal and the server for no gain.
 * @param {string[]} args  The operator's flags. The server reads them, all
 *   but the one this script takes.
 * @param {Function} [buildFirst]  Builds, and goes on watching; `build`
 *   (scripts/build.js) unless a test passes its own.
 * @param {Function} [start]  Starts a program; `spawn` unless a test passes
 *   its own.
 * @param {Function} [exit]  Ends this process, given its exit code;
 *   `process.exit` unless a test passes its own.
 * @returns {Promise<void>}  Settles once the server is started. Rejects
 *   when the build failed, with no server started.
 */
async function buildAndServe(
  args,
  buildFirst = build,
  start = spawn,
  exit = process.exit,
) {
  if (!(await buildFirst(true)))
    throw new Error("The build failed, so the server was not started.");
  const server = start(
    process.execPath,
    [
      path.join(ROOT, "src", "server.js"),
      ...args.filter((a) => a !== DELETE_ALL_FLAG),
    ],
    { cwd: ROOT, stdio: "inherit" },
  );
  server.on("error", (err) => {
    log.error("[build-and-start] The server did not start: %s", err.message);
    exit(1);
  });
  server.on("exit", (status) => exit(status === null ? 1 : status));
}

/**
 * Answer `--help`, or do the work.
 * @param {string[]} args  What follows the script's name. npm has already
 *   taken its own `--` away, so these are the operator's flags.
 * @returns {Promise<void>}
 */
async function main(args) {
  if (args.includes("--help") || args.includes("-h")) {
    cliHelp("build-and-start");
    return;
  }
  if (args.includes(DELETE_ALL_FLAG)) _deleteAll();
  await buildAndServe(args);
}

if (require.main === module)
  main(process.argv.slice(2)).catch((err) => {
    log.error("[build-and-start] %s", err.message);
    process.exit(1);
  });

module.exports = { buildAndServe };
