"use strict";

/**
 * @file test/build-and-start.test.js
 * @description `npm run build-and-start` builds LP Ranger, then starts the
 *   server, and goes on watching the front end while the server runs, so a
 *   developer sees an edit by reloading the browser tab
 *   (scripts/build-and-start.js). The server starts only once the first
 *   build is there to send, and the command ends as the server does.
 *
 *   Drives `buildAndServe` with stand-ins for the build, for starting the
 *   server and for ending the process, so nothing is built or started. Its
 *   `--help` is tested in test/build-and-start-help.test.js, and its
 *   deletion step in test/build-and-start-delete-all.test.js.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { log } = require("../src/lib/log");
const { buildAndServe } = require("../scripts/build-and-start");

const ROOT = path.join(__dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "build-and-start.js");
const SERVER = path.join(ROOT, "src", "server.js");

/**
 * Run `buildAndServe` with everything it does noted and none of it done.
 * @param {string[]} args  The operator's flags.
 * @param {Function} buildFirst  Stands for the build.
 * @returns {{done: *[], server: EventEmitter, run: Promise<void>}}  What was
 *   done, in order; the server it starts, to end as a test wants; and the
 *   run.
 */
function noted(args, buildFirst) {
  const done = [];
  const server = new EventEmitter();
  const run = buildAndServe(
    args,
    async (watch) => {
      done.push({ watch });
      const built = await buildFirst();
      done.push("the first build ended");
      return built;
    },
    (program, given, options) => {
      done.push({ program, given, options });
      return server;
    },
    (code) => done.push({ exit: code }),
  );
  return { done, server, run };
}

describe("build-and-start", () => {
  it("builds, watching, and starts the server once the first build has ended", async () => {
    const flags = ["--verbose", "--log-file", "/tmp/a.log"];
    const { done, run } = noted(flags, async () => true);
    await run;
    assert.deepEqual(done, [
      { watch: true },
      "the first build ended",
      {
        program: process.execPath,
        given: [SERVER, ...flags],
        options: { cwd: ROOT, stdio: "inherit" },
      },
    ]);
  });

  it("starts no server when the first build is not written, and says why", async () => {
    const { done, run } = noted([], async () => false);
    await assert.rejects(
      run,
      /The build failed, so the server was not started/,
    );
    assert.deepEqual(done, [{ watch: true }, "the first build ended"]);
  });

  it("starts no server when a step of the build fails", async () => {
    const { done, run } = noted([], async () => {
      throw new Error("scripts/build-api-doc.js failed");
    });
    await assert.rejects(run, /build-api-doc\.js failed/);
    assert.deepEqual(done, [{ watch: true }]);
  });

  for (const [how, status, code] of [
    ["by itself", 0, 0],
    ["with an error", 3, 3],
    ["by a signal", null, 1],
  ])
    it(`ends with ${code} when the server ends ${how}, and the watch with it`, async () => {
      const { done, server, run } = noted([], async () => true);
      await run;
      server.emit("exit", status);
      assert.deepEqual(done.at(-1), { exit: code });
    });

  it("says so and ends with 1 when the server cannot be started", async (t) => {
    const said = t.mock.method(log, "error", () => {});
    const { done, server, run } = noted([], async () => true);
    await run;
    server.emit("error", new Error("no such program"));
    assert.deepEqual(done.at(-1), { exit: 1 });
    assert.match(said.mock.calls[0].arguments.join(" "), /no such program/);
  });
});

describe("loading what build-and-start runs", () => {
  it("reads no .env, and leaves the environment the server takes as the shell set it", () => {
    /*-
     *  The server puts what the shell set before what `.env` says. Read
     *  here, `.env`'s values would reach it as though the shell had set
     *  them. Loaded in a process of its own: this one may have it loaded.
     */
    const check = `
      const before = JSON.stringify(process.env);
      require(${JSON.stringify(SCRIPT)});
      const loaded = Object.keys(require.cache);
      console.log(JSON.stringify({
        build: loaded.some((file) => file.endsWith("build-bundles.js")),
        dotenv: loaded.filter((file) => file.includes("dotenv")),
        same: JSON.stringify(process.env) === before,
      }));`;
    const { stdout, stderr } = spawnSync(process.execPath, ["-e", check], {
      cwd: ROOT,
      encoding: "utf8",
    });
    assert.equal(stderr, "");
    assert.deepEqual(JSON.parse(stdout), {
      build: true,
      dotenv: [],
      same: true,
    });
  });
});
