"use strict";

/**
 * @file test/check-report-zizmor.test.js
 * @description The gate's two zizmor rows. zizmor checks the workflows
 *   for security problems, run by crypto-price-fetchers' `run-zizmor`:
 *   `npm run check` runs it on the workflows, failing on a finding of
 *   high severity, and runs `run-zizmor --check`, which checks every
 *   archive of the zizmor release it pins against the SHA-256 it pins
 *   (scripts/check.js). The report counts the findings from their header
 *   lines (`parseZizmorText`, scripts/check-report-parse.js), keeps the
 *   last line of a run that failed before reporting, and shows the one
 *   line `--check` prints (`parseZizmorCheckText`); the zizmor row's
 *   detail (`_zizmorDetail`, scripts/check-report.js) says which.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const P = require("../scripts/check-report-parse");
const { _zizmorDetail } = require("../scripts/check-report");

/*- What run-zizmor prints for two findings, as zizmor 1.33.1 prints them
 *  with its INFO lines, a finding's lines and its totals. */
const TWO_FINDINGS = [
  " INFO zizmor: 🌈 zizmor v1.33.1",
  " INFO audit: zizmor: 🌈 completed ./.github/workflows/ci.yml",
  "error[unpinned-uses]: unpinned action reference",
  "  --> ./.github/workflows/ci.yml:12:15",
  "   |",
  "12 |       - uses: actions/checkout@v4",
  "   |               ^^^^^^^^^^^^^^^^^^^ action is not pinned to a hash",
  "   |",
  "   = note: audit confidence → High",
  "",
  "error[cache-poisoning]: runtime artifacts potentially vulnerable to a cache poisoning attack",
  "  --> ./.github/workflows/release.yml:13:9",
  "",
  "9 findings (1 ignored, 5 suppressed): 0 informational, 0 low, 0 medium, 2 high",
].join("\n");

const CLEAN = [
  " INFO zizmor: 🌈 zizmor v1.33.1",
  " INFO audit: zizmor: 🌈 completed ./.github/workflows/ci.yml",
  "No findings to report. Good job! (19 ignored, 12 suppressed)",
].join("\n");

describe("zizmor's run on the workflows", () => {
  it("counts the findings by their header lines, not by the totals line", () => {
    const r = P.parseZizmorText(TWO_FINDINGS);
    assert.equal(r.findings, 2);
    assert.deepEqual(r.firstLines, [
      "error[unpinned-uses]: unpinned action reference",
      "error[cache-poisoning]: runtime artifacts potentially vulnerable to a cache poisoning attack",
    ]);
  });

  it("counts none for a clean run, and keeps its last line", () => {
    const r = P.parseZizmorText(CLEAN);
    assert.equal(r.findings, 0);
    assert.equal(
      r.lastLine,
      "No findings to report. Good job! (19 ignored, 12 suppressed)",
    );
  });

  it("counts none, with no last line, when nothing was captured", () => {
    assert.deepEqual(P.parseZizmorText(""), {
      findings: 0,
      firstLines: [],
      lastLine: "",
    });
  });

  it("names the first five findings alone", () => {
    const many = Array.from(
      { length: 8 },
      (_, i) => `error[unpinned-uses]: unpinned action reference ${i}`,
    ).join("\n");
    const r = P.parseZizmorText(many);
    assert.equal(r.findings, 8);
    assert.equal(r.firstLines.length, 5);
  });
});

describe("the zizmor row's detail", () => {
  it("counts the findings of high severity a run reported", () => {
    assert.equal(
      _zizmorDetail(P.parseZizmorText(TWO_FINDINGS), 14),
      "2 finding(s) of high severity",
    );
  });

  it("says the workflows are clean for a run that reported none and exited 0", () => {
    assert.equal(
      _zizmorDetail(P.parseZizmorText(CLEAN), 0),
      "0 findings of high severity, workflows clean",
    );
  });

  it("says why for a run that failed before reporting, never that the workflows are clean", () => {
    /*- The line run-zizmor prints when no try of a download succeeded
     *  (crypto-price-fetchers' lib/pinned-release.js). */
    const why =
      "Could not download https://github.com/zizmorcore/zizmor/releases/download/v1.33.1/zizmor-x86_64-unknown-linux-gnu.tar.gz, in 3 tries: fetch failed";
    assert.equal(
      _zizmorDetail(P.parseZizmorText(`${why}\n`), 1),
      `failed: ${why}`,
    );
    assert.equal(
      _zizmorDetail(P.parseZizmorText(""), undefined),
      "failed: no output",
    );
  });
});

describe("the zizmor --check row", () => {
  it("shows the one line run-zizmor --check prints", () => {
    const line =
      "zizmor 1.33.1's 4 archives, and the program in each, match the SHA-256 crypto-price-fetchers pins.";
    assert.deepEqual(P.parseZizmorCheckText(`${line}\n`), { line });
  });

  it('says "no output" when nothing was captured', () => {
    assert.deepEqual(P.parseZizmorCheckText(""), { line: "no output" });
  });
});
