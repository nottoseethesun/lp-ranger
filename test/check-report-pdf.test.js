"use strict";

/**
 * @file test/check-report-pdf.test.js
 * @description The gate's pdf report is written.
 *
 *   `npm run check` ends by drawing its results as a pdf
 *   (scripts/check-report-pdf.js, `renderPdf`), with the pdfmake library
 *   and the Roboto fonts that library ships. The gate logs a failure of
 *   that step and still passes, so a pdf that stops being written goes
 *   unseen there. Here it is drawn for real, into a temp folder, from the
 *   results object the report script itself builds (`loadResults`,
 *   scripts/check-report.js), which stands with or without a gate's
 *   captured output to read.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pdfmake = require("pdfmake");
const Roboto = require("pdfmake/fonts/Roboto");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { loadResults } = require("../scripts/check-report");
const { renderPdf } = require("../scripts/check-report-pdf");

const _DIR = makeTestTempFolder("check-report-pdf");

/**
 * Draw the report into a file of the temp folder and read it back.
 * @param {string} name  The file's name.
 * @returns {Promise<string>}  The file's bytes, one character each.
 */
async function drawn(name) {
  const file = path.join(_DIR, name);
  await renderPdf(loadResults(), file);
  return fs.readFileSync(file, "latin1");
}

/**
 * Assert that a file is a whole pdf: it opens with the pdf signature and
 * closes with the end-of-file mark a finished pdf carries.
 * @param {string} bytes  The file's bytes, one character each.
 */
function assertWholePdf(bytes) {
  assert.ok(bytes.startsWith("%PDF-"), "the file opens as a pdf");
  assert.ok(
    bytes.trimEnd().endsWith("%%EOF"),
    "the file closes with a pdf's end-of-file mark",
  );
}

describe("the gate's pdf report", () => {
  it("is written as a whole pdf file", async () => {
    assertWholePdf(await drawn("report.pdf"));
  });

  it("is written again by a second run in the same process", async () => {
    assertWholePdf(await drawn("first.pdf"));
    assertWholePdf(await drawn("second.pdf"));
  });

  it("lets the library read its own fonts from this machine, and nothing else", async () => {
    await drawn("policy.pdf");
    for (const fontFile of Object.values(Roboto.Roboto))
      assert.strictEqual(pdfmake.localAccessPolicy(fontFile), true);
    assert.strictEqual(pdfmake.localAccessPolicy("/etc/hostname"), false);
    assert.strictEqual(
      pdfmake.localAccessPolicy(path.join(_DIR, "report.pdf")),
      false,
    );
    assert.strictEqual(
      pdfmake.urlAccessPolicy("https://example.com/logo.png"),
      false,
    );
  });
});
