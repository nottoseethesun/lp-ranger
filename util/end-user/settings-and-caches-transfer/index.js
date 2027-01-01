"use strict";

/**
 * @file util/end-user/settings-and-caches-transfer/index.js
 * @description
 * The settings and caches transfer tool. It carries everything an
 * installation of LP Ranger keeps for its operator to another
 * installation, in the place of what that one has:
 * `npm run export-settings-and-caches` on the first, and
 * `npm run import-settings-and-caches -- <file>` on the other.
 *
 * What it carries is the wallet and the saved api keys, Telegram's bot
 * token among them, still encrypted with the wallet password; the
 * settings; the records, the rebalance log among them; and the blockchain
 * scan cache (./installation.js). The secrets in `.env` stand there
 * unencrypted, so an export leaves them out and names each. It writes one
 * `.tar.xz` file (./transfer-file.js) in
 * `app-data/util/settings-and-caches-transfer/`, readable by its owner
 * alone.
 *
 * An import checks, in order, and stops at the first check that fails:
 * that the file is a transfer file; that LP Ranger is not running here;
 * that the file is whole; that LP Ranger would start on the settings in
 * it; and that no other file is where it puts the rebalance log. Then it
 * names what this installation loses, warns when another LP Ranger version
 * wrote the file, and asks once, "Are you sure?". Only y or Y goes on: any
 * other answer, Enter too, ends the tool with nothing changed. With
 * nothing to lose and the same version, it asks nothing. Before it
 * replaces anything it saves this installation's own settings and caches
 * as a transfer file in the same folder, so importing that one goes back.
 *
 * There is no backwards compatibility: nothing here reads another
 * version's format, or changes a file from one format to another. So when
 * the two versions' formats differ, the import does not work, and that is
 * what the warning says.
 *
 * A tool under util/ writes only in its own folder under app-data/util/.
 * An import writes an installation's settings, records and caches, which
 * is its purpose, and the operator allowed it with those checks and that
 * question before it.
 *
 * Two installations with the same wallet and the same managed positions
 * would each rebalance them, and their transactions would collide. Both
 * commands say to run LP Ranger in only one.
 *
 * This file is the tool's entry point: it declares the commands, and runs
 * when started with `node`. What it shares with the blockchain scan cache
 * transfer tool is in ../_helpers.js.
 */

const fs = require("fs");
const path = require("path");
const { Command } = require("commander");
const { human } = require("../../../scripts/clear-blockchain-scan-cache");
const {
  loadEnvFile,
  setBeforeEnvFile,
} = require("../../../src/lib/env-settings");
const {
  refusedWhileRunning,
  readGivenFile,
  writeWhole,
  timeStamp,
  transferRun,
  runTool,
} = require("../_helpers");
const {
  kindOf,
  walletAddress,
  readInstallation,
  checkSettings,
  placed,
  inTheWay,
  replaceFiles,
} = require("./installation");
const {
  versionId,
  versionWords,
  sameVersion,
  packTransfer,
  openTransfer,
  readTransfer,
} = require("./transfer-file");

/** The tag every line of the tool starts with. */
const _TAG = "[settings-and-caches]";

/** The command that imports, as the operator types it. */
const _IMPORT_COMMAND = "npm run import-settings-and-caches";

/** What an operator is told of a file another LP Ranger version wrote. */
const _FORMATS_WARNING =
  "If there are configuration format or cache format differences, the " +
  "import will not work.";

/** What an import asks before anything changes. */
const _QUESTION = "Are you sure? [y/N] ";

/** The one answer that goes on, in either case. */
const _YES = "y";

/** The tool's own folder in an installation, where its files are written. */
const TOOL_FOLDER = path.join(
  "app-data",
  "util",
  "settings-and-caches-transfer",
);

/** What the help says after the commands. */
const _HELP_AFTER = `
It carries the wallet and the saved api keys, Telegram's bot token among
them, still encrypted with the wallet password; the settings, with the list
of managed positions; each position's records, today's rebalance counts and
the rebalance log; and the blockchain scan cache. Left out are the secrets
in .env, which the export names, .env's comments, the log files, the reports
of the other tools, and what a browser keeps, such as Privacy Mode.

LP Ranger must be stopped on the installation the tool runs on. Afterwards,
run LP Ranger in only one of the two: both would rebalance the same
positions.

Use the same LP Ranger version on both when you can. An import of a file
another version wrote warns you and asks first: if there are configuration
format or cache format differences, it will not work.

The program xz compresses the file: brew install xz installs it on Linux
or a Mac.

Examples:
  On the installation that has the settings:
    $ npm run export-settings-and-caches
  Copy the file it names to the other installation, and there:
    $ ${_IMPORT_COMMAND} -- ~/settings-and-caches-1.2.3-2026-12-31T21-04-33Z.tar.xz

Exit codes:
  0  the export or the import was done, or help was printed
  1  it was not: LP Ranger runs here, the file is not a whole transfer file,
     LP Ranger would not start on the settings, the question was not
     answered y, there was nothing to export, or the arguments were wrong`;

/** What the help of `import` says after its argument. */
const _IMPORT_HELP_AFTER = `
Before anything changes, it names what this installation loses, and warns
you when another LP Ranger version wrote the file. Then it asks whether you
are sure. Only y or Y goes on: any other answer, Enter too, changes nothing.
On a y, it first saves this installation's own settings and caches in
app-data/util/settings-and-caches-transfer/: import that file to go back.`;

/** The wallet some files hold, in words. */
function _walletWords(files) {
  if (!files.some((f) => kindOf(f.path) === "wallet")) return "no wallet";
  const address = walletAddress(files);
  return address === null
    ? "a wallet file LP Ranger cannot read"
    : `the wallet ${address}`;
}

/**
 * What some files of a transfer are, a line for each kind there is.
 * @param {{path: string, bytes: Buffer}[]} files
 * @returns {string}
 */
function _listed(files) {
  const of = (kind) => files.filter((f) => kindOf(f.path) === kind);
  const names = (kind) =>
    of(kind)
      .map((f) => path.posix.basename(f.path))
      .join(", ");
  const cache = of("cache");
  const size = cache.reduce((sum, f) => sum + f.bytes.length, 0);
  const lines = [_walletWords(files)];
  if (of("keys").length > 0) lines.push("the saved api keys");
  if (of("settings").length > 0) lines.push(`settings: ${names("settings")}`);
  if (of("records").length > 0) lines.push(`records: ${names("records")}`);
  if (cache.length > 0)
    lines.push(
      `the blockchain scan cache: ${cache.length} file(s), ${human(size)}`,
    );
  return lines.map((line) => `  - ${line}`).join("\n");
}

/**
 * What an operator is told when a file is not from the LP Ranger version
 * this installation runs, or when either version cannot be told.
 * @param {*} madeBy  The version the file says wrote it.
 * @param {object} run
 * @returns {string|null}  Null when the two are the same version.
 */
function _versionsDiffer(madeBy, run) {
  if (sameVersion(madeBy, run.version)) return null;
  return (
    `The file is from ${versionWords(madeBy)}, and this installation runs ` +
    `${versionWords(run.version)}. ${_FORMATS_WARNING}`
  );
}

/**
 * Write an installation's settings and caches as one transfer file in the
 * tool's own folder. Its name has the version that wrote it, and when.
 * @param {string} name  What the file's name starts with.
 * @param {{files: {path: string, bytes: Buffer}[], leftOut: string[]}} held
 *   As `readInstallation` gives them.
 * @param {object} run
 * @returns {Promise<string>}  The file's path from the installation, and
 *   its size.
 * @throws {Error} When it cannot be written, as without the program `xz`,
 *   or when one made in the same second has its name: that one may be the
 *   only copy of what it holds.
 */
async function _writeTransfer(name, { files, leftOut }, run) {
  const now = run.now();
  const folder = `${name}-${versionId(run.version)}-${timeStamp(now)}`;
  const file = path.join(run.root, TOOL_FOLDER, `${folder}.tar.xz`);
  try {
    if (fs.existsSync(file))
      throw new Error(`${file} is there already. Run this again`);
    const bytes = await packTransfer(
      { madeBy: run.version, now, files, leftOut },
      { folder, xz: run.xz },
    );
    writeWhole(file, bytes, 0o600);
    return `${path.relative(run.root, file)} (${human(bytes.length)})`;
  } catch (err) {
    throw new Error(`Nothing was written: ${err.message}.`, { cause: err });
  }
}

/**
 * Export this installation's settings and caches.
 * @param {object} run
 * @returns {Promise<number>}  The exit code.
 */
async function runExport(run) {
  if (refusedWhileRunning(run)) return 1;
  const here = readInstallation(run.root, run.env);
  if (here.files.length === 0) {
    run.warn(
      `${_TAG} Nothing to export: this installation has no settings of its ` +
        "own, no records and no blockchain scan cache.",
    );
    return 1;
  }
  const { reports } = checkSettings(here.files, run.root, run.env);
  if (reports.length > 0) {
    run.warn(
      `${_TAG} Nothing was exported: LP Ranger does not start on these ` +
        `settings. ${reports.join("\n")} Then run this again.`,
    );
    return 1;
  }
  const made = await _writeTransfer("settings-and-caches", here, run);
  run.say(
    `${_TAG} Wrote ${made}, from ${versionWords(run.version)}. ` +
      `It holds:\n${_listed(here.files)}`,
  );
  if (here.leftOut.length > 0)
    run.say(
      `${_TAG} Left out, since .env holds each unencrypted: ` +
        `${here.leftOut.join(", ")}. Set by hand, in the other ` +
        "installation's .env, each one you need there.",
    );
  run.say(
    `${_TAG} Copy the file to the other installation, which should run this ` +
      `same version, and there run:\n\n    ${_IMPORT_COMMAND} -- <the file's path>\n`,
  );
  run.say(
    `${_TAG} After that, run LP Ranger in only one of the two ` +
      "installations. Both would hold the same wallet and manage the same " +
      "positions, and each would rebalance them on its own.",
  );
  return 0;
}

/**
 * Read and open a transfer file, saying why when it cannot be.
 * @param {string} file  Its path.
 * @param {object} run
 * @returns {Promise<object|null>}  As `openTransfer` gives it, or null.
 */
async function _openFile(file, run) {
  const bytes = readGivenFile(file, run);
  if (bytes === null) return null;
  try {
    return await openTransfer(bytes, { xz: run.xz });
  } catch (err) {
    run.warn(`${_TAG} ${file} cannot be imported: ${err.message}.`);
    return null;
  }
}

/**
 * What an opened transfer file carries, held to every check an import
 * makes of it. When one fails it says why, with the two versions when they
 * differ, since that may be the reason.
 * @param {string} file  Its path.
 * @param {object} opened  As `openTransfer` gives it.
 * @param {object} run
 * @returns {{files: {path: string, bytes: Buffer}[], leftOut: string[],
 *   logPlace: string}|null}
 */
function _checkedContents(file, opened, run) {
  const refused = (why) => {
    const versions = _versionsDiffer(opened.contents.madeBy, run);
    run.warn(
      `${_TAG} ${file} cannot be imported: ${why}` +
        (versions === null ? "" : `\n${versions}`),
    );
    return null;
  };
  try {
    const { files, leftOut } = readTransfer(opened);
    const { reports, logPlace } = checkSettings(files, run.root, run.env);
    if (reports.length === 0) return { files, leftOut, logPlace };
    return refused(
      "LP Ranger does not start on the settings in it. " +
        `${reports.join("\n")} Then export them again.`,
    );
  } catch (err) {
    return refused(`${err.message}.`);
  }
}

/**
 * Say so and refuse when a file that is not this installation's own is
 * where the import puts the rebalance log.
 * @param {string[]} others  As `inTheWay` gives them.
 * @param {object} run
 * @returns {boolean}  Whether it refused.
 */
function _refusedOverOtherFile(others, run) {
  for (const other of others)
    run.warn(
      `${_TAG} The settings in the file keep the rebalance log at ${other}, ` +
        "and a file that is not this installation's is there. Move it, then " +
        "run this again. Nothing was changed.",
    );
  return others.length > 0;
}

/**
 * What this installation loses to an import, for the operator to know
 * before they answer.
 * @param {object} here  As `readInstallation` gives it.
 * @returns {string[]}  A paragraph each; none when it has nothing of its
 *   own.
 */
function _losses(here) {
  if (here.places.length === 0) return [];
  const paragraphs = [
    "The file's settings and caches take the place of this installation's " +
      `own, which are removed:\n${_listed(here.files)}`,
  ];
  if (here.files.length > 0)
    paragraphs.push(
      `They are first saved in ${TOOL_FOLDER}, as a file this command can ` +
        "import to go back.",
    );
  if (here.leftOut.length > 0)
    paragraphs.push(
      `NOT saved: ${here.leftOut.join(", ")}, which .env holds unencrypted ` +
        "and the import removes. Write down any you have nowhere else " +
        "before you answer.",
    );
  return paragraphs;
}

/**
 * Ask whether to go on, when this installation loses anything to the
 * import or the file is from another LP Ranger version. With neither,
 * there is nothing to ask.
 * @param {{here: object, madeBy: *}} about  `here` as `readInstallation`
 *   gives it, and the version the file says wrote it.
 * @param {object} run
 * @returns {Promise<boolean>}  Whether to go on.
 */
async function _sure({ here, madeBy }, run) {
  const versions = _versionsDiffer(madeBy, run);
  const warning = versions === null ? [] : [`WARNING: ${versions}`];
  const known = [..._losses(here), ...warning];
  if (known.length === 0) return true;
  const answer = await run.ask(`\n${[...known, _QUESTION].join("\n\n")}`);
  return answer.trim().toLowerCase() === _YES;
}

/**
 * Save this installation's own settings and caches before an import
 * replaces them, and say how to go back to them.
 * @param {object} here  As `readInstallation` gives it.
 * @param {object} run
 * @returns {Promise<void>}
 */
async function _saveOwn(here, run) {
  if (here.files.length === 0) return;
  const { reports } = checkSettings(here.files, run.root, run.env);
  const made = await _writeTransfer(
    "settings-and-caches-before-import",
    here,
    run,
  );
  run.say(
    `${_TAG} Saved this installation's own settings and caches to ${made}. ` +
      (reports.length === 0
        ? "To go back to them, import that file."
        : "LP Ranger does not start on those settings, so an import refuses " +
          "that file. tar -xf opens it."),
  );
}

/**
 * Import a transfer file into this installation.
 * @param {string} file  The transfer file's path.
 * @param {object} run
 * @returns {Promise<number>}  The exit code.
 */
async function runImport(file, run) {
  const opened = await _openFile(file, run);
  if (opened === null || refusedWhileRunning(run)) return 1;
  const transfer = _checkedContents(file, opened, run);
  if (transfer === null) return 1;
  const here = readInstallation(run.root, run.env);
  const incoming = placed(transfer.files, run.root, transfer.logPlace);
  if (_refusedOverOtherFile(inTheWay(incoming, here.places), run)) return 1;
  const { madeBy, madeAt } = opened.contents;
  run.say(
    `${_TAG} ${file} was written at ${madeAt} by ${versionWords(madeBy)}. ` +
      `It holds:\n${_listed(transfer.files)}`,
  );
  if (!(await _sure({ here, madeBy }, run))) {
    run.say(`${_TAG} Exiting now. Nothing was changed.`);
    return 1;
  }
  await _saveOwn(here, run);
  for (const left of replaceFiles(incoming, here.places))
    run.warn(
      `${_TAG} Could not delete ${left}. It is from the settings and caches ` +
        "that were here before: delete it yourself before LP Ranger starts.",
    );
  run.say(`${_TAG} Imported. This installation now has what the file holds.`);
  if (transfer.leftOut.length > 0)
    run.say(
      `${_TAG} The file leaves out ${transfer.leftOut.join(", ")}, which ` +
        "stood unencrypted in the .env it came from. Set by hand, in this " +
        "installation's .env, each one you need here.",
    );
  run.say(
    `${_TAG} Run LP Ranger here or in the installation the file came from, ` +
      "never in both: they hold the same wallet and manage the same " +
      "positions, and each would rebalance them on its own.",
  );
  return 0;
}

/**
 * Declare the tool's commands.
 * @param {object} run  What every command works with (`transferRun`), with
 *   the environment, `env`, and the program `xz`.
 * @param {(code: number) => void} done  Takes a command's exit code.
 * @returns {Command}
 */
function buildProgram(run, done) {
  const program = new Command()
    .name("settings-and-caches-transfer")
    .description(
      "Carry the settings and caches of one LP Ranger installation to\n" +
        "another, in the place of the other's own.",
    )
    .exitOverride()
    .configureOutput({ writeOut: run.write, writeErr: run.writeError })
    .addHelpText("after", _HELP_AFTER)
    .allowExcessArguments(false);
  program
    .command("export")
    .description("write this installation's settings and caches to one file")
    .allowExcessArguments(false)
    .action(async () => done(await runExport(run)));
  program
    .command("import")
    .description(
      "put an exported file's settings and caches in the place of this " +
        "installation's own",
    )
    .argument("<file>", "the file an export wrote")
    .addHelpText("after", _IMPORT_HELP_AFTER)
    .allowExcessArguments(false)
    .action(async (file) => done(await runImport(file, run)));
  return program;
}

/**
 * The environment the tool was started from, which goes over a `.env`
 * file's settings as it does for LP Ranger. What this installation's own
 * `.env` put into the process as it was loaded is taken out again, or an
 * import would hold it over the settings of the file it reads.
 * @returns {object}
 */
function _environment() {
  loadEnvFile();
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => setBeforeEnvFile(name)),
  );
}

/**
 * Run the tool.
 * @param {string[]} [argv]  Arguments after the node/script pair.
 * @param {object} [seams]  What a test replaces: what `transferRun`
 *   takes; `env`, the environment; and `xz`, the program that compresses.
 * @returns {Promise<number>}  The exit code.
 */
async function main(argv = process.argv.slice(2), seams = {}) {
  return runTool(buildProgram, argv, {
    ...transferRun(_TAG, seams),
    env: seams.env ?? _environment(),
    xz: seams.xz ?? "xz",
  });
}

if (require.main === module) {
  main().then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error) => {
      console.error(`${_TAG} ${error.message}`);
      process.exitCode = 1;
    },
  );
}

module.exports = { TOOL_FOLDER, buildProgram, main, runExport, runImport };
