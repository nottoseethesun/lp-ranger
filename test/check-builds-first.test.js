"use strict";

/**
 * @file test/check-builds-first.test.js
 * @description No check runs before the build is done, in dev work or in
 *   c.i. The checks read what the build writes, so one run before it would
 *   read an older build's files, or find none on a fresh checkout.
 *   `npm run check` (scripts/check.js) therefore runs the build before any
 *   other program, and ends there when the build fails. The c.i. job
 *   (.github/workflows/ci.yml) runs that command and no check beside it,
 *   and each npm command that runs the whole suite alone builds first too.
 *
 *   scripts/check.js runs the whole gate when loaded, so its order is read
 *   rather than run.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const YAML = require("yaml");

const read = (file) =>
  fs.readFileSync(path.join(__dirname, "..", file), "utf8");

describe("the gate, npm run check", () => {
  const src = read("scripts/check.js");
  /*- Where the script starts a program: with `run` or `runAsync`, its own
   *  two ways to, their definitions left out. */
  const starts = [...src.matchAll(/(?<!function )\brun(?:Async)?\(/g)].map(
    ({ index }) => index,
  );

  it("runs the build before any other program", () => {
    assert.ok(starts.length > 1);
    assert.ok(
      src.slice(starts[0]).startsWith('run("npm", ["run", "build"]'),
      src.slice(starts[0], starts[0] + 60),
    );
    assert.equal(
      src.match(/\bspawnSync\(/g).length,
      1,
      "a program is started by run or runAsync alone",
    );
  });

  it("ends with nothing checked when the build fails", () => {
    const beforeTheFirstCheck = src.slice(starts[0], starts[1]);
    assert.match(
      beforeTheFirstCheck,
      /if \(buildRun\.status !== 0\) \{[^}]*process\.exit\(buildRun\.status\);\s*\}/,
    );
  });

  it("is the only check the c.i. job runs", () => {
    const { jobs } = YAML.parse(read(".github/workflows/ci.yml"));
    const commands = Object.values(jobs)
      .flatMap((job) => job.steps)
      .map((step) => step.run ?? "");
    assert.deepEqual(
      commands.filter((command) => /\bnpm (?:run|test)\b/.test(command)),
      ["npm run check"],
    );
  });
});

describe("the npm commands that run the whole suite alone", () => {
  const { scripts } = JSON.parse(read("package.json"));
  for (const command of ["test", "test:coverage", "test:watch"])
    it(`${command} builds first`, () => {
      assert.match(scripts[`pre${command}`], /\bnpm run build\b/);
    });
});
