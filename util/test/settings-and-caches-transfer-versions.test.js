"use strict";

/**
 * @file util/test/settings-and-caches-transfer-versions.test.js
 * @description What the settings and caches transfer tool
 *   (util/end-user/settings-and-caches-transfer/) makes of LP Ranger's
 *   versions.
 *
 *   A version goes by its release's number, or, on no release, by its git
 *   commit. An export says which one wrote the file, in the file's name
 *   too. An import of a file this same version wrote says nothing of it.
 *   Any other file, one whose version cannot be told among them, gets a
 *   warning in the import's one question. On y or Y the import goes ahead,
 *   and on any other answer it ends with nothing changed.
 *
 *   The installations are made up, each in a temp folder
 *   (util/test/_settings-and-caches-installs.js).
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const {
  VERSION,
  FILES_A,
  FILES_B,
  install,
  snapshot,
  toolFiles,
  run,
  handMade,
} = require("./_settings-and-caches-installs");

/** Versions as LP Ranger names them: on a release, and on none it knows. */
const RELEASE = { commit: "5e6f7a8b", tag: "1.2.3" };
const NEXT_RELEASE = { commit: "9c0d1e2f", tag: "1.2.4" };
const NO_VERSION = { commit: "unknown", tag: null };

/** How the tool names each. */
const IN_WORDS = {
  commit: "LP Ranger commit 1a2b3c4d",
  release: "LP Ranger 1.2.3",
  nextRelease: "LP Ranger 1.2.4",
  none: "an LP Ranger version that cannot be told",
};

/** The owner's words for what another version's file may come to. */
const FORMATS =
  "If there are configuration format or cache format differences, the " +
  "import will not work.";

/** The warning on a file from one version, imported into another. */
const warning = (from, here) =>
  `The file is from ${from}, and this installation runs ${here}. ${FORMATS}`;

/** A file that holds one `.env` line, which the version `madeBy` wrote. */
const writtenBy = (madeBy, line = "PORT=5601") =>
  handMade({ files: { ".env": `${line}\n` }, contents: { madeBy } });

describe("an export of the settings and caches", () => {
  it("names the version that wrote it, by its release's number, or by its commit on no release", async () => {
    for (const [version, name, words] of [
      [RELEASE, "1.2.3", IN_WORDS.release],
      [VERSION, "1a2b3c4d", IN_WORDS.commit],
      // A tag that is no release's number, and fits in no file's name.
      [{ ...VERSION, tag: "try/this" }, "1a2b3c4d", IN_WORDS.commit],
      [NO_VERSION, "unknown", IN_WORDS.none],
    ]) {
      const a = install(FILES_A);
      const done = await run(a, ["export"], { version });
      assert.equal(done.code, 0, done.text);
      assert.deepEqual(
        toolFiles(a).map((f) => path.basename(f)),
        [`settings-and-caches-${name}-2026-12-31T21-04-33Z.tar.xz`],
      );
      assert.ok(done.text.includes(`, from ${words}. It holds:`), done.text);
    }
  });
});

describe("an import of a file this same LP Ranger version wrote", () => {
  it("says nothing of it: by the release's number, or by the commit, however git shortened it", async () => {
    for (const [madeBy, version] of [
      [RELEASE, { ...RELEASE, commit: "9c0d1e2f" }],
      [RELEASE, { ...RELEASE, tag: null }],
      [VERSION, VERSION],
      [VERSION, { ...VERSION, commit: "1a2b3c4" }],
      [VERSION, { ...VERSION, commit: "1a2b3c4d5" }],
    ]) {
      const done = await run(install(), ["import", await writtenBy(madeBy)], {
        version,
      });
      assert.equal(done.code, 0, done.text);
      assert.deepEqual(done.asked, [], "there is nothing to ask");
    }
  });
});

describe("an import of a file another LP Ranger version wrote", () => {
  it("warns, naming both versions, asks whether the operator is sure, and goes ahead on a y", async () => {
    const otherCommit = { commit: "9c0d1e2f", tag: null };
    for (const [madeBy, version, from, here] of [
      [RELEASE, NEXT_RELEASE, IN_WORDS.release, IN_WORDS.nextRelease],
      [RELEASE, VERSION, IN_WORDS.release, IN_WORDS.commit],
      [otherCommit, VERSION, "LP Ranger commit 9c0d1e2f", IN_WORDS.commit],
      [NO_VERSION, VERSION, IN_WORDS.none, IN_WORDS.commit],
      [{ commit: "" }, VERSION, IN_WORDS.none, IN_WORDS.commit],
      [undefined, NO_VERSION, IN_WORDS.none, IN_WORDS.none],
    ]) {
      const b = install();
      const done = await run(b, ["import", await writtenBy(madeBy)], {
        version,
        answer: "y",
      });
      assert.ok(done.text.includes(`:33.000Z by ${from}. It holds:`));
      assert.deepEqual(done.asked, [
        `\nWARNING: ${warning(from, here)}\n\nAre you sure? [y/N] `,
      ]);
      assert.equal(done.code, 0, done.text);
      assert.deepEqual(snapshot(b), { ".env": "PORT=5601\n" });
    }
  });

  it("asks that and what goes in one question, and changes nothing unless the answer is y", async () => {
    const file = await writtenBy(RELEASE);
    for (const answer of ["", "n", "yes"]) {
      const b = install(FILES_B);
      const done = await run(b, ["import", file], { answer });
      assert.equal(done.code, 1);
      assert.equal(done.asked.length, 1);
      assert.match(
        done.asked[0],
        /own, which are removed:\n[^]*\n\nWARNING: [^\n]*\n\nAre you sure\? \[y\/N\] $/,
      );
      assert.match(done.text, /Exiting now\. Nothing was changed/);
      assert.deepEqual(snapshot(b), FILES_B);
      assert.deepEqual(toolFiles(b), []);
    }
  });

  it("is refused without a question when this version cannot use it, with the two versions as what may be the reason", async () => {
    const b = install(FILES_B);
    const file = await writtenBy(RELEASE, "GONE=1");
    const done = await run(b, ["import", file], { answer: "y" });
    assert.equal(done.code, 1);
    assert.deepEqual(done.asked, []);
    assert.match(done.text, /GONE is not a setting/);
    const reason = warning(IN_WORDS.release, IN_WORDS.commit);
    assert.ok(done.text.endsWith(`\n${reason}`), done.text);
    assert.deepEqual(snapshot(b), FILES_B);
  });
});
