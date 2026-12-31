"use strict";

/**
 * @file test/token-list-setting.test.js
 * @description A chain's token lists as a setting: `tokenList.urls` in
 *   chains.json, where the dashboard reads token logos and symbols, the
 *   list to prefer first. The settings rules
 *   (src/lib/settings-file-rules.js) hold it to a list of http or https
 *   addresses, none for a chain with no list and no more than
 *   setting-bounds.json allows (`tokenListUrlCount`). A bad entry is
 *   named on its own, and one address written outside a list, or under a
 *   key the app does not read, is refused.
 *
 *   Each case is the chains.json that ships with PulseChain's token
 *   lists replaced, held to the rules by `settingsFileProblems`, the
 *   function the settings check calls for every settings file before the
 *   app starts.
 */

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

// Set before src/lib/ loads, so the machine's own settings change nothing.
const _USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "token-list-"));
process.env.LP_RANGER_USER_CONFIG_DIR = _USER_DIR;
after(() => fs.rmSync(_USER_DIR, { recursive: true, force: true }));

const { loadShippedDefaults } = require("../src/lib/load-merged-defaults");
const { settingsFileProblems } = require("../src/lib/settings-file-rules");
const { SETTING_BOUNDS } = require("../src/lib/setting-bounds");

const LIST = "https://list.example/tokens.json";
const COUNT = SETTING_BOUNDS.tokenListUrlCount;

/** The problems of chains.json as shipped, with PulseChain's `tokenList` replaced. */
function problemsWith(tokenList) {
  const shipped = loadShippedDefaults("chains.json");
  return settingsFileProblems("chains.json", {
    ...shipped,
    pulsechain: { ...shipped.pulsechain, tokenList },
  });
}

/** Assert there is one problem, which mentions every part in `parts`. */
function oneProblem(problems, ...parts) {
  assert.equal(problems.length, 1, problems.join("\n"));
  for (const part of parts)
    assert.ok(problems[0].includes(part), `${part} in: ${problems[0]}`);
}

describe("a chain's token lists, tokenList.urls in chains.json", () => {
  it("may be none, for a chain with no list, and as many as the count allows", () => {
    assert.deepEqual(problemsWith({ urls: [] }), []);
    assert.deepEqual(problemsWith({ urls: [LIST] }), []);
    assert.deepEqual(problemsWith({ urls: Array(COUNT.max).fill(LIST) }), []);
    assert.equal(COUNT.min, 0);
  });

  it("are refused past that count, in the words the count gives", () => {
    oneProblem(
      problemsWith({ urls: Array(COUNT.max + 1).fill(LIST) }),
      "chains.json → pulsechain.tokenList.urls",
      `a list of ${COUNT.min} to ${COUNT.max} http or https addresses`,
    );
  });

  it("are each an http or https address, a bad one named on its own", () => {
    for (const bad of ["list.example/tokens.json", "ftp://list.example", ""])
      oneProblem(
        problemsWith({ urls: [LIST, bad] }),
        "chains.json → pulsechain.tokenList.urls[1]",
        "an http or https address",
      );
  });

  it("are refused as one address outside a list", () => {
    oneProblem(
      problemsWith({ urls: LIST }),
      "chains.json → pulsechain.tokenList.urls",
    );
  });

  it("are refused when left out, and under a key the app does not read", () => {
    oneProblem(problemsWith({}), "chains.json → pulsechain.tokenList", "urls");
    const problems = problemsWith({ urls: [LIST], url: LIST });
    oneProblem(
      problems,
      "chains.json → pulsechain.tokenList.url",
      "not a setting LP Ranger reads",
    );
  });
});
