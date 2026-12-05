"use strict";

/**
 * @file util/end-user/blockchain-scan-cache-transfer/index.js
 * @description
 * The blockchain scan cache transfer tool. It carries what LP Ranger read
 * from the blockchain and the price services from one installation to
 * another of the same version, so the other need not read it again:
 * `npm run export-blockchain-scan-cache` on the first, and
 * `npm run import-blockchain-scan-cache -- <file>` on the other. Old
 * prices are why: a price service may give no price older than its plan
 * reaches, so a price read once may never be read again.
 *
 * What it carries is what `npm run clear-blockchain-scan-cache` removes,
 * with the records a scan builds from it (./transfer.js). An export writes
 * one transfer file (./transfer-file.js) in
 * `app-data/util/blockchain-scan-cache-transfer/`. An import checks, in
 * order, and stops at the first check that fails: that the file is a
 * transfer file; that this installation's LP Ranger version wrote it;
 * that LP Ranger is not running here; and that the file is whole. Then it
 * asks up to two questions, each answered no by Enter, and a no ends the
 * tool with nothing changed: whether to clear this installation's
 * blockchain scan cache, when it holds anything; and whether to overwrite
 * what is in the way, when the import would overwrite a record the clear
 * leaves. Both come before anything changes.
 *
 * A tool under util/ writes only in its own folder under app-data/util/.
 * An import writes into app-data/scan-cache/ and the records file, which
 * is its purpose, and the operator allowed it on two conditions: that the
 * tool refuses while LP Ranger runs, the server or the headless bot, and
 * that it asks those questions first.
 *
 * This file is the tool's entry point: it declares the commands, and runs
 * when started with `node`.
 */

const fs = require("fs");
const path = require("path");
const { Command, CommanderError } = require("commander");
const { scanCacheDir } = require("../../../src/lib/scan-cache-dir");
const { parseCompositeKey } = require("../../../src/lib/composite-key");
const { getBuildInfo } = require("../../../src/server/build-info");
const { human } = require("../../../scripts/clear-blockchain-scan-cache");
const {
  runningPrograms,
  askTerminal,
} = require("../../../scripts/delete-all-caches-and-logs");
const { exportScanCache, planImport, applyImport } = require("./transfer");
const {
  openTransferFile,
  readTransferContents,
  sameVersion,
  versionKnown,
  describeVersion,
} = require("./transfer-file");

/** The tag every line of the tool starts with. */
const _TAG = "[scan-cache-transfer]";

/** The command that imports, as the operator types it. */
const _IMPORT_COMMAND = "npm run import-blockchain-scan-cache";

/** The answers a question takes as yes; any other, Enter's too, is no. */
const _YES = Object.freeze(["y", "yes"]);

/** The operator's name for each record an import may find in the way. */
const _RECORD_NAMES = Object.freeze({ compoundHistory: "compound history" });

/** What the help says after the commands. */
const _HELP_AFTER = `
It carries what npm run clear-blockchain-scan-cache removes: every file in
app-data/scan-cache/, the LP Position Accounting Ledgers included, and
each position's records a scan builds, in app-data/position-records.json.
The settings, the wallet, the api keys and the rebalance log stay where
they are.

Both installations must run the same LP Ranger version, and LP Ranger must
be stopped on the installation the tool runs on.

Examples:
  On the installation that has the data:
    $ npm run export-blockchain-scan-cache
  Copy the file it names to the other installation, and there:
    $ ${_IMPORT_COMMAND} -- ~/blockchain-scan-cache-1a2b3c4d-2026-12-05T21-04-33Z.json.gz

Exit codes:
  0  the export or the import was done, or help was printed
  1  it was not: LP Ranger runs here, the versions differ, the file is not
     a whole transfer file, a question was answered no, there was nothing
     to export, or the arguments were wrong`;

/** What the help of `import` says after its argument. */
const _IMPORT_HELP_AFTER = `
Before anything changes, it asks whether to clear this installation's
blockchain scan cache, as npm run clear-blockchain-scan-cache does, and,
when the import would overwrite a record the clear leaves, whether to
overwrite it. Enter answers no, and a no changes nothing.`;

/**
 * Whether an answer is yes.
 * @param {string} answer
 * @returns {boolean}
 */
function _isYes(answer) {
  return _YES.includes(String(answer).trim().toLowerCase());
}

/**
 * A position by its NFT, for the operator.
 * @param {string} key  The position's key.
 * @returns {string}
 */
function _nftOf(key) {
  const parsed = parseCompositeKey(key);
  return parsed === null ? key : `NFT #${parsed.tokenId}`;
}

/**
 * Say why the tool stops when this installation's version cannot be
 * told.
 * @param {object} run
 * @returns {boolean}  Whether it can be told.
 */
function _versionKnownHere(run) {
  if (versionKnown(run.version)) return true;
  run.warn(
    `${_TAG} This installation's LP Ranger version cannot be told. ` +
      "npm run build records it: run that, then run this again.",
  );
  return false;
}

/**
 * Say so and refuse when LP Ranger runs in this installation: the server,
 * the headless bot, or a process this cannot tell apart from one.
 * @param {object} run
 * @returns {boolean}  Whether it refused.
 */
function _refusedWhileRunning(run) {
  const { server, bot, unknown } = run.running();
  if (server !== null)
    run.warn(
      `${_TAG} LP Ranger's server is running here (PID ${server}), and it ` +
        "must be stopped first: npm run gentle-stop stops it once nothing " +
        "is under way. Then run this again.",
    );
  if (bot !== null)
    run.warn(
      `${_TAG} LP Ranger's headless bot is running here (PID ${bot}), and ` +
        `it must be stopped first: kill -USR2 ${bot} stops it once nothing ` +
        "is under way, and Ctrl+C in its terminal stops it at once. Then " +
        "run this again.",
    );
  for (const which of unknown)
    run.warn(
      `${_TAG} ${which} may be LP Ranger, and this cannot tell. If ` +
        "LP Ranger runs here, it must be stopped first. Then run this again.",
    );
  return server !== null || bot !== null || unknown.length > 0;
}

/**
 * Export this installation's blockchain scan cache.
 * @param {object} run
 * @returns {Promise<number>}  The exit code.
 */
async function runExport(run) {
  if (!_versionKnownHere(run) || _refusedWhileRunning(run)) return 1;
  const made = exportScanCache({
    root: run.root,
    scanDir: run.scanDir,
    configDir: run.configDir,
    madeBy: run.version,
    now: run.now(),
  });
  if (made === null) {
    run.warn(
      `${_TAG} Nothing to export: app-data/scan-cache/ holds no file, and ` +
        "no position has a record a scan builds.",
    );
    return 1;
  }
  run.say(
    `${_TAG} Wrote ${path.relative(run.root, made.file)} ` +
      `(${human(made.bytes)}): ${made.files} file(s) of the blockchain ` +
      `scan cache and the records of ${made.positions} position(s), from ` +
      `LP Ranger ${describeVersion(run.version)}.`,
  );
  run.say(
    `${_TAG} Copy it to the other installation, which must run this same ` +
      `version, and there run:\n\n    ${_IMPORT_COMMAND} -- <the file's path>\n`,
  );
  return 0;
}

/**
 * Read and open a transfer file, saying why when it cannot be.
 * @param {string} file
 * @param {object} run
 * @returns {object|null}  Its contents as written, or null.
 */
function _openFile(file, run) {
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (err) {
    run.warn(`${_TAG} Cannot read ${file}: ${err.message}`);
    return null;
  }
  try {
    return openTransferFile(bytes);
  } catch (err) {
    run.warn(`${_TAG} ${file} cannot be imported: ${err.message}.`);
    return null;
  }
}

/**
 * The import's first check of what it read: that this installation's
 * LP Ranger version wrote the file. Says why when not.
 * @param {string} file
 * @param {object} opened  As `openTransferFile` gives it.
 * @param {object} run
 * @returns {boolean}
 */
function _sameVersionAsHere(file, opened, run) {
  if (!_versionKnownHere(run)) return false;
  if (!versionKnown(opened.madeBy)) {
    run.warn(
      `${_TAG} ${file} cannot be imported: it names no LP Ranger version.`,
    );
    return false;
  }
  if (sameVersion(opened.madeBy, run.version)) return true;
  run.warn(
    `${_TAG} ${file} was written by LP Ranger ` +
      `${describeVersion(opened.madeBy)}, and this installation runs ` +
      `${describeVersion(run.version)}. A transfer works only between ` +
      "installations of the same version: bring both to the same version, " +
      "then export again and import that file.",
  );
  return false;
}

/**
 * A transfer file's contents, checked, saying why when they fail.
 * @param {string} file
 * @param {object} opened
 * @param {object} run
 * @returns {object|null}
 */
function _checkedContents(file, opened, run) {
  try {
    return readTransferContents(opened);
  } catch (err) {
    run.warn(`${_TAG} ${file} cannot be imported: ${err.message}.`);
    return null;
  }
}

/**
 * Ask whether to clear this installation's blockchain scan cache, when it
 * holds anything.
 * @param {object} plan  As `planImport` gives it.
 * @param {object} run
 * @returns {Promise<boolean>}  Whether to go on.
 */
async function _askToClear(plan, run) {
  const { files, bytes, positions } = plan.clears;
  if (files === 0 && positions === 0) return true;
  const lines = [
    "First, this clears this installation's blockchain scan cache, as " +
      "npm run clear-blockchain-scan-cache does:",
  ];
  if (files > 0)
    lines.push(
      `  - ${files} file(s) in app-data/scan-cache/ (${human(bytes)}), ` +
        "the LP Position Accounting Ledgers included",
    );
  if (positions > 0)
    lines.push(
      `  - the scan-derived values of ${positions} position(s) in ` +
        "app-data/position-records.json",
    );
  lines.push(
    "Then it writes the transfer file's in their place.",
    "Clear this installation's blockchain scan cache? [y/N] ",
  );
  return _isYes(await run.ask(lines.join("\n")));
}

/**
 * Ask whether to overwrite what is in the way, when anything is.
 * @param {object} plan  As `planImport` gives it.
 * @param {object} run
 * @returns {Promise<boolean>}  Whether to go on.
 */
async function _askToOverwrite(plan, run) {
  if (plan.inTheWay.length === 0) return true;
  const byRecord = new Map();
  for (const { key, record } of plan.inTheWay)
    byRecord.set(record, [...(byRecord.get(record) ?? []), _nftOf(key)]);
  const lines = [
    "Writing the transfer file's records overwrites what is in the way, " +
      "in app-data/position-records.json:",
  ];
  for (const [record, positions] of byRecord)
    lines.push(
      `  - the ${_RECORD_NAMES[record] ?? record} of ` +
        `${positions.length} position(s): ${positions.join(", ")}`,
    );
  lines.push(
    "The transfer file's replaces each.",
    "Overwrite what is in the way? [y/N] ",
  );
  return _isYes(await run.ask(lines.join("\n")));
}

/**
 * Import a transfer file into this installation.
 * @param {string} file  The transfer file's path.
 * @param {object} run
 * @returns {Promise<number>}  The exit code.
 */
async function runImport(file, run) {
  const opened = _openFile(file, run);
  if (opened === null || !_sameVersionAsHere(file, opened, run)) return 1;
  if (_refusedWhileRunning(run)) return 1;
  const transfer = _checkedContents(file, opened, run);
  if (transfer === null) return 1;
  const places = { scanDir: run.scanDir, configDir: run.configDir };
  const plan = planImport({ transfer, ...places });
  const bytes = transfer.files.reduce((sum, f) => sum + f.bytes.length, 0);
  run.say(
    `${_TAG} ${file} was written by LP Ranger ` +
      `${describeVersion(opened.madeBy)} at ${opened.madeAt}. It holds ` +
      `${transfer.files.length} file(s) of the blockchain scan cache ` +
      `(${human(bytes)}) and the records of ` +
      `${Object.keys(transfer.records).length} position(s).`,
  );
  if (!(await _askToClear(plan, run)) || !(await _askToOverwrite(plan, run))) {
    run.say(`${_TAG} Exiting now. Nothing was changed.`);
    return 1;
  }
  const done = applyImport({ transfer, ...places });
  run.say(
    `${_TAG} Imported ${done.files} file(s) into app-data/scan-cache/ and ` +
      `the records of ${done.positions} position(s) into ` +
      "app-data/position-records.json.",
  );
  if (plan.records > 0)
    run.say(
      `${_TAG} This installation's records as they were before the import ` +
        "are in app-data/position-records.backup.json until LP Ranger next " +
        "starts.",
    );
  run.say(
    `${_TAG} Start LP Ranger as usual: it reads from the blockchain only ` +
      "what came after the other installation's last scan.",
  );
  return 0;
}

/**
 * Declare the tool's commands.
 * @param {object} run  As `_runOf` gives it.
 * @param {(code: number) => void} done  Takes a command's exit code.
 * @returns {Command}
 */
function buildProgram(run, done) {
  const program = new Command()
    .name("blockchain-scan-cache-transfer")
    .description(
      "Carry the blockchain scan cache from one LP Ranger installation to\n" +
        "another of the same version, so the other need not read it from\n" +
        "the blockchain and the price services again.",
    )
    .exitOverride()
    .configureOutput({ writeOut: run.write, writeErr: run.writeError })
    .addHelpText("after", _HELP_AFTER)
    .allowExcessArguments(false);
  program
    .command("export")
    .description(
      "write this installation's blockchain scan cache to one transfer file",
    )
    .allowExcessArguments(false)
    .action(async () => done(await runExport(run)));
  program
    .command("import")
    .description(
      "clear this installation's blockchain scan cache and put a transfer " +
        "file's in its place",
    )
    .argument("<file>", "the transfer file an export wrote")
    .addHelpText("after", _IMPORT_HELP_AFTER)
    .allowExcessArguments(false)
    .action(async (file) => done(await runImport(file, run)));
  return program;
}

/**
 * What every command works with: the installation's folders and version,
 * how a running LP Ranger is found, how a question is asked, and where
 * lines go. A test replaces any of them.
 * @param {object} seams  What a test replaces.
 * @returns {object}  The run.
 */
function _runOf(seams) {
  const root = seams.root ?? process.cwd();
  return {
    root,
    scanDir: seams.scanDir ?? scanCacheDir(),
    configDir: seams.configDir,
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
 * Run the tool.
 * @param {string[]} [argv]  Arguments after the node/script pair.
 * @param {object} [seams]  What a test replaces: `root`, the
 *   installation's folder; `scanDir`; `configDir`, bot-config.json's
 *   folder with the records file beside it; `version`; `running`, which
 *   finds a running LP Ranger; `ask`, which answers the questions; `now`;
 *   `say`, `warn`, `write` and `writeError`, where output goes.
 * @returns {Promise<number>}  The exit code.
 */
async function main(argv = process.argv.slice(2), seams = {}) {
  const run = _runOf(seams);
  let exitCode = 0;
  const program = buildProgram(run, (code) => {
    exitCode = code;
  });
  try {
    await program.parseAsync(argv, { from: "user" });
  } catch (thrown) {
    if (thrown instanceof CommanderError) return thrown.exitCode;
    run.warn(`${_TAG} ${thrown.message}`);
    return 1;
  }
  return exitCode;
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

module.exports = { buildProgram, main, runExport, runImport };
