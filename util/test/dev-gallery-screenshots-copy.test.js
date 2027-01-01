"use strict";

/**
 * @file util/test/dev-gallery-screenshots-copy.test.js
 * @description The gallery tool's copy of LP Ranger and the lxd instance
 *   it runs in (util/dev/gallery-screenshots/copy.js and instance.js).
 *
 *   The copy is made from a checkout of the test's own, a temp folder
 *   holding a few files of each kind, so the cases can say what goes
 *   into the copy, what stays out, and that the operator's own files are
 *   left as they were. No lxd is asked: a stand-in takes each `lxc`
 *   command and answers as lxd would.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  COPY_FOLDER,
  SETTINGS_FOLDER,
  goesIntoCopy,
  makeCopy,
  removeCopy,
  withAutoCompoundOff,
  withoutTelegramKeys,
} = require("../dev/gallery-screenshots/copy");
const {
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
} = require("../dev/gallery-screenshots/instance");

/** The tool's own files the copy's server loads, from a checkout's root. */
const TOOL_DIR = path.join("util", "dev", "gallery-screenshots");

/** The stored api keys of the test's checkout. */
const API_KEYS = {
  coingeckoEncrypted: { salt: "aa", data: "bb" },
  coingeckoKeyType: "demo",
  telegramBotTokenEncrypted: { salt: "cc", data: "dd" },
  telegramChatIdEncrypted: { salt: "ee", data: "ff" },
};

/** The bot's settings of the test's checkout. */
const BOT_CONFIG = {
  global: { triggerType: "oor" },
  positions: {
    "chain-a-0xWallet-0xManager-101": {
      status: "running",
      autoCompoundEnabled: true,
    },
    "chain-a-0xWallet-0xManager-102": { status: "stopped" },
  },
};

/**
 * Write a file of the test's checkout, with the folders above it.
 *
 * @param {string} root
 * @param {string} relative
 * @param {string} text
 */
function put(root, relative, text) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/**
 * Make the test's checkout.
 *
 * @returns {string} Its root.
 */
function makeCheckout() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-copy-test-"));
  put(root, "package.json", '{"name":"checkout"}\n');
  put(root, ".env", "WALLET_PASSWORD=not-copied\n");
  put(root, path.join("src", "server.js"), "// the server\n");
  put(root, path.join("src", "client", "web", "dist", "index.html"), "<p>\n");
  put(root, path.join(SETTINGS_FOLDER, "wallet.json"), '{"wallet":1}\n');
  put(root, path.join(SETTINGS_FOLDER, "api-keys.json"), text(API_KEYS));
  put(root, path.join(SETTINGS_FOLDER, "bot-config.json"), text(BOT_CONFIG));
  put(root, path.join(SETTINGS_FOLDER, "bot-config.backup.json"), "{}\n");
  put(root, path.join("app-data", "scan-cache", "events.json"), "[1]\n");
  put(root, path.join("app-data", "position-records.json"), "{}\n");
  put(root, path.join("app-data", "position-records.backup.json"), "{}\n");
  put(root, path.join("app-data", "util", "other-tool", "report.csv"), "a\n");
  put(root, path.join(COPY_FOLDER, "src", "stale.js"), "// stale\n");
  put(root, path.join(TOOL_DIR, "copy-preload.js"), "// preload\n");
  put(root, path.join(TOOL_DIR, "send-block.js"), "// block\n");
  put(root, path.join(TOOL_DIR, "index.js"), "// the tool\n");
  put(root, path.join("node_modules", "dep", "index.js"), "// a dep\n");
  put(root, path.join("tmp", "lp-ranger.pid"), "1\n");
  return root;
}

/** A settings file's text, as the app writes one. */
function text(parsed) {
  return JSON.stringify(parsed, null, 2) + "\n";
}

/**
 * Every file under a folder, each as its path from that folder.
 *
 * @param {string} dir
 * @param {string} [below]
 * @returns {string[]} Sorted.
 */
function filesUnder(dir, below = "") {
  const found = [];
  for (const entry of fs.readdirSync(path.join(dir, below), {
    withFileTypes: true,
  })) {
    const relative = path.join(below, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(dir, relative));
    else found.push(relative);
  }
  return found.sort();
}

/**
 * A stand-in for `lxc`: it keeps each command's arguments and answers
 * the list command with the instances given.
 *
 * @param {object[]} instances  What lxd lists.
 * @param {object} [failing]    Answers by a command's first word.
 * @returns {{run: Function, commands: string[][]}}
 */
function standInLxc(instances, failing = {}) {
  const commands = [];
  const run = (args) => {
    commands.push(args);
    if (failing[args[0]] !== undefined) return failing[args[0]];
    const stdout = args[0] === "list" ? JSON.stringify(instances) : "";
    return { status: 0, stdout, stderr: "" };
  };
  return { run, commands };
}

/** An instance as lxd lists one, with these network interfaces. */
function listed(name, network = {}) {
  return { name, state: { network } };
}

describe("gallery tool: what goes into the copy", () => {
  it("is not the tools' own folders, the copy's among them", () => {
    assert.equal(goesIntoCopy(path.join("app-data", "util")), false);
    assert.equal(goesIntoCopy(COPY_FOLDER), false);
    assert.equal(
      goesIntoCopy(path.join("app-data", "util", "other-tool", "a.csv")),
      false,
    );
  });

  it("is not a safety copy of a file", () => {
    assert.equal(
      goesIntoCopy(path.join(SETTINGS_FOLDER, "bot-config.backup.json")),
      false,
    );
  });

  it("is everything else", () => {
    assert.equal(goesIntoCopy("app-data"), true);
    assert.equal(goesIntoCopy(path.join("app-data", "utilities.json")), true);
    assert.equal(goesIntoCopy(path.join(SETTINGS_FOLDER, "wallet.json")), true);
  });
});

describe("gallery tool: the settings as they go into the copy", () => {
  it("lose the Telegram keys and keep every other key", () => {
    assert.deepEqual(withoutTelegramKeys(API_KEYS), {
      coingeckoEncrypted: API_KEYS.coingeckoEncrypted,
      coingeckoKeyType: "demo",
    });
    assert.ok("telegramBotTokenEncrypted" in API_KEYS);
  });

  it("have auto-compound off for every position, and all else kept", () => {
    const changed = withAutoCompoundOff(BOT_CONFIG);
    assert.deepEqual(changed, {
      global: { triggerType: "oor" },
      positions: {
        "chain-a-0xWallet-0xManager-101": {
          status: "running",
          autoCompoundEnabled: false,
        },
        "chain-a-0xWallet-0xManager-102": {
          status: "stopped",
          autoCompoundEnabled: false,
        },
      },
    });
    const first = BOT_CONFIG.positions["chain-a-0xWallet-0xManager-101"];
    assert.equal(first.autoCompoundEnabled, true);
  });

  it("have an empty list of positions when the settings name none", () => {
    assert.deepEqual(withAutoCompoundOff({ global: {} }), {
      global: {},
      positions: {},
    });
  });
});

describe("gallery tool: the copy", () => {
  let root;

  beforeEach(() => {
    root = makeCheckout();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("holds the app, the settings and what the app kept of the chain", () => {
    const copyDir = makeCopy(root);
    assert.equal(copyDir, path.join(root, COPY_FOLDER));
    assert.deepEqual(filesUnder(copyDir), [
      path.join("app-config", "user-configurable", "api-keys.json"),
      path.join("app-config", "user-configurable", "bot-config.json"),
      path.join("app-config", "user-configurable", "wallet.json"),
      path.join("app-data", "position-records.json"),
      path.join("app-data", "scan-cache", "events.json"),
      "package.json",
      path.join("src", "client", "web", "dist", "index.html"),
      path.join("src", "server.js"),
      path.join(TOOL_DIR, "copy-preload.js"),
      path.join(TOOL_DIR, "send-block.js"),
    ]);
  });

  it("does not hold the operator's .env, nor what an earlier copy held", () => {
    const copyDir = makeCopy(root);
    assert.equal(fs.existsSync(path.join(copyDir, ".env")), false);
    assert.equal(fs.existsSync(path.join(copyDir, "src", "stale.js")), false);
  });

  it("has an empty tmp and an empty node_modules", () => {
    const copyDir = makeCopy(root);
    assert.deepEqual(fs.readdirSync(path.join(copyDir, "tmp")), []);
    assert.deepEqual(fs.readdirSync(path.join(copyDir, "node_modules")), []);
  });

  it("holds the settings with the two changes made", () => {
    const settings = path.join(makeCopy(root), SETTINGS_FOLDER);
    const read = (name) =>
      JSON.parse(fs.readFileSync(path.join(settings, name), "utf8"));
    assert.deepEqual(read("api-keys.json"), withoutTelegramKeys(API_KEYS));
    assert.deepEqual(read("bot-config.json"), withAutoCompoundOff(BOT_CONFIG));
    assert.deepEqual(read("wallet.json"), { wallet: 1 });
  });

  it("leaves the operator's own settings as they were", () => {
    makeCopy(root);
    const settings = path.join(root, SETTINGS_FOLDER);
    const read = (name) => fs.readFileSync(path.join(settings, name), "utf8");
    assert.equal(read("api-keys.json"), text(API_KEYS));
    assert.equal(read("bot-config.json"), text(BOT_CONFIG));
  });

  it("is made without a settings file the checkout does not hold", () => {
    fs.rmSync(path.join(root, SETTINGS_FOLDER, "api-keys.json"));
    const copyDir = makeCopy(root);
    assert.equal(
      fs.existsSync(path.join(copyDir, SETTINGS_FOLDER, "api-keys.json")),
      false,
    );
  });

  it("is removed whole, the wallet's file in it included", () => {
    const copyDir = makeCopy(root);
    removeCopy(root);
    assert.equal(fs.existsSync(copyDir), false);
    assert.ok(fs.existsSync(path.join(root, SETTINGS_FOLDER, "wallet.json")));
  });
});

describe("gallery tool: lxd's command", () => {
  it("gives what lxc printed and its status", () => {
    const ran = [];
    const done = runLxc(["list"], (program, args, options) => {
      ran.push([program, args, options]);
      return { status: 0, stdout: "[]", stderr: "" };
    });
    assert.deepEqual(done, { status: 0, stdout: "[]", stderr: "" });
    assert.deepEqual(ran, [["lxc", ["list"], { encoding: "utf8" }]]);
  });

  it("says when lxc could not be run at all", () => {
    const absent = () => ({ error: new Error("spawnSync lxc ENOENT") });
    assert.throws(() => runLxc(["list"], absent), {
      message: "lxc could not be run: spawnSync lxc ENOENT",
    });
  });
});

describe("gallery tool: the lxd instance", () => {
  const with_ = {
    image: "ubuntu:26.04",
    copyDir: "/checkout/copy",
    modulesDir: "/checkout/node_modules",
    nodeDir: "/home/dev/node",
    port: 5565,
  };

  it("is found by the tool's own name, and by no other", () => {
    const some = standInLxc([listed("another"), listed(INSTANCE)]);
    assert.equal(findInstance(some.run).name, INSTANCE);
    assert.equal(findInstance(standInLxc([listed("another")]).run), null);
    assert.deepEqual(some.commands, [["list", "--format", "json"]]);
  });

  it("fails with lxd's own words when a command fails", () => {
    const failing = { list: { status: 1, stdout: "", stderr: "no lxd\n" } };
    const { run } = standInLxc([], failing);
    assert.throws(() => findInstance(run), {
      message: "lxc list --format json failed: no lxd",
    });
  });

  it("is given the copy to write, and the modules and Node.js to read", () => {
    const devices = devicesFor(with_);
    assert.deepEqual(devices[0], [
      "copy",
      "disk",
      "source=/checkout/copy",
      `path=${COPY_INSIDE}`,
      "shift=true",
    ]);
    assert.deepEqual(devices[1], [
      "modules",
      "disk",
      "source=/checkout/node_modules",
      `path=${COPY_INSIDE}/node_modules`,
      "readonly=true",
      "shift=true",
    ]);
    assert.deepEqual(devices[2], [
      "node",
      "disk",
      "source=/home/dev/node",
      `path=${NODE_INSIDE}`,
      "readonly=true",
      "shift=true",
    ]);
  });

  it("is given the copy's port on this machine's own address only", () => {
    const devices = devicesFor(with_);
    assert.equal(devices.length, 4);
    assert.deepEqual(devices[3], [
      "dashboard",
      "proxy",
      "listen=tcp:127.0.0.1:5565",
      "connect=tcp:127.0.0.1:5565",
    ]);
  });

  it("gives its port back, read from the device it was given", () => {
    const [name, , ...settings] = devicesFor({ ...with_, port: 6001 })[3];
    const device = Object.fromEntries(settings.map((one) => one.split("=")));
    assert.equal(portOf({ devices: { [name]: device } }), 6001);
    assert.equal(portOf({ devices: {} }), null);
    assert.equal(portOf(listed(INSTANCE)), null);
  });

  it("runs only when lxd lists it as running", () => {
    assert.equal(isRunning({ status: "Running" }), true);
    assert.equal(isRunning({ status: "Frozen" }), false);
    assert.equal(isRunning({ status: "Stopped" }), false);
  });

  it("is made from the image, given its devices, then started", () => {
    const { run, commands } = standInLxc([]);
    createInstance(run, with_);
    assert.deepEqual(
      commands.map((args) => args.slice(0, 5).join(" ")),
      [
        `init ubuntu:26.04 ${INSTANCE}`,
        `config device add ${INSTANCE} copy`,
        `config device add ${INSTANCE} modules`,
        `config device add ${INSTANCE} node`,
        `config device add ${INSTANCE} dashboard`,
        `start ${INSTANCE}`,
      ],
    );
  });

  it("is not started when a device cannot be given", () => {
    const failing = { config: { status: 1, stdout: "", stderr: "no disk\n" } };
    const { run, commands } = standInLxc([], failing);
    assert.throws(() => createInstance(run, with_), /failed: no disk$/);
    assert.equal(
      commands.some((args) => args[0] === "start"),
      false,
    );
  });

  it("has its network once an interface has an address of its own", () => {
    const address = (family, scope) => ({ addresses: [{ family, scope }] });
    const online = (network) =>
      hasNetwork(standInLxc([listed(INSTANCE, network)]).run);
    assert.equal(online({ eth0: address("inet", "global") }), true);
    assert.equal(online({ lo: address("inet", "global") }), false);
    assert.equal(online({ eth0: address("inet6", "global") }), false);
    assert.equal(online({ eth0: address("inet", "link") }), false);
    assert.equal(online({}), false);
    assert.equal(hasNetwork(standInLxc([]).run), false);
  });

  it("runs the copy's server in dry-run mode, the send block first", () => {
    assert.deepEqual(serverArgs({ port: 5565, uid: 1000, gid: 1001 }), [
      "exec",
      INSTANCE,
      "--user",
      "1000",
      "--group",
      "1001",
      "--cwd",
      COPY_INSIDE,
      "--env",
      "PORT=5565",
      "--env",
      "DRY_RUN=true",
      "--env",
      "HOME=/tmp",
      "--",
      `${NODE_INSIDE}/bin/node`,
      "--require",
      "./util/dev/gallery-screenshots/copy-preload.js",
      "src/server.js",
    ]);
  });

  it("is another one where the caller names it", () => {
    const network = {
      eth0: { addresses: [{ family: "inet", scope: "global" }] },
    };
    const lxd = standInLxc([listed(INSTANCE), listed("another", network)]);
    assert.equal(findInstance(lxd.run, "another").name, "another");
    assert.equal(hasNetwork(lxd.run, "another"), true);
    createInstance(lxd.run, with_, "another");
    assert.equal(removeInstance(lxd.run, "another"), true);
    const changing = lxd.commands.filter((args) => args[0] !== "list");
    assert.equal(changing.length, 7);
    for (const args of changing) {
      assert.ok(args.includes("another"), args.join(" "));
      assert.ok(!args.includes(INSTANCE), args.join(" "));
    }
    const server = { port: 5565, uid: 1000, gid: 1001 };
    assert.deepEqual(serverArgs(server, "another"), [
      "exec",
      "another",
      ...serverArgs(server).slice(2),
    ]);
  });

  it("is deleted when it is there, and only then", () => {
    const there = standInLxc([listed(INSTANCE)]);
    assert.equal(removeInstance(there.run), true);
    assert.deepEqual(there.commands[1], ["delete", INSTANCE, "--force"]);
    const none = standInLxc([listed("another")]);
    assert.equal(removeInstance(none.run), false);
    assert.deepEqual(none.commands, [["list", "--format", "json"]]);
  });
});
