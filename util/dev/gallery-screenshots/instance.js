"use strict";

/**
 * @file util/dev/gallery-screenshots/instance.js
 * @description
 * The lxd instance the gallery tool's copy of LP Ranger runs in, worked
 * through lxd's own command, `lxc`.
 *
 * The instance is given three folders of this machine and one port:
 *
 * - the copy (./copy.js), which it reads and writes, as the folder the
 *   server runs in;
 * - the checkout's `node_modules`, over the copy's empty one, to read
 *   only;
 * - the folder of the Node.js that runs the tool, to read only, so the
 *   copy runs under the same Node.js and the instance needs none of its
 *   own;
 * - the copy's port on this machine's own address (127.0.0.1), passed on
 *   to the same port inside, where the copy's server listens.
 *
 * It is given nothing else: the checkout, the operator's settings and
 * the operator's own LP Ranger are out of its reach. The tool works only
 * the instance of its own name (`INSTANCE`), and starts nothing while an
 * instance has that name (./run-copy.js `refusalToStart`).
 *
 * The copy's server is started in dry-run mode, in which the bot makes no
 * rebalance and no compound, with the send block put in place first
 * (./copy-preload.js).
 */

const path = require("node:path");
const { spawnSync } = require("node:child_process");

/** The one instance the tool makes, works and removes. */
const INSTANCE = "lp-ranger-gallery-copy";

/** Where the copy sits inside the instance. */
const COPY_INSIDE = "/work/lp-ranger";

/** Where this machine's Node.js sits inside the instance. */
const NODE_INSIDE = "/opt/node";

/** The file Node loads before the copy's server, from the copy's folder. */
const PRELOAD = "./util/dev/gallery-screenshots/copy-preload.js";

/**
 * Run `lxc` with these arguments and give back what it printed.
 *
 * @param {string[]} args
 * @param {Function} [runProgram]  Runs a program and waits for it; a
 *   test's stand-in.
 * @returns {{status: number|null, stdout: string, stderr: string}}
 * @throws {Error} When `lxc` could not be run at all.
 */
function runLxc(args, runProgram = spawnSync) {
  const done = runProgram("lxc", args, { encoding: "utf8" });
  if (done.error)
    throw new Error(`lxc could not be run: ${done.error.message}`);
  return { status: done.status, stdout: done.stdout, stderr: done.stderr };
}

/**
 * Run one `lxc` command that must succeed.
 *
 * @param {(args: string[]) => object} run  `runLxc`, or a test's stand-in.
 * @param {string[]} args
 * @returns {string} What it printed.
 * @throws {Error} When it failed, with what lxd said.
 */
function lxc(run, args) {
  const done = run(args);
  if (done.status !== 0)
    throw new Error(`lxc ${args.join(" ")} failed: ${done.stderr.trim()}`);
  return done.stdout;
}

/**
 * The tool's instance as lxd lists it, or null when there is none.
 *
 * @param {(args: string[]) => object} run
 * @returns {object|null}
 */
function findInstance(run) {
  const listed = JSON.parse(lxc(run, ["list", "--format", "json"]));
  return listed.find((instance) => instance.name === INSTANCE) ?? null;
}

/**
 * Whether lxd lists an instance as running. A paused one and a stopped
 * one are listed otherwise.
 *
 * @param {object} instance  As `findInstance` gives it.
 * @returns {boolean}
 */
function isRunning(instance) {
  return instance.status === "Running";
}

/**
 * The copy's port, read back from an instance as lxd lists it: the port
 * of the `dashboard` device that `devicesFor` gives. Null when the
 * instance has no such device, as one that a start left before it had
 * given the devices.
 *
 * @param {object} instance  As `findInstance` gives it.
 * @returns {number|null}
 */
function portOf(instance) {
  const listen = instance.devices?.dashboard?.listen;
  if (typeof listen !== "string") return null;
  const port = Number(listen.slice(listen.lastIndexOf(":") + 1));
  return Number.isInteger(port) ? port : null;
}

/**
 * The devices the instance is given, each as the arguments of
 * `lxc config device add`, after the instance's name.
 *
 * @param {object} with_
 * @param {string} with_.copyDir     The copy, on this machine.
 * @param {string} with_.modulesDir  The checkout's `node_modules`.
 * @param {string} with_.nodeDir     The folder of the Node.js in use.
 * @param {number} with_.port        The copy's port.
 * @returns {string[][]}
 */
function devicesFor({ copyDir, modulesDir, nodeDir, port }) {
  const address = `tcp:127.0.0.1:${port}`;
  return [
    ["copy", "disk", `source=${copyDir}`, `path=${COPY_INSIDE}`, "shift=true"],
    [
      "modules",
      "disk",
      `source=${modulesDir}`,
      `path=${COPY_INSIDE}/node_modules`,
      "readonly=true",
      "shift=true",
    ],
    [
      "node",
      "disk",
      `source=${nodeDir}`,
      `path=${NODE_INSIDE}`,
      "readonly=true",
      "shift=true",
    ],
    ["dashboard", "proxy", `listen=${address}`, `connect=${address}`],
  ];
}

/**
 * Make the instance from an image, give it its devices, and start it.
 * The caller has seen that no instance has the tool's name
 * (./run-copy.js `refusalToStart`).
 *
 * @param {(args: string[]) => object} run
 * @param {object} with_  As for `devicesFor`, and `image`, the lxd image.
 */
function createInstance(run, with_) {
  lxc(run, ["init", with_.image, INSTANCE]);
  for (const device of devicesFor(with_))
    lxc(run, ["config", "device", "add", INSTANCE, ...device]);
  lxc(run, ["start", INSTANCE]);
}

/**
 * Whether the started instance has an address on its network yet, which
 * it needs before the copy can reach an rpc endpoint.
 *
 * @param {(args: string[]) => object} run
 * @returns {boolean}
 */
function hasNetwork(run) {
  const instance = findInstance(run);
  const networks = instance?.state?.network ?? {};
  return Object.entries(networks).some(
    ([name, network]) =>
      name !== "lo" &&
      network.addresses.some(
        (address) => address.family === "inet" && address.scope === "global",
      ),
  );
}

/**
 * The arguments of the `lxc` command that runs the copy's server inside
 * the instance, as the user who owns the copy's files.
 *
 * @param {object} with_
 * @param {number} with_.port  The port the server listens on.
 * @param {number} with_.uid   The user's number on this machine.
 * @param {number} with_.gid   The user's group's number.
 * @returns {string[]}
 */
function serverArgs({ port, uid, gid }) {
  return [
    "exec",
    INSTANCE,
    "--user",
    String(uid),
    "--group",
    String(gid),
    "--cwd",
    COPY_INSIDE,
    "--env",
    `PORT=${port}`,
    "--env",
    "DRY_RUN=true",
    "--env",
    "HOME=/tmp",
    "--",
    path.posix.join(NODE_INSIDE, "bin", "node"),
    "--require",
    PRELOAD,
    "src/server.js",
  ];
}

/**
 * Stop and delete the tool's instance, when there is one.
 *
 * @param {(args: string[]) => object} run
 * @returns {boolean} Whether there was one.
 */
function removeInstance(run) {
  if (findInstance(run) === null) return false;
  lxc(run, ["delete", INSTANCE, "--force"]);
  return true;
}

module.exports = {
  COPY_INSIDE,
  INSTANCE,
  NODE_INSIDE,
  createInstance,
  devicesFor,
  findInstance,
  hasNetwork,
  isRunning,
  portOf,
  removeInstance,
  runLxc,
  serverArgs,
};
