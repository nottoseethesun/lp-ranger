"use strict";

/**
 * @file test/build.test.js
 * @description What a full build does, in what order, and what of it a watch
 *   does again (scripts/build.js). A full build does everything, the API
 *   reference included. A watch starts with one, and from then on builds the
 *   front end alone.
 *
 *   Drives `build` with stand-ins for the steps and for the bundling, so
 *   nothing is built. Running a step is checked with scripts of the test's
 *   own.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { build, runStep } = require("../scripts/build");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

const ROOT = path.join(__dirname, "..");
const SCRIPTS = path.join(ROOT, "scripts");

/** What a full build does once, first, in this order. */
const ONCE = ["copy-fonts.js", "build-info.js", "build-api-doc.js"];

/** What each build of the front end starts with, in any order. */
const GENERATORS = [
  "build-disclosure-content.js",
  "build-manual-content.js",
  "build-ui-tokens.js",
];

/**
 * Build with every step noted and none run.
 * @param {boolean} watch
 * @param {{rebuilds?: number, failing?: string}} [how]  How many times the
 *   front end is built again after the first, and a step that fails.
 * @returns {{done: string[], built: Promise<*>}}  The steps and the
 *   bundling, in the order they were started, and what the build gives.
 */
function noted(watch, { rebuilds = 0, failing = "" } = {}) {
  const done = [];
  const step = async (script) => {
    done.push(script);
    if (script === failing) throw new Error(`${script} failed`);
  };
  const bundle = async (watches, generate) => {
    for (let i = 0; i <= rebuilds; i += 1) {
      await generate();
      done.push(watches ? "bundle, watching" : "bundle");
    }
    return "what the bundling says";
  };
  return { done, built: build(watch, step, bundle) };
}

describe("a build of LP Ranger", () => {
  it("does everything once: the API reference first, then the front end", async () => {
    const { done, built } = noted(false);
    assert.equal(await built, "what the bundling says");
    assert.deepEqual(done.slice(0, 3), ONCE);
    assert.deepEqual(done.slice(3, 6).sort(), GENERATORS);
    assert.deepEqual(done.slice(6), ["bundle"]);
  });

  it("watching, builds the front end again, and nothing else", async () => {
    const { done, built } = noted(true, { rebuilds: 2 });
    await built;
    assert.deepEqual(done.slice(0, 3), ONCE);
    for (const start of [3, 7, 11]) {
      assert.deepEqual(done.slice(start, start + 3).sort(), GENERATORS);
      assert.equal(done[start + 3], "bundle, watching");
    }
    assert.equal(done.length, 15);
  });

  for (const watch of [false, true])
    it(`ends at the first step that fails${watch ? ", watching too" : ""}`, async () => {
      const { done, built } = noted(watch, { failing: "build-api-doc.js" });
      await assert.rejects(built, /build-api-doc\.js failed/);
      assert.deepEqual(done, ONCE);
    });

  it("gives the bundling a generated file's failure, to end that build with", async () => {
    const { done, built } = noted(false, { failing: "build-ui-tokens.js" });
    await assert.rejects(built, /build-ui-tokens\.js failed/);
    assert.ok(!done.includes("bundle"));
  });

  it("runs steps that are there to run", () => {
    for (const script of [...ONCE, ...GENERATORS])
      assert.ok(fs.existsSync(path.join(SCRIPTS, script)), script);
  });
});

describe("running a step", () => {
  /** A script of the test's own, named as `runStep` is given one. */
  const script = (code) => {
    const file = path.join(makeTestTempFolder("build-step"), "step.js");
    fs.writeFileSync(file, code);
    return path.relative(SCRIPTS, file);
  };

  it("runs it from the project's folder, whatever folder it is run in, and waits for it to end", async () => {
    const elsewhere = makeTestTempFolder("build-step");
    const made = path.join(elsewhere, "made.txt");
    const here = process.cwd();
    process.chdir(elsewhere);
    try {
      await runStep(
        script(
          `setTimeout(() => require("fs").writeFileSync(${JSON.stringify(made)}, process.cwd()), 50)`,
        ),
      );
    } finally {
      process.chdir(here);
    }
    assert.equal(fs.readFileSync(made, "utf8"), path.resolve(ROOT));
  });

  it("fails when it fails, naming it", async () => {
    await assert.rejects(runStep(script("process.exit(3)")), /step\.js failed/);
  });
});

describe("the npm commands", () => {
  const { scripts } = JSON.parse(
    fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
  );

  it("build in full by npm run build, and watch by npm run build:watch", () => {
    assert.equal(scripts.build, "node scripts/build.js");
    assert.equal(scripts["build:watch"], "node scripts/build.js --watch");
  });
});
