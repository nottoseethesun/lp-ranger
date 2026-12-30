"use strict";

/**
 * @file test/write-if-changed.test.js
 * @description A file the build makes is written only when its text has
 *   changed (scripts/_write-if-changed.js). A watch builds the front end
 *   again when one of its files is written, and each build makes these files
 *   again. Written over with the same text, one would set off a build in
 *   every watch running, and that build would write it again: two watches,
 *   as `npm run build:watch` beside `npm run build-and-start`, would keep
 *   each other building without end.
 *
 *   The scripts each build runs are driven on the real files, which the
 *   gate's build has just made, with writing switched off: a file must not
 *   be written, and is not, whatever the script does.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { writeIfChanged } = require("../scripts/_write-if-changed");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

/** Long ago, so a write shows in the time a file was last changed. */
const BEFORE = new Date("2020-01-01T00:00:00Z");

describe("writeIfChanged", () => {
  it("writes a file that is not there, or holds another text", () => {
    const file = path.join(makeTestTempFolder("write-if-changed"), "a.txt");
    for (const text of ["one", "two"]) {
      assert.equal(writeIfChanged(file, text), true);
      assert.equal(fs.readFileSync(file, "utf8"), text);
    }
  });

  it("leaves a file that holds the same text alone", () => {
    const file = path.join(makeTestTempFolder("write-if-changed"), "a.txt");
    fs.writeFileSync(file, "one");
    fs.utimesSync(file, BEFORE, BEFORE);
    assert.equal(writeIfChanged(file, "one"), false);
    assert.equal(fs.statSync(file).mtimeMs, BEFORE.getTime());
  });
});

describe("a script that makes a front-end file from another", () => {
  for (const [script, run] of [
    ["build-manual-content.js", (loaded) => loaded.build()],
    ["build-disclosure-content.js", () => "loading it runs it"],
    ["build-ui-tokens.js", (loaded) => loaded.main()],
  ])
    it(`${script} writes nothing when its file is up to date`, (t) => {
      const write = t.mock.method(fs, "writeFileSync", () => {});
      run(require(path.join("..", "scripts", script)));
      assert.deepEqual(
        write.mock.calls.map((call) => call.arguments[0]),
        [],
      );
    });
});
