"use strict";

/**
 * @file util/dev/gallery-screenshots/run-copy.js
 * @description
 * The gallery tool's `start` and `stop`: run the copy of LP Ranger in
 * its lxd instance until told to stop, and remove what a run left.
 *
 * `startCopy` makes the copy (./copy.js) and the instance
 * (./instance.js), starts the copy's server inside, and goes on only
 * once two things are true: the copy's log holds the send block's line
 * (./send-block.js), and the copy's dashboard answers on its port. It
 * then says where the dashboard is and stays running. At a stop signal,
 * or when the copy's server ends by itself, it removes the instance and
 * the copy, the wallet's file in it included. Whatever fails on the way,
 * both are removed before it ends.
 */

const fs = require("node:fs");
const path = require("node:path");
const { TOOL_COMMAND, TOOL_FOLDER } = require("./tool");
const {
  COPY_FOLDER,
  SETTINGS_FOLDER,
  makeCopy,
  removeCopy,
} = require("./copy");
const {
  INSTANCE,
  createInstance,
  findInstance,
  hasNetwork,
  isRunning,
  portOf,
  removeInstance,
  serverArgs,
} = require("./instance");
const { SEND_BLOCK_LINE } = require("./send-block");

/** The copy's server's output, in the tool's folder. */
const COPY_LOG = path.join(TOOL_FOLDER, "copy-server.log");

/** How often a wait looks again, in milliseconds. */
const _LOOK_EVERY_MS = 1000;

/** How long the instance is given to get its network address. */
const _NETWORK_WAIT_MS = 120000;

/** How long the copy's server is given to answer on its port. */
const _SERVER_WAIT_MS = 120000;

/** How many of the copy's last log lines a failed start shows. */
const _LOG_TAIL_LINES = 25;

/**
 * Wait until `isSo` answers true.
 *
 * @param {object} run  The tool's run (./index.js `_runOf`).
 * @param {() => (boolean|Promise<boolean>)} isSo
 * @param {number} forMs  How long to wait at most.
 * @param {string} what   What is waited for, for the error.
 * @param {() => boolean} [toldToStop]  Whether a stop signal has come.
 * @throws {Error} When the time is up, or a stop signal has come.
 */
async function waitUntil(run, isSo, forMs, what, toldToStop = () => false) {
  const until = run.now() + forMs;
  while (!(await isSo())) {
    if (toldToStop()) throw new Error(`Stopped while waiting for ${what}.`);
    if (run.now() >= until) throw new Error(`Gave up waiting for ${what}.`);
    await run.sleep(_LOOK_EVERY_MS);
  }
}

/**
 * Whether the copy's dashboard answers on its port.
 *
 * @param {object} run
 * @param {number} port
 * @returns {Promise<boolean>}
 */
async function dashboardAnswers(run, port) {
  try {
    const answer = await run.fetch(`http://127.0.0.1:${port}/api/status`);
    return answer.ok;
  } catch {
    return false;
  }
}

/**
 * Wait until the started instance has its network address.
 *
 * @param {object} run
 * @param {() => boolean} toldToStop  Whether a stop signal has come.
 * @param {string} [name]  The instance's; the tool's own unless given.
 */
async function waitForNetwork(run, toldToStop, name) {
  const online = () => hasNetwork(run.lxc, name);
  const network = "the instance's network";
  await waitUntil(run, online, _NETWORK_WAIT_MS, network, toldToStop);
}

/**
 * The last lines of the copy's log, for a start that failed.
 *
 * @param {string} file
 * @returns {string}
 */
function logTail(file) {
  if (!fs.existsSync(file)) return "(the copy's server wrote nothing)";
  const lines = fs.readFileSync(file, "utf8").trimEnd().split("\n");
  return lines.slice(-_LOG_TAIL_LINES).join("\n");
}

/**
 * What `start` says when an instance has the tool's name already. When
 * a copy answers in it, a copy is running, and the words say so, with
 * its address: the port is read back from the instance, since the
 * running copy may have been given another than this start was. Only an
 * instance that lxd lists as running is asked, since a paused one would
 * take the request and never answer it. Any other instance is one a run
 * left behind, or one a start in another terminal has not finished.
 *
 * @param {object} run       The tool's run (./index.js `_runOf`).
 * @param {object} instance  As lxd lists it (./instance.js `findInstance`).
 * @returns {Promise<string>}
 */
async function _refusalForInstance(run, instance) {
  const port = portOf(instance);
  const address = port === null ? null : `http://127.0.0.1:${port}`;
  const stop = `${TOOL_COMMAND} -- stop`;
  const answers =
    address !== null &&
    isRunning(instance) &&
    (await dashboardAnswers(run, port));
  if (answers)
    return (
      `A copy is running already, at ${address}, in the lxd instance ` +
      `${INSTANCE}. Use that one: open the address in your browser, and ` +
      "take its pictures with the shoot command. To stop it, press Ctrl+C " +
      `in the terminal of its start, or run: ${stop}`
    );
  const where = address === null ? "in it" : `at ${address}`;
  return (
    `An lxd instance named ${INSTANCE} is there already, and no copy ` +
    `answers ${where}: a run left it behind, or a start in another ` +
    `terminal is not done yet. Remove what was left with: ${stop}`
  );
}

/**
 * Why the copy cannot be made, or null when it can: the dashboard has to
 * be built, there has to be a wallet to show positions of, and no
 * instance may have the tool's name. A start that went on with one there
 * would take the copy's folder from under a running copy, so it refuses,
 * and says whether a copy is running in it (`_refusalForInstance`).
 *
 * @param {object} run  The tool's run (./index.js `_runOf`).
 * @returns {Promise<string|null>}
 */
async function refusalToStart(run) {
  const { root } = run;
  const built = path.join(root, "src", "client", "web", "dist", "index.html");
  if (!fs.existsSync(built))
    return "The dashboard is not built. Run `npm run build` first.";
  if (!fs.existsSync(path.join(root, SETTINGS_FOLDER, "wallet.json")))
    return "No wallet is imported, so there are no positions to show.";
  const instance = findInstance(run.lxc);
  if (instance !== null) return _refusalForInstance(run, instance);
  return null;
}

/**
 * Start the copy's server inside the instance, its output going to the
 * copy's log, and wait for the send block's line and for the dashboard.
 *
 * @param {object} run
 * @param {{port: number, logFile: string}} with_
 * @param {() => boolean} toldToStop  Whether a stop signal has come.
 * @param {string} [name]  The instance's; the tool's own unless given.
 * @returns {Promise<{ended: Promise<void>}>} `ended` resolves when the
 *   server's process has ended.
 */
async function startServer(run, { port, logFile }, toldToStop, name) {
  const log = fs.openSync(logFile, "w");
  const args = serverArgs({ port, uid: run.uid, gid: run.gid }, name);
  const child = run.spawn("lxc", args, { stdio: ["ignore", log, log] });
  fs.closeSync(log);
  let over = false;
  const ended = new Promise((resolve) => {
    child.once("exit", () => {
      over = true;
      resolve();
    });
    child.once("error", () => {
      over = true;
      resolve();
    });
  });
  const isUp = async () => {
    if (over) throw new Error("The copy's server ended as it started.");
    const blocked = fs.readFileSync(logFile, "utf8").includes(SEND_BLOCK_LINE);
    return blocked && (await dashboardAnswers(run, port));
  };
  const what = "the copy's server";
  await waitUntil(run, isUp, _SERVER_WAIT_MS, what, toldToStop);
  return { ended };
}

/**
 * Say where the copy is and what to do next.
 *
 * @param {object} run
 * @param {number} port
 */
function _sayRunning(run, port) {
  const lines = [
    "",
    `The copy of LP Ranger is running at http://127.0.0.1:${port}`,
    "on your settings and what your LP Ranger has kept of the chain.",
    "It sends no transaction and has no Telegram keys.",
    "",
    "To photograph your positions as managed, open that address in your",
    "browser, accept the Disclosure, choose Unlock Wallet and give the",
    "wallet's password. The password goes to the copy on this machine and",
    "nowhere else.",
    "",
    "Then take the pictures from another terminal:",
    `  ${TOOL_COMMAND} -- shoot --help`,
    "",
    "Ctrl+C here stops the copy and removes it.",
    "",
  ];
  for (const line of lines) run.print(line);
}

/**
 * Remove the instance and the copy, saying which were there.
 *
 * @param {object} run
 */
function removeAll(run) {
  if (removeInstance(run.lxc))
    run.print(`Removed the lxd instance ${INSTANCE}.`);
  if (fs.existsSync(path.join(run.root, COPY_FOLDER))) {
    removeCopy(run.root);
    run.print("Removed the copy.");
  }
}

/**
 * `start`: run the copy until a stop signal, then remove it.
 *
 * @param {object} run  The tool's run.
 * @param {{port: number, image: string}} options
 * @returns {Promise<number>} The exit code.
 */
async function startCopy(run, options) {
  const refusal = await refusalToStart(run);
  if (refusal !== null) {
    run.say(refusal);
    return 1;
  }
  let exitCode = 0;
  let stopSignalCame = false;
  const stopSignal = new Promise((resolve) => {
    run.onStopSignal(() => {
      stopSignalCame = true;
      resolve();
    });
  });
  const toldToStop = () => stopSignalCame;
  const logFile = path.join(run.root, COPY_LOG);
  const { port } = options;
  try {
    run.print("Making the copy ...");
    const copyDir = makeCopy(run.root);
    run.print(`Making the lxd instance ${INSTANCE} from ${options.image} ...`);
    createInstance(run.lxc, {
      image: options.image,
      copyDir,
      modulesDir: path.join(run.root, "node_modules"),
      nodeDir: run.nodeDir,
      port,
    });
    await waitForNetwork(run, toldToStop);
    run.print("Starting the copy's server ...");
    const server = await startServer(run, { port, logFile }, toldToStop);
    _sayRunning(run, port);
    await Promise.race([server.ended, stopSignal]);
    run.print("Stopping the copy ...");
  } catch (thrown) {
    exitCode = 1;
    run.say(thrown.message);
    run.say(logTail(logFile));
  } finally {
    removeAll(run);
  }
  return exitCode;
}

/**
 * `stop`: remove what a run left behind, when its own stop did not.
 *
 * @param {object} run
 * @returns {number} The exit code.
 */
function stopCopy(run) {
  removeAll(run);
  run.print("Nothing of the copy is left. The pictures are kept.");
  return 0;
}

module.exports = {
  COPY_LOG,
  dashboardAnswers,
  logTail,
  refusalToStart,
  startCopy,
  startServer,
  stopCopy,
  waitForNetwork,
  waitUntil,
};
