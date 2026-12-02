"use strict";

/**
 * @file test/settings-check-not-valid-json-words.test.js
 * @description What an operator reads when a start is refused over a
 *   settings copy that is not valid JSON.
 *
 *   The server and the headless bot check every setting before they read
 *   any (`refuseToStartOnBadSettings`, src/lib/settings-check.js). An
 *   operator's copy of a settings file that is not valid JSON is one of
 *   the problems the check lists. The words are the operator's only
 *   guide to the fix: they name the file, by its path from the working
 *   folder, give what the parser met, say what to do, and the start is
 *   refused with exit status 1.
 *
 *   The install is one of its own, in a temp folder: the shipped files
 *   are the real ones, the copy is a fixture, and the process's own
 *   environment is replaced by an empty one. The other cases of the
 *   check are in test/settings-check.test.js, which is at the 500-line
 *   limit.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { refuseToStartOnBadSettings } = require("../src/lib/settings-check");

describe("a start refused over a settings copy that is not valid JSON", () => {
  it("names the file, gives what the parser met and what to do, and exits with status 1", () => {
    const text = "{ nope";
    const dir = makeTestTempFolder("settings-not-valid-json");
    const userDir = path.join(dir, "user-configurable");
    fs.mkdirSync(userDir);
    const copy = path.join(userDir, "chains.json");
    fs.writeFileSync(copy, text);

    const printed = [];
    const exits = [];
    refuseToStartOnBadSettings({
      print: (words) => printed.push(words),
      exit: (code) => exits.push(code),
      where: {
        userDir,
        envFile: path.join(dir, ".env"),
        botConfigFile: path.join(userDir, "bot-config.json"),
        recordsFile: path.join(dir, "position-records.json"),
        env: {},
      },
    });

    // The words Node's own parser gives for that text.
    let met;
    try {
      JSON.parse(text);
    } catch (err) {
      met = err.message;
    }
    // The file as the report names it: its path from the working folder.
    const named = path.relative(process.cwd(), copy);
    assert.deepEqual(printed, [
      "[config] LP Ranger cannot start. Found 1 problem in the settings:\n" +
        `  - ${named} is not valid JSON: ${met}\n` +
        "Correct each one, or remove the setting to use its default. " +
        "Then start it again.",
    ]);
    assert.deepEqual(exits, [1]);
  });
});
