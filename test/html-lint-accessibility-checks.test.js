"use strict";

/**
 * @file test/html-lint-accessibility-checks.test.js
 * @description The html lint's two accessibility checks are on, and the
 *   web client's pages pass them (`.htmlvalidate.json`, which
 *   html-validate reads as `npm run lint` runs it on
 *   `src/client/web/*.html`).
 *
 *   `text-content` reports a button with no words: a screen reader has
 *   nothing to say for it. A button that shows only a drawing, or whose
 *   words a script writes once the page has loaded, says what it is with
 *   `aria-label` or `aria-labelledby`. `heading-level` reports a heading
 *   that skips a level, a second level 1 heading, and a page whose first
 *   heading is below level 2: a reader who moves from heading to heading
 *   takes the levels for the page's outline. A page may start at level 2,
 *   since the dashboard's first heading is the title of the Disclosure
 *   dialog, which is first in the page.
 *
 *   Each check is tried on a sample through the project's own settings,
 *   so a settings edit that turns one off fails here. Each page is then
 *   read as the lint reads it, which holds the pages' own answers to the
 *   two checks: the names of the dashboard's two buttons without words,
 *   its one level 1 heading, and the Disclosure's sections right under
 *   their page's title.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { HtmlValidate, FileSystemConfigLoader } = require("html-validate");

/** The web client's folder, whose pages the lint reads. */
const WEB = path.resolve(__dirname, "..", "src", "client", "web");

/** The two checks. */
const NO_WORDS = "text-content";
const LEVELS = "heading-level";

/** Every page of the web client. */
const PAGES = fs.readdirSync(WEB).filter((name) => name.endsWith(".html"));

/**
 * A linter with the project's settings, found from a page's folder as
 * `npm run lint` finds them.
 * @returns {HtmlValidate}
 */
function linter() {
  return new HtmlValidate(new FileSystemConfigLoader());
}

/**
 * What one check says of a piece of markup, read as a page of the web
 * client would be.
 * @param {string} check   The check's name.
 * @param {string} markup
 * @returns {Promise<string[]>}  Its messages, none when it passes.
 */
async function saysOf(check, markup) {
  const report = await linter().validateString(
    markup,
    path.join(WEB, "sample.html"),
  );
  return report.results
    .flatMap((result) => result.messages)
    .filter((message) => message.ruleId === check)
    .map((message) => message.message);
}

describe("the html lint's check for a button with no words", () => {
  it("reports a button that holds no words and is named no other way", async () => {
    const said = await saysOf(NO_WORDS, '<button type="button"></button>');
    assert.equal(said.length, 1, "the check is on");
  });

  it("passes a button named with aria-label, as the Settings button is", async () => {
    const said = await saysOf(
      NO_WORDS,
      '<button type="button" aria-label="Settings"></button>',
    );
    assert.deepEqual(said, []);
  });

  it("passes a button named by words a script writes, with aria-labelledby", async () => {
    const said = await saysOf(
      NO_WORDS,
      '<button type="button" aria-labelledby="count"><span id="count"></span></button>',
    );
    assert.deepEqual(said, []);
  });
});

describe("the html lint's check of heading levels", () => {
  it("reports a heading that skips a level", async () => {
    const said = await saysOf(LEVELS, "<h1>Title</h1><h3>Section</h3>");
    assert.equal(said.length, 1, "the check is on");
  });

  it("passes headings that go down one level at a time", async () => {
    const said = await saysOf(
      LEVELS,
      "<h1>Title</h1><h2>Section</h2><h3>Part</h3><h2>Section</h2>",
    );
    assert.deepEqual(said, []);
  });

  it("reports a second level 1 heading", async () => {
    const said = await saysOf(LEVELS, "<h1>Title</h1><h1>Another</h1>");
    assert.equal(said.length, 1);
  });

  it("lets a page start at a level 2 heading, and no lower", async () => {
    assert.deepEqual(
      await saysOf(LEVELS, "<h2>A dialog's title</h2><h1>Title</h1>"),
      [],
    );
    const lower = await saysOf(LEVELS, "<h3>A dialog's title</h3>");
    assert.equal(lower.length, 1);
  });
});

describe("the web client's pages, read as the html lint reads them", () => {
  it("are the dashboard, the Disclosure, the User Manual and the gallery at least", () => {
    for (const page of [
      "index.html",
      "disclosure.html",
      "help-and-user-manual.html",
      "screenshot-gallery.html",
    ])
      assert.ok(PAGES.includes(page), `${page} is one of the pages`);
  });

  for (const page of PAGES) {
    it(`${page} passes both checks`, async () => {
      const report = await linter().validateFile(path.join(WEB, page));
      const said = report.results
        .flatMap((result) => result.messages)
        .filter(
          (message) => message.ruleId === NO_WORDS || message.ruleId === LEVELS,
        )
        .map(
          (message) => `${message.line}:${message.column} ${message.message}`,
        );
      assert.deepEqual(said, []);
    });
  }
});
