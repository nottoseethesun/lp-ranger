"use strict";

/**
 * @file util/dev/gallery-screenshots/index.js
 * @description
 * The gallery tool: `npm run create-gallery-screenshots`. It takes the
 * pictures of the dashboard that the Screenshot Gallery and the README
 * show, from a copy of LP Ranger that runs on the developer's own
 * settings and can send nothing.
 *
 * `start` makes the copy and runs it in an lxd instance until Ctrl+C
 * (./run-copy.js). The copy holds the operator's settings without the
 * Telegram keys and with auto-compound off (./copy.js), runs in dry-run
 * mode, and has the send block in place (./send-block.js), so it hands
 * no transaction to the chain whatever its bot decides. The developer
 * unlocks the copy's wallet in its own dashboard, in a browser.
 *
 * `shoot`, from another terminal, takes the pictures with a headless
 * Chrome (./shoot.js) and writes them to the tool's folder,
 * `app-data/util/gallery-screenshots/shots/`. The developer looks at
 * each, and copies those to publish into `docs/images/`.
 *
 * `stop` removes what a run left behind, when its own stop did not.
 *
 * This file is the tool's entry point: it declares the commands, and
 * runs when started with `node`.
 */

const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");
const { Command, CommanderError, InvalidArgumentError } = require("commander");
const { TOOL_COMMAND } = require("./tool");
const { runLxc } = require("./instance");
const { startCopy, stopCopy } = require("./run-copy");
const { shoot } = require("./shoot");

/** The port the copy's dashboard is on, unless told otherwise. */
const _PORT = 5565;

/** The lxd image the instance is made from, unless told otherwise. */
const _IMAGE = "ubuntu:26.04";

/** The Chrome the pictures are taken with, unless told otherwise. */
const _CHROME = "google-chrome";

/** How long `shoot` waits for the copy to be ready, unless told otherwise. */
const _WAIT_MINUTES = 60;

/** What the help says after the commands. */
const _HELP_AFTER = `
The copy runs on your own settings and what your LP Ranger has kept of
the chain, in an lxd instance, apart from your LP Ranger. It sends no
transaction: it runs in dry-run mode with auto-compound off, and a
request that hands a transaction to the chain is refused before it
leaves the copy. It has no Telegram keys. Your own settings are only
read.

The pictures go to app-data/util/gallery-screenshots/shots/. Look at
each before you copy it to docs/images/: Privacy Mode is on in them,
and they still show your pools, your NFT ids and small dollar amounts.

Examples:
  Run the copy, in a terminal of its own, until Ctrl+C:
    $ ${TOOL_COMMAND} -- start
  Then open the address it prints, unlock the wallet there, and from
  another terminal take every picture:
    $ ${TOOL_COMMAND} -- shoot --main 12345 --charts 23456,34567,45678,56789,67890
  Take two of them again:
    $ ${TOOL_COMMAND} -- shoot --main 12345 --only general-1,general-2
  Remove a copy that a closed terminal left running:
    $ ${TOOL_COMMAND} -- stop

Exit codes:
  0  the copy ran and was removed; the pictures were taken; nothing of
     the copy is left
  1  the copy could not be made or started, a picture could not be
     taken, or the arguments were wrong`;

/**
 * Read a whole number an option takes, as commander parses it.
 *
 * @param {number} least  The least it may be.
 * @param {number} most   The most it may be.
 * @returns {(text: string) => number}
 */
function _wholeNumber(least, most) {
  return (text) => {
    const n = Number(text);
    if (!Number.isInteger(n) || n < least || n > most)
      throw new InvalidArgumentError(
        `It is a whole number from ${least} to ${most}.`,
      );
    return n;
  };
}

/**
 * Read a list an option takes, its items parted by commas.
 *
 * @param {string} text
 * @returns {string[]}
 */
function _list(text) {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/**
 * Read one NFT id, as commander parses it.
 *
 * @param {string} text
 * @returns {string}
 */
function _nftId(text) {
  if (!/^[0-9]+$/.test(text))
    throw new InvalidArgumentError("It is one NFT id, all digits.");
  return text;
}

/**
 * Read a list of NFT ids, as commander parses it.
 *
 * @param {string} text
 * @returns {string[]}
 */
function _nftIds(text) {
  const ids = _list(text);
  if (ids.length === 0 || ids.some((id) => !/^[0-9]+$/.test(id)))
    throw new InvalidArgumentError(
      "It is one NFT id, or several parted by commas.",
    );
  return ids;
}

/**
 * Declare the commands.
 *
 * @param {object} run  The tool's run (`_runOf`).
 * @param {(code: number) => void} done  Takes a command's exit code.
 * @returns {Command} Configured, not yet parsed.
 */
function buildProgram(run, done) {
  const port = ["--port <n>", "the copy's port", _wholeNumber(1024, 65535)];
  const program = new Command()
    .name("create-gallery-screenshots")
    .description(
      "Take the Screenshot Gallery's pictures of the dashboard, from a\n" +
        "copy of LP Ranger that runs on your settings and sends nothing.",
    )
    .exitOverride()
    .configureOutput({ writeOut: run.write, writeErr: run.writeError })
    .addHelpText("after", _HELP_AFTER);
  program
    .command("start")
    .description("make the copy and run it on lxd until Ctrl+C")
    .option(...port, _PORT)
    .option("--image <name>", "the lxd image the instance is made from", _IMAGE)
    .allowExcessArguments(false)
    .action(async (options) => done(await startCopy(run, options)));
  program
    .command("shoot")
    .description("take the pictures of the running copy")
    .option(...port, _PORT)
    .option(
      "--main <nft>",
      "the position the dashboard's pictures show",
      _nftId,
    )
    .option(
      "--charts <nfts>",
      "the positions whose pool charts are shown, up to five",
      _nftIds,
    )
    .option("--only <names>", "take only these pictures", _list)
    .option(
      "--privacy-threshold <usd>",
      "blur dollar amounts above this, in place of the install's own choice",
      _wholeNumber(0, 99999),
    )
    .option("--chrome <program>", "the Chrome to take them with", _CHROME)
    .option(
      "--wait-minutes <n>",
      "how long to wait for the wallet's unlock and the positions' start",
      _wholeNumber(1, 720),
      _WAIT_MINUTES,
    )
    .allowExcessArguments(false)
    .action(async (options) => done(await shoot(run, options)));
  program
    .command("stop")
    .description("remove a copy that a run left behind")
    .allowExcessArguments(false)
    .action(() => done(stopCopy(run)));
  return program;
}

/**
 * Call `stop` at the signals a terminal and a system send to stop a
 * program, so the copy is removed as the tool goes.
 *
 * @param {() => void} stop
 */
function _onStopSignal(stop) {
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

/**
 * What every command works with: the checkout, where lines go, how `lxc`
 * and other programs are run, how a request is sent, the clock. A test
 * replaces any of them, and may give a shot list of its own in place of
 * the one that ships.
 *
 * @param {object} seams  What a test replaces.
 * @returns {object} The run.
 */
function _runOf(seams) {
  return {
    root: seams.root ?? path.resolve(__dirname, "..", "..", ".."),
    shotListFile: seams.shotListFile,
    nodeDir: seams.nodeDir ?? path.dirname(path.dirname(process.execPath)),
    uid: seams.uid ?? process.getuid(),
    gid: seams.gid ?? process.getgid(),
    print: seams.print ?? ((line) => console.log(line)),
    say: seams.say ?? ((line) => console.error(line)),
    write: seams.write ?? ((text) => process.stdout.write(text)),
    writeError: seams.writeError ?? ((text) => process.stderr.write(text)),
    lxc: seams.lxc ?? runLxc,
    spawn: seams.spawn ?? spawn,
    fetch: seams.fetch ?? globalThis.fetch,
    WebSocket: seams.WebSocket ?? globalThis.WebSocket,
    sleep: seams.sleep ?? sleep,
    now: seams.now ?? Date.now,
    onStopSignal: seams.onStopSignal ?? _onStopSignal,
  };
}

/**
 * Run the tool.
 *
 * @param {string[]} [argv]  Arguments after the node/script pair.
 * @param {object} [seams]   What a test replaces: `root`, the checkout;
 *   `shotListFile`, the shot list; `lxc`, which runs an lxd command;
 *   `spawn`, which starts a program; `fetch`, which sends a request;
 *   `WebSocket`, which connects to Chrome; `sleep` and `now`, the clock;
 *   `print`, `say`, `write` and `writeError`, where output goes;
 *   `onStopSignal`; `nodeDir`, `uid` and `gid`.
 * @returns {Promise<number>} The exit code.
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
    run.say(thrown.message);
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
      console.error(`Fatal error: ${error.message}`);
      process.exitCode = 1;
    },
  );
}

module.exports = { buildProgram, main };
