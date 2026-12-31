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
 *   The two scripts that read only files that ship are driven on the real
 *   files, which the gate's build has just made, with writing switched
 *   off: a file must not be written, and is not, whatever the script does.
 *   The third, `build-ui-tokens.js`, reads the layout settings, of which
 *   an operator may keep a copy of their own, and the gate builds before
 *   it sets that copy aside for the tests. So that script is driven on a
 *   file of the test's own, which it first brings up to date.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { writeIfChanged } = require("../scripts/_write-if-changed");
const { _setSinkForTests } = require("../src/lib/log");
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
  /**
   * The files `fn` writes, by name, with nothing written.
   *
   * TEST-ONLY global swap: the scripts write through `fs.writeFileSync`
   * and take no stand-in for it, so the swap records each file one would
   * write. Put back pristine in the `finally`, once `fn` has run.
   */
  function writtenBy(t, fn) {
    const write = t.mock.method(fs, "writeFileSync", () => {});
    try {
      fn();
      return write.mock.calls.map((call) => call.arguments[0]);
    } finally {
      write.mock.restore();
    }
  }

  for (const [script, run] of [
    ["build-manual-content.js", (loaded) => loaded.build()],
    ["build-disclosure-content.js", () => "loading it runs it"],
  ])
    it(`${script} writes nothing when its file is up to date`, (t) => {
      const written = writtenBy(t, () =>
        run(require(path.join("..", "scripts", script))),
      );
      assert.deepEqual(written, []);
    });

  it("build-ui-tokens.js writes nothing when its file is up to date", (t) => {
    const { main } = require("../scripts/build-ui-tokens");
    const file = path.join(
      makeTestTempFolder("write-if-changed"),
      "ui-tokens.css",
    );
    const said = [];
    const restoreLog = _setSinkForTests({ log: (...line) => said.push(line) });
    try {
      main(file);
      assert.match(fs.readFileSync(file, "utf8"), /--dialog-max-h: \d+px;/);
      assert.equal(said.length, 1, "the first run says it wrote the file");
      assert.deepEqual(
        writtenBy(t, () => main(file)),
        [],
      );
      assert.equal(said.length, 1, "and the second says nothing");
    } finally {
      restoreLog();
    }
  });
});
