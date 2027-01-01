"use strict";

/**
 * @file util/end-user/_helpers.js
 * @module endUserHelpers
 * @description
 * What the transfer tools under util/end-user/ share: the blockchain scan
 * cache transfer tool (./blockchain-scan-cache-transfer/) and the settings
 * and caches transfer tool (./settings-and-caches-transfer/). Each exports
 * from one LP Ranger installation to one file, and imports that file into
 * another. So both refuse, in the same words, while LP Ranger runs; tell
 * alike whether two versions are of one commit; and read, write and run
 * alike. What an import does with a file another version wrote is each
 * tool's own rule.
 *
 * What a command works with is its run (`transferRun`): the tag its lines
 * start with, the installation's folder and version, how a running
 * LP Ranger is found, how a question is asked, and where lines go. A test
 * replaces any of them.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { CommanderError } = require("commander");
const { getBuildInfo } = require("../../src/server/build-info");
const { isPlainObject } = require("../../src/lib/plain-object");
const {
  runningPrograms,
  askTerminal,
} = require("../../scripts/delete-all-caches-and-logs");

/**
 * Whether a version names a commit.
 * @param {*} v  As `getBuildInfo` gives it (src/server/build-info.js), or
 *   as a transfer file says.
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
 * Whether two versions are of one commit, known for both. Git shortens a
 * commit's hash to a length that grows with the repository, so a shallow
 * clone names it by fewer characters than a whole one: the two are the
 * same when one starts with the other. A development checkout counts as
 * its commit, whatever it holds that is not committed.
 *
 * @param {*} a
 * @param {*} b
 * @returns {boolean}
 */
function sameCommit(a, b) {
  return (
    versionKnown(a) &&
    versionKnown(b) &&
    (a.commit.startsWith(b.commit) || b.commit.startsWith(a.commit))
  );
}

/**
 * Say so and refuse when LP Ranger runs in this installation: the server,
 * the headless bot, or a process this cannot tell apart from one.
 * @param {object} run
 * @returns {boolean}  Whether it refused.
 */
function refusedWhileRunning(run) {
  const { server, bot, unknown } = run.running();
  if (server !== null)
    run.warn(
      `${run.tag} LP Ranger's server is running here (PID ${server}), and it ` +
        "must be stopped first: npm run gentle-stop stops it once nothing " +
        "is under way. Then run this again.",
    );
  if (bot !== null)
    run.warn(
      `${run.tag} LP Ranger's headless bot is running here (PID ${bot}), and ` +
        `it must be stopped first: kill -USR2 ${bot} stops it once nothing ` +
        "is under way, and Ctrl+C in its terminal stops it at once. Then " +
        "run this again.",
    );
  for (const which of unknown)
    run.warn(
      `${run.tag} ${which} may be LP Ranger, and this cannot tell. If ` +
        "LP Ranger runs here, it must be stopped first. Then run this again.",
    );
  return server !== null || bot !== null || unknown.length > 0;
}

/**
 * The bytes of the file an import is given, saying why when it cannot be
 * read.
 * @param {string} file
 * @param {object} run
 * @returns {Buffer|null}
 */
function readGivenFile(file, run) {
  try {
    return fs.readFileSync(file);
  } catch (err) {
    run.warn(`${run.tag} Cannot read ${file}: ${err.message}`);
    return null;
  }
}

/**
 * Write a file whole: to a file beside it, then renamed over it.
 * @param {string} file
 * @param {Buffer} bytes
 * @param {number} [mode]  Its permission bits; the process's default
 *   without one.
 */
function writeWhole(file, bytes, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const beside = `${file}.tmp`;
  try {
    fs.writeFileSync(beside, bytes, mode === undefined ? {} : { mode });
    fs.renameSync(beside, file);
  } catch (err) {
    fs.rmSync(beside, { force: true });
    throw err;
  }
}

/**
 * The sha256 of some bytes, in hex.
 * @param {Buffer} bytes
 * @returns {string}
 */
function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * A time as a transfer file's name has it: to the second, in UTC.
 * @param {Date} at
 * @returns {string}
 */
function timeStamp(at) {
  return `${at.toISOString().slice(0, 19).replaceAll(":", "-")}Z`;
}

/**
 * What every command of a transfer tool works with. A test replaces any
 * of it.
 * @param {string} tag  The tag every line of the tool starts with.
 * @param {object} seams  What a test replaces: `root`, the installation's
 *   folder; `version`; `running`, which finds a running LP Ranger; `ask`,
 *   which answers a question; `now`; `say`, `warn`, `write` and
 *   `writeError`, where output goes.
 * @returns {object}  The run.
 */
function transferRun(tag, seams) {
  const root = seams.root ?? process.cwd();
  return {
    tag,
    root,
    version: seams.version ?? getBuildInfo(),
    running: seams.running ?? (() => runningPrograms(root)),
    ask: seams.ask ?? askTerminal,
    now: seams.now ?? (() => new Date()),
    say: seams.say ?? ((line) => console.log(line)),
    warn: seams.warn ?? ((line) => console.error(line)),
    write: seams.write ?? ((text) => process.stdout.write(text)),
    writeError: seams.writeError ?? ((text) => process.stderr.write(text)),
  };
}

/**
 * Run a transfer tool's command line.
 * @param {(run: object, done: (code: number) => void) =>
 *   import("commander").Command} declare  Declares the tool's commands,
 *   each handing its exit code to `done`.
 * @param {string[]} argv  The arguments after the node/script pair.
 * @param {object} run  As `transferRun` gives it.
 * @returns {Promise<number>}  The exit code.
 */
async function runTool(declare, argv, run) {
  let exitCode = 0;
  const program = declare(run, (code) => {
    exitCode = code;
  });
  try {
    await program.parseAsync(argv, { from: "user" });
  } catch (thrown) {
    if (thrown instanceof CommanderError) return thrown.exitCode;
    run.warn(`${run.tag} ${thrown.message}`);
    return 1;
  }
  return exitCode;
}

module.exports = {
  versionKnown,
  sameCommit,
  refusedWhileRunning,
  readGivenFile,
  writeWhole,
  sha256,
  timeStamp,
  transferRun,
  runTool,
};
