"use strict";

/**
 * @file test/knip-project-files.test.js
 * @description The files knip's unused-files check counts as the
 *   project's (knip.json's `project` list): every `.js` file but those
 *   under `app-data/`. That folder holds an install's data, none of it the
 *   project's source, and a tool may keep a whole copy of LP Ranger there
 *   while it runs, as the gallery tool does. knip reads `.gitignore`'s
 *   `app-data/*` as naming the folder's own entries and nothing below
 *   them, so the list itself leaves the folder out; without that, knip
 *   calls every file of such a copy unused and `npm run lint` fails.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const KNIP_SETTINGS = path.join(__dirname, "..", "knip.json");

/**
 * Whether knip counts a file as the project's: it matches a pattern of
 * the `project` list, and none of the list's patterns that start with
 * "!", which take files out.
 * @param {string} file  The file's path from the project's root.
 * @returns {boolean}
 */
function isProjectFile(file) {
  const { project } = JSON.parse(fs.readFileSync(KNIP_SETTINGS, "utf8"));
  const taken = project.filter((pattern) => !pattern.startsWith("!"));
  const left = project
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => pattern.slice(1));
  return (
    taken.some((pattern) => path.matchesGlob(file, pattern)) &&
    !left.some((pattern) => path.matchesGlob(file, pattern))
  );
}

describe("the files knip counts as the project's", () => {
  it("leave out every file under app-data/, however deep", () => {
    for (const file of [
      "app-data/a-script.js",
      "app-data/util/a-tool/copy/src/server.js",
      "app-data/util/a-tool/browser-profile/Default/Extensions/a/b/worker.js",
    ])
      assert.equal(isProjectFile(file), false, file);
  });

  it("hold the app's, the tools' and the tests' own files", () => {
    for (const file of [
      "src/server.js",
      "src/client/web/js/dashboard-init.js",
      "scripts/check.js",
      "util/dev/gallery-screenshots/index.js",
      "test/knip-project-files.test.js",
    ])
      assert.equal(isProjectFile(file), true, file);
  });
});
