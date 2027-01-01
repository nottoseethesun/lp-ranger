"use strict";

/**
 * @file util/test/dev-gallery-screenshots-run-copy.test.js
 * @description The gallery tool's `start` and `stop`, and its command
 *   line (util/dev/gallery-screenshots/run-copy.js and index.js), each
 *   run from the tool's own entry, `main`.
 *
 *   The checkout is a temp folder of the test's own. No lxd, no program
 *   and no server is started: a stand-in takes each `lxc` command and
 *   answers as lxd would, another stands for the started server and
 *   writes what the test says into the copy's log, and the clock is the
 *   test's, so a wait of two minutes takes no time.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { main } = require("../dev/gallery-screenshots/index");
const {
  COPY_FOLDER,
  SETTINGS_FOLDER,
} = require("../dev/gallery-screenshots/copy");
const { INSTANCE, serverArgs } = require("../dev/gallery-screenshots/instance");
const {
  COPY_LOG,
  logTail,
  startServer,
  waitForNetwork,
} = require("../dev/gallery-screenshots/run-copy");
const { SEND_BLOCK_LINE } = require("../dev/gallery-screenshots/send-block");
const {
  TOOL_COMMAND,
  TOOL_FOLDER,
} = require("../dev/gallery-screenshots/tool");

/** The tool's own files the copy's server loads, from a checkout's root. */
const TOOL_DIR = path.join("util", "dev", "gallery-screenshots");

/** The last line `start` prints once the copy runs. */
const RUNNING_LAST_LINE = "Ctrl+C here stops the copy and removes it.";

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
 * Make a checkout that `start` takes: built, with a wallet.
 *
 * @returns {string} Its root.
 */
function makeCheckout() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-run-test-"));
  put(root, "package.json", "{}\n");
  put(root, path.join("src", "server.js"), "// the server\n");
  put(root, path.join("src", "client", "web", "dist", "index.html"), "<p>\n");
  put(root, path.join(SETTINGS_FOLDER, "wallet.json"), "{}\n");
  put(
    root,
    path.join(SETTINGS_FOLDER, "api-keys.json"),
    '{"telegramBotTokenEncrypted":{},"moralisEncrypted":{}}\n',
  );
  put(root, path.join("app-data", "position-records.json"), "{}\n");
  put(root, path.join(TOOL_DIR, "copy-preload.js"), "// preload\n");
  put(root, path.join(TOOL_DIR, "send-block.js"), "// block\n");
  return root;
}

/**
 * A stand-in for lxd: it keeps each `lxc` command, has an instance of
 * the tool's name from `init` to `delete`, and gives that instance its
 * network after a number of looks.
 *
 * @param {object} [of]
 * @param {boolean} [of.there]  Whether the instance is there at first.
 * @param {number} [of.networkAfterLooks]  Looks at a started instance
 *   before it has its network.
 * @param {string} [of.status]  How lxd lists the instance.
 * @param {string|null} [of.listen]  Where the instance's `dashboard`
 *   device listens; null for an instance without that device.
 * @returns {object} With `run`, `commands` and `there`.
 */
function standInLxd({
  there = false,
  networkAfterLooks = 0,
  status = "Running",
  listen = "tcp:127.0.0.1:5565",
} = {}) {
  const lxd = { commands: [], there, started: false, looks: 0 };
  const devices = listen === null ? {} : { dashboard: { listen } };
  lxd.run = (args) => {
    lxd.commands.push(args);
    if (args[0] === "init") lxd.there = true;
    if (args[0] === "start") lxd.started = true;
    if (args[0] === "delete") lxd.there = false;
    if (args[0] !== "list") return { status: 0, stdout: "", stderr: "" };
    const network = {};
    if (lxd.started) {
      lxd.looks += 1;
      if (lxd.looks > networkAfterLooks)
        network.eth0 = { addresses: [{ family: "inet", scope: "global" }] };
    }
    const instance = { name: INSTANCE, status, devices, state: { network } };
    const instances = lxd.there ? [instance] : [];
    return { status: 0, stdout: JSON.stringify(instances), stderr: "" };
  };
  return lxd;
}

/**
 * Everything one run of the tool is given, and what it did.
 *
 * @param {string} root  The checkout.
 * @param {object} [of]
 * @param {object} [of.lxd]         The stand-in lxd.
 * @param {string} [of.serverLog]   What the started server writes at once.
 * @param {boolean} [of.serverEndsAtOnce]
 * @param {boolean} [of.dashboardAnswers]
 * @param {string} [of.whenRunning]  `stop` sends a stop signal once the
 *   copy runs; `server-ends` ends the server then.
 * @param {boolean} [of.stopAtFirstSleep]
 * @returns {object} With `seams`, for `main`, and what was printed, said,
 *   started and asked.
 */
function runOf(root, of = {}) {
  const lxd = of.lxd ?? standInLxd();
  const run = { lxd, printed: [], said: [], spawned: [], asked: [] };
  let clock = 0;
  let stop = null;
  let child = null;
  const whenRunning = () => {
    if (of.whenRunning === "stop") stop();
    if (of.whenRunning === "server-ends") child.emit("exit", 0);
  };
  run.seams = {
    root,
    nodeDir: "/home/dev/node",
    uid: 1000,
    gid: 1001,
    lxc: lxd.run,
    print: (line) => {
      run.printed.push(line);
      if (line === RUNNING_LAST_LINE) setImmediate(whenRunning);
    },
    say: (line) => run.said.push(line),
    write: (text) => run.printed.push(text),
    writeError: (text) => run.said.push(text),
    spawn: (program, args, options) => {
      child = new EventEmitter();
      const keys = path.join(
        root,
        COPY_FOLDER,
        SETTINGS_FOLDER,
        "api-keys.json",
      );
      run.spawned.push({ program, args, keys: fs.readFileSync(keys, "utf8") });
      const text = of.serverLog ?? `${SEND_BLOCK_LINE}\n`;
      if (text !== "") fs.writeSync(options.stdio[1], text);
      if (of.serverEndsAtOnce === true)
        setImmediate(() => child.emit("exit", 1));
      return child;
    },
    fetch: async (url) => {
      run.asked.push(url);
      return { ok: of.dashboardAnswers !== false };
    },
    /*-
    A sleep ends at the event loop's next turn, as a real one does, so
    what the started server does meanwhile is seen before the next look.
    */
    sleep: (ms) =>
      new Promise((resolve) => {
        setImmediate(() => {
          clock += ms;
          if (of.stopAtFirstSleep === true) stop();
          resolve();
        });
      }),
    now: () => clock,
    onStopSignal: (onStop) => {
      stop = onStop;
    },
  };
  return run;
}

/** The first words of each `lxc` command a run gave, in order. */
function lxcWords(run, count) {
  return run.lxd.commands.map((args) => args.slice(0, count).join(" "));
}

describe("gallery tool: start", () => {
  let root;

  beforeEach(() => {
    root = makeCheckout();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("runs the copy, says where it is, and removes it at a stop signal", async () => {
    const run = runOf(root, { whenRunning: "stop" });
    const code = await main(
      ["start", "--port", "5601", "--image", "an-image"],
      run.seams,
    );
    assert.equal(code, 0);
    assert.deepEqual(run.said, []);
    assert.deepEqual(run.printed.slice(0, 5), [
      "Making the copy ...",
      `Making the lxd instance ${INSTANCE} from an-image ...`,
      "Starting the copy's server ...",
      "",
      "The copy of LP Ranger is running at http://127.0.0.1:5601",
    ]);
    assert.deepEqual(run.printed.slice(-3), [
      "Stopping the copy ...",
      `Removed the lxd instance ${INSTANCE}.`,
      "Removed the copy.",
    ]);
    assert.equal(run.lxd.there, false);
    assert.equal(fs.existsSync(path.join(root, COPY_FOLDER)), false);
  });

  it("makes the instance only after it has seen there is none", async () => {
    const run = runOf(root, { whenRunning: "stop" });
    await main(["start"], run.seams);
    assert.deepEqual(lxcWords(run, 2).slice(0, 7), [
      "list --format",
      "init ubuntu:26.04",
      "config device",
      "config device",
      "config device",
      "config device",
      `start ${INSTANCE}`,
    ]);
    assert.deepEqual(run.lxd.commands.at(-1), ["delete", INSTANCE, "--force"]);
  });

  it("starts the copy's server as the instance module says", async () => {
    const run = runOf(root, { whenRunning: "stop" });
    await main(["start", "--port", "5601"], run.seams);
    assert.equal(run.spawned.length, 1);
    assert.equal(run.spawned[0].program, "lxc");
    assert.deepEqual(
      run.spawned[0].args,
      serverArgs({ port: 5601, uid: 1000, gid: 1001 }),
    );
    assert.deepEqual(run.asked, ["http://127.0.0.1:5601/api/status"]);
  });

  it("has made the copy's settings safe before the server starts", async () => {
    const run = runOf(root, { whenRunning: "stop" });
    await main(["start"], run.seams);
    assert.deepEqual(JSON.parse(run.spawned[0].keys), { moralisEncrypted: {} });
  });

  it("waits for the instance's network", async () => {
    const lxd = standInLxd({ networkAfterLooks: 3 });
    const run = runOf(root, { lxd, whenRunning: "stop" });
    assert.equal(await main(["start"], run.seams), 0);
    assert.equal(run.spawned.length, 1);
    assert.ok(lxd.looks > 3);
  });

  it("gives up on a network that never comes, and removes all", async () => {
    const lxd = standInLxd({ networkAfterLooks: Infinity });
    const run = runOf(root, { lxd });
    assert.equal(await main(["start"], run.seams), 1);
    assert.deepEqual(run.said, [
      "Gave up waiting for the instance's network.",
      "(the copy's server wrote nothing)",
    ]);
    assert.equal(run.spawned.length, 0);
    assert.equal(lxd.there, false);
    assert.equal(fs.existsSync(path.join(root, COPY_FOLDER)), false);
  });

  it("does not go on without the send block's line in the copy's log", async () => {
    const serverLog = "[server] listening\n[server] ready\n";
    const run = runOf(root, { serverLog });
    assert.equal(await main(["start"], run.seams), 1);
    assert.deepEqual(run.said, [
      "Gave up waiting for the copy's server.",
      "[server] listening\n[server] ready",
    ]);
    assert.deepEqual(run.asked, []);
    assert.equal(
      run.printed.some((line) => line.includes("is running at")),
      false,
    );
    assert.equal(run.lxd.there, false);
    assert.equal(fs.existsSync(path.join(root, COPY_FOLDER)), false);
  });

  it("does not go on while the copy's dashboard does not answer", async () => {
    const run = runOf(root, { dashboardAnswers: false });
    assert.equal(await main(["start"], run.seams), 1);
    assert.equal(run.said[0], "Gave up waiting for the copy's server.");
    assert.ok(run.asked.length > 1);
    assert.equal(run.lxd.there, false);
  });

  it("shows the last lines of the copy's log when the start fails", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    const run = runOf(root, { serverLog: lines.join("\n") + "\n" });
    await main(["start"], run.seams);
    assert.equal(run.said[1], lines.slice(5).join("\n"));
  });

  it("fails when the copy's server ends as it starts", async () => {
    const run = runOf(root, {
      serverEndsAtOnce: true,
      dashboardAnswers: false,
    });
    assert.equal(await main(["start"], run.seams), 1);
    assert.equal(run.said[0], "The copy's server ended as it started.");
    assert.equal(run.lxd.there, false);
    assert.equal(fs.existsSync(path.join(root, COPY_FOLDER)), false);
  });

  it("removes the copy when its server ends by itself", async () => {
    const run = runOf(root, { whenRunning: "server-ends" });
    assert.equal(await main(["start"], run.seams), 0);
    assert.equal(run.printed.at(-1), "Removed the copy.");
    assert.equal(run.lxd.there, false);
  });

  it("stops at a stop signal that comes while it waits", async () => {
    const lxd = standInLxd({ networkAfterLooks: Infinity });
    const run = runOf(root, { lxd, stopAtFirstSleep: true });
    assert.equal(await main(["start"], run.seams), 1);
    assert.equal(
      run.said[0],
      "Stopped while waiting for the instance's network.",
    );
    assert.equal(lxd.there, false);
    assert.equal(fs.existsSync(path.join(root, COPY_FOLDER)), false);
  });

  it("keeps the copy's log after the copy is removed", async () => {
    const run = runOf(root, { whenRunning: "stop" });
    await main(["start"], run.seams);
    const log = fs.readFileSync(path.join(root, COPY_LOG), "utf8");
    assert.equal(log, `${SEND_BLOCK_LINE}\n`);
  });
});

describe("gallery tool: what start refuses", () => {
  let root;

  beforeEach(() => {
    root = makeCheckout();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** Run `start` and say that nothing was made or removed. */
  async function refused(run) {
    assert.equal(await main(["start"], run.seams), 1);
    assert.deepEqual(run.printed, []);
    assert.equal(run.spawned.length, 0);
    const changing = run.lxd.commands.filter((args) => args[0] !== "list");
    assert.deepEqual(changing, []);
    return run.said;
  }

  it("is a dashboard that is not built", async () => {
    fs.rmSync(path.join(root, "src", "client", "web", "dist"), {
      recursive: true,
    });
    assert.deepEqual(await refused(runOf(root)), [
      "The dashboard is not built. Run `npm run build` first.",
    ]);
    assert.equal(fs.existsSync(path.join(root, COPY_FOLDER)), false);
  });

  it("is a checkout with no wallet", async () => {
    fs.rmSync(path.join(root, SETTINGS_FOLDER, "wallet.json"));
    assert.deepEqual(await refused(runOf(root)), [
      "No wallet is imported, so there are no positions to show.",
    ]);
    assert.equal(fs.existsSync(path.join(root, COPY_FOLDER)), false);
  });

  it("is a copy that runs already: it says so, with the copy's own address, and leaves it as it is", async () => {
    const running = path.join(COPY_FOLDER, "src", "server.js");
    put(root, running, "// the running copy's\n");
    const lxd = standInLxd({ there: true, listen: "tcp:127.0.0.1:6001" });
    const run = runOf(root, { lxd });
    assert.deepEqual(await refused(run), [
      "A copy is running already, at http://127.0.0.1:6001, in the lxd " +
        `instance ${INSTANCE}. Use that one: open the address in your ` +
        "browser, and take its pictures with the shoot command. To stop " +
        "it, press Ctrl+C in the terminal of its start, or run: " +
        "npm run create-gallery-screenshots -- stop",
    ]);
    assert.deepEqual(run.asked, ["http://127.0.0.1:6001/api/status"]);
    assert.equal(lxd.there, true);
    assert.equal(
      fs.readFileSync(path.join(root, running), "utf8"),
      "// the running copy's\n",
    );
  });

  it("is an instance that no copy answers in", async () => {
    const lxd = standInLxd({ there: true });
    const run = runOf(root, { lxd, dashboardAnswers: false });
    assert.deepEqual(await refused(run), [
      `An lxd instance named ${INSTANCE} is there already, and no copy ` +
        "answers at http://127.0.0.1:5565: a run left it behind, or a " +
        "start in another terminal is not done yet. Remove what was left " +
        "with: npm run create-gallery-screenshots -- stop",
    ]);
    assert.deepEqual(run.asked, ["http://127.0.0.1:5565/api/status"]);
    assert.equal(lxd.there, true);
  });

  it("is an instance that is paused, stopped or without a port, which it asks nothing", async () => {
    const kinds = [
      { status: "Frozen", where: "at http://127.0.0.1:5565" },
      { status: "Stopped", where: "at http://127.0.0.1:5565" },
      { listen: null, where: "in it" },
    ];
    for (const { where, ...kind } of kinds) {
      const run = runOf(root, { lxd: standInLxd({ there: true, ...kind }) });
      const said = await refused(run);
      assert.equal(said.length, 1);
      const start = `An lxd instance named ${INSTANCE} is there already, and`;
      assert.ok(said[0].startsWith(`${start} no copy answers ${where}: `));
      assert.deepEqual(run.asked, []);
    }
  });
});

describe("gallery tool: stop", () => {
  let root;

  beforeEach(() => {
    root = makeCheckout();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("removes the instance and the copy a run left, and keeps the pictures", async () => {
    put(root, path.join(COPY_FOLDER, "src", "server.js"), "// left\n");
    put(root, path.join(TOOL_FOLDER, "shots", "a.png"), "png");
    const run = runOf(root, { lxd: standInLxd({ there: true }) });
    assert.equal(await main(["stop"], run.seams), 0);
    assert.deepEqual(run.printed, [
      `Removed the lxd instance ${INSTANCE}.`,
      "Removed the copy.",
      "Nothing of the copy is left. The pictures are kept.",
    ]);
    assert.equal(run.lxd.there, false);
    assert.equal(fs.existsSync(path.join(root, COPY_FOLDER)), false);
    assert.ok(fs.existsSync(path.join(root, TOOL_FOLDER, "shots", "a.png")));
  });

  it("says so when nothing was left", async () => {
    const run = runOf(root);
    assert.equal(await main(["stop"], run.seams), 0);
    assert.deepEqual(run.printed, [
      "Nothing of the copy is left. The pictures are kept.",
    ]);
    assert.deepEqual(lxcWords(run, 1), ["list"]);
  });

  it("fails with lxd's own words when lxd cannot be asked", async () => {
    const run = runOf(root);
    run.seams.lxc = () => ({ status: 1, stdout: "", stderr: "no lxd\n" });
    assert.equal(await main(["stop"], run.seams), 1);
    assert.deepEqual(run.said, ["lxc list --format json failed: no lxd"]);
  });
});

describe("gallery tool: a server in an instance the caller names", () => {
  it("waits for that one's network, and runs there with the log given", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-run-test-"));
    const logFile = path.join(folder, "a.log");
    const network = {
      eth0: { addresses: [{ family: "inet", scope: "global" }] },
    };
    const listed = JSON.stringify([{ name: "another", state: { network } }]);
    const spawned = [];
    let clock = 0;
    const run = {
      uid: 1000,
      gid: 1001,
      lxc: () => ({ status: 0, stdout: listed, stderr: "" }),
      fetch: async () => ({ ok: true }),
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
      spawn: (program, args, options) => {
        spawned.push([program, ...args]);
        fs.writeSync(options.stdio[1], `${SEND_BLOCK_LINE}\n`);
        return new EventEmitter();
      },
    };
    const goOn = () => false;
    try {
      await waitForNetwork(run, goOn, "another");
      await startServer(run, { port: 5601, logFile }, goOn, "another");
      const server = { port: 5601, uid: 1000, gid: 1001 };
      assert.deepEqual(spawned, [["lxc", ...serverArgs(server, "another")]]);
      assert.equal(logTail(logFile), SEND_BLOCK_LINE);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("gallery tool: the command line", () => {
  /** Run the tool with these arguments in a checkout that holds nothing. */
  async function ran(argv) {
    const run = runOf(os.tmpdir());
    const code = await main(argv, run.seams);
    return { code, out: run.printed.join(""), err: run.said.join("") };
  }

  it("prints its help, with the commands and what the copy cannot do", async () => {
    const { code, out } = await ran(["--help"]);
    assert.equal(code, 0);
    for (const word of ["start", "shoot", "stop", "It sends no", "Exit codes:"])
      assert.ok(out.includes(word), word);
  });

  it("prints a command's own help", async () => {
    const { code, out } = await ran(["shoot", "--help"]);
    assert.equal(code, 0);
    for (const option of ["--main", "--charts", "--only", "--wait-minutes"])
      assert.ok(out.includes(option), option);
  });

  it("names the npm script that runs it, in its help and in what it prints", async () => {
    const packageFile = path.join(__dirname, "..", "..", "package.json");
    const { scripts } = JSON.parse(fs.readFileSync(packageFile, "utf8"));
    assert.ok(TOOL_COMMAND.startsWith("npm run "));
    const script = TOOL_COMMAND.slice("npm run ".length);
    assert.equal(scripts[script], "node util/dev/gallery-screenshots");
    const { out } = await ran(["--help"]);
    assert.ok(out.includes(`Usage: ${script} [options] [command]`));
    assert.ok(out.includes(`$ ${TOOL_COMMAND} -- start`));
  });

  it("refuses a command it does not have", async () => {
    const { code, err } = await ran(["launch"]);
    assert.equal(code, 1);
    assert.ok(err.includes("unknown command 'launch'"));
  });

  it("refuses a port outside the range", async () => {
    const { code, err } = await ran(["start", "--port", "80"]);
    assert.equal(code, 1);
    assert.ok(err.includes("It is a whole number from 1024 to 65535."));
  });

  it("refuses an NFT id that is not all digits", async () => {
    const one = await ran(["shoot", "--main", "12a"]);
    assert.equal(one.code, 1);
    assert.ok(one.err.includes("It is one NFT id, all digits."));
    const several = await ran(["shoot", "--charts", "12,x"]);
    assert.equal(several.code, 1);
    assert.ok(
      several.err.includes("It is one NFT id, or several parted by commas."),
    );
  });

  it("refuses an argument a command does not take", async () => {
    const { code, err } = await ran(["stop", "now"]);
    assert.equal(code, 1);
    assert.ok(err.includes("too many arguments"));
  });
});
