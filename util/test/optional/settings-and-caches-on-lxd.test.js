"use strict";

/**
 * @file util/test/optional/settings-and-caches-on-lxd.test.js
 * @description An optional test of the settings and caches transfer tool
 *   (util/end-user/settings-and-caches-transfer/), run by hand:
 *   `npm run test:settings-and-caches-on-lxd`. It exports this
 *   installation's own settings and caches, imports them in a fresh
 *   installation in an lxd instance, each with the command an operator
 *   runs, and starts LP Ranger there on them.
 *
 *   No suite runs it, since it needs lxd, an installation with a wallet,
 *   and the developer, who gives the wallet's password, in the browser, to
 *   the LP Ranger in the instance. All it writes in this installation is
 *   the exported file, which it removes again. LP Ranger must be stopped
 *   here first, or the export refuses.
 *
 *   The LP Ranger in the instance runs as the gallery tool's copy does
 *   (util/dev/gallery-screenshots/): in dry-run mode, with the send block
 *   in place, so it hands no transaction to the chain. It also has no
 *   Telegram keys, and auto-compound off. Those two are changed there only
 *   after every imported file has been compared with this installation's.
 *
 *   The instance and the installation in it go as the test ends, whether
 *   it passed, failed or was stopped with Ctrl+C. What a run that was
 *   killed left behind, the next one removes first.
 */

const { it } = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const { askTerminal } = require("../../../scripts/delete-all-caches-and-logs");
const {
  makeTestTempFolder,
  removeLeftoverTestTempFolders,
} = require("../../../src/lib/test-temp-folders");
const { freePort } = require("../../../test/helpers/free-port");
const {
  SETTINGS_FOLDER,
  makeSettingsSafe,
} = require("../../dev/gallery-screenshots/copy");
const {
  COPY_INSIDE,
  IMAGE,
  NODE_INSIDE,
  createInstance,
  removeInstance,
  runLxc,
} = require("../../dev/gallery-screenshots/instance");
const {
  logTail,
  startServer,
  waitForNetwork,
  waitUntil,
} = require("../../dev/gallery-screenshots/run-copy");
const { sha256 } = require("../../end-user/_helpers");
const {
  isCarriedPath,
} = require("../../end-user/settings-and-caches-transfer/installation");

/** This installation. */
const ROOT = path.join(__dirname, "..", "..", "..");

/** The lxd instance the test makes and removes. */
const INSTANCE = "lp-ranger-transfer-test";

/** What a fresh installation holds, each a path from its folder. */
const INSTALLED = [
  "package.json",
  "scripts",
  "src",
  "util",
  path.join("app-config", "app-defaults-for-user-configurable"),
];

/** The folders with nothing in them in a fresh installation. */
const EMPTY = [SETTINGS_FOLDER, "app-data", "node_modules", "tmp"];

/** The files an installation keeps for its operator, `.env` aside. */
const KEPT = [
  `${SETTINGS_FOLDER}/*.json`,
  "app-data/*.json",
  "app-data/scan-cache/**/*.json",
];

/** How long the developer has to unlock the wallet, in milliseconds. */
const UNLOCK_WAIT_MS = 60 * 60_000;

/** How long the first managed position has to start, in milliseconds. */
const START_WAIT_MS = 10 * 60_000;

/** What the gallery tool's functions work with (its index.js `_runOf`). */
const RUN = {
  lxc: runLxc,
  spawn,
  fetch: globalThis.fetch,
  sleep,
  now: Date.now,
  uid: process.getuid(),
  gid: process.getgid(),
};

/** Whether a stop signal has come, which every wait looks at. */
let stopSignalCame = false;
const toldToStop = () => stopSignalCame;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    stopSignalCame = true;
  });

/**
 * Export this installation's settings and caches.
 * @returns {string} The file.
 */
function exportHere() {
  const done = spawnSync(
    "npm",
    ["run", "--silent", "export-settings-and-caches"],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.equal(done.status, 0, done.stdout + done.stderr);
  return path.join(ROOT, done.stdout.match(/ Wrote (\S+) /)[1]);
}

/**
 * Make a fresh installation of this version, as built here.
 * @param {string} installation  Its folder.
 */
function installFresh(installation) {
  for (const name of INSTALLED)
    fs.cpSync(path.join(ROOT, name), path.join(installation, name), {
      recursive: true,
    });
  for (const name of EMPTY)
    fs.mkdirSync(path.join(installation, name), { recursive: true });
}

/**
 * Import the file in the instance's installation. The command has no
 * terminal there, so a question of its would be answered no: it ends well
 * only when it asks nothing, as it must in a fresh installation of the
 * same version.
 * @param {string} installation
 * @param {string} file
 */
function importThere(installation, file) {
  const name = path.join("tmp", path.basename(file));
  fs.copyFileSync(file, path.join(installation, name));
  const done = runLxc([
    "exec",
    INSTANCE,
    "--user",
    String(RUN.uid),
    "--group",
    String(RUN.gid),
    "--cwd",
    COPY_INSIDE,
    "--env",
    "HOME=/tmp",
    "--env",
    `PATH=${NODE_INSIDE}/bin:/usr/bin:/bin`,
    "--",
    "npm",
    "run",
    "--silent",
    "import-settings-and-caches",
    "--",
    name,
  ]);
  assert.equal(done.status, 0, done.stdout + done.stderr);
}

/**
 * The sha256 of each file an installation keeps, by its path.
 * @param {string} root  The installation's folder.
 * @returns {object}
 */
function filesKept(root) {
  const paths = fs.globSync(KEPT, { cwd: root }).sort();
  return Object.fromEntries(
    paths.map((p) => [p, sha256(fs.readFileSync(path.join(root, p)))]),
  );
}

/**
 * Hold the imported files to this installation's: each is the same, and
 * none that LP Ranger keeps is missing. A file here that LP Ranger knows
 * nothing of is not carried, and is named.
 * @param {string} installation
 */
function compareFiles(installation) {
  const here = filesKept(ROOT);
  const there = filesKept(installation);
  const changed = Object.keys(there).filter((p) => there[p] !== here[p]);
  assert.deepEqual(changed, [], "files that are not the same there");
  const missing = Object.keys(here).filter((p) => !Object.hasOwn(there, p));
  assert.deepEqual(missing.filter(isCarriedPath), [], "files missing there");
  console.log(
    `All ${Object.keys(there).length} files there are the same as here.`,
  );
  if (missing.length > 0)
    console.log(
      `Not carried, since LP Ranger has no such file: ${missing.join(" ")}`,
    );
}

/** The positions this installation manages, each by its key. */
function managedHere() {
  const file = path.join(ROOT, SETTINGS_FOLDER, "bot-config.json");
  const { positions } = JSON.parse(fs.readFileSync(file, "utf8"));
  return Object.keys(positions).filter(
    (key) => positions[key].status === "running",
  );
}

/**
 * Have the developer unlock the wallet, and wait until the LP Ranger in
 * the instance manages a position of this installation's, when it has any.
 * @param {string} address  Its dashboard's.
 */
async function unlockAndManage(address) {
  const status = async () =>
    (await fetch(new URL("/api/status", address))).json();
  console.log(
    `\nOpen ${address} in your browser, accept the Disclosure, choose\n` +
      "Unlock Wallet, and give your wallet's password. It goes to the\n" +
      "LP Ranger in the instance, on this computer, and nowhere else. That\n" +
      "LP Ranger can send no transaction.\n",
  );
  const unlocked = async () => (await status()).global.walletUnlocked === true;
  const unlock = "the wallet's unlock";
  await waitUntil(RUN, unlocked, UNLOCK_WAIT_MS, unlock, toldToStop);
  console.log("The wallet is unlocked there.");
  const keys = managedHere();
  if (keys.length === 0) return;
  console.log("Waiting for a managed position to start there ...");
  const manages = async () => {
    const { positions } = await status();
    return keys.some((key) => positions[key]?.running === true);
  };
  const start = "a managed position's start";
  await waitUntil(RUN, manages, START_WAIT_MS, start, toldToStop);
  console.log("LP Ranger manages your positions there.");
}

it("a fresh installation runs on this one's settings and caches", async () => {
  const wallet = path.join(ROOT, SETTINGS_FOLDER, "wallet.json");
  assert.ok(fs.existsSync(wallet), "No wallet is imported here to unlock.");
  removeInstance(runLxc, INSTANCE);
  removeLeftoverTestTempFolders();
  const folder = makeTestTempFolder("settings-on-lxd");
  const installation = path.join(folder, "lp-ranger");
  const logFile = path.join(folder, "server.log");
  const port = await freePort();
  let exported = null;
  try {
    console.log("Exporting this installation's settings and caches ...");
    exported = exportHere();
    console.log(`Making a fresh one in the lxd instance ${INSTANCE} ...`);
    installFresh(installation);
    createInstance(
      runLxc,
      {
        image: IMAGE,
        copyDir: installation,
        modulesDir: path.join(ROOT, "node_modules"),
        nodeDir: path.dirname(path.dirname(process.execPath)),
        port,
      },
      INSTANCE,
    );
    await waitForNetwork(RUN, toldToStop, INSTANCE);
    console.log("Importing there ...");
    importThere(installation, exported);
    compareFiles(installation);
    makeSettingsSafe(installation);
    console.log("Starting LP Ranger there ...");
    await startServer(RUN, { port, logFile }, toldToStop, INSTANCE);
    await unlockAndManage(`http://localhost:${port}`);
    await askTerminal(
      "\nAll passed. Look at the dashboard there if you like, then press\n" +
        "Enter here to remove the instance: ",
    );
  } catch (error) {
    // Ctrl+C reaches the LP Ranger there too, so any call may have failed.
    if (toldToStop())
      throw new Error("Stopped before the test was done.", { cause: error });
    if (fs.existsSync(logFile)) console.error(logTail(logFile));
    throw error;
  } finally {
    if (removeInstance(runLxc, INSTANCE))
      console.log(`Removed the lxd instance ${INSTANCE}.`);
    if (exported !== null) fs.rmSync(exported);
  }
});
