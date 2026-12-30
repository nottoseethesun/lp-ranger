"use strict";

/**
 * @file test/css-disclosure-headings.test.js
 * @description The level of the Disclosure's section headings and of the
 *   About dialog's title, and the look each keeps at that level
 *   (src/client/web/disclosure.html and src/client/web/index.html, with
 *   src/client/web/css/help.css and src/client/web/css/style.css).
 *
 *   The Disclosure's sections are level 2 headings, right under the level
 *   1 title of the Disclosure's own page, so that page skips no level
 *   (test/html-lint-accessibility-checks.test.js). The build puts the
 *   same text into the dashboard's dialog, under the dialog's own title.
 *   A browser draws a level 2 heading larger than the text wants, so each
 *   place has a rule for them. On the Disclosure's page they share the
 *   rule of a level 3 heading, which is how the User Manual's sections of
 *   that weight look. In the dialog they are the accent color at a size
 *   the rule gives, a set space under what is before them.
 *
 *   The About dialog's title is a level 2 heading, the dashboard's one
 *   level 1 heading being the title in its header. Its look is its
 *   class's, which sets its font and its size, so the level changes
 *   nothing a reader sees.
 *
 *   Read from the pages and the stylesheets themselves
 *   (test/helpers/css-rules.js, test/helpers/index-html.js): a jsdom page
 *   does not compute the cascade.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { plainCss, ruleOf, valueOf, px } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const WEB = path.resolve(__dirname, "..", "src", "client", "web");
const DISCLOSURE = fs.readFileSync(path.join(WEB, "disclosure.html"), "utf8");
const START = "<!-- DISCLOSURE:CONTENT:START -->";
const END = "<!-- DISCLOSURE:CONTENT:END -->";

const HELP = plainCss("help.css");
const STYLE = plainCss("style.css");
const MGR = plainCss("9mm-pos-mgr.css");

/** The class that marks the Disclosure's own page. */
const PAGE_CLASS = "9mm-pos-mgr-disclosure-page";

/** A section heading of the Disclosure, on its page and in the dialog. */
const ON_PAGE = `h3, .\\39 mm-pos-mgr-disclosure-page h2`;
const IN_DIALOG = ".disclaimer-body h2";

/**
 * The Disclosure's text: what the build takes into the dialog.
 * @returns {string}
 */
function disclosureText() {
  const from = DISCLOSURE.indexOf(START);
  const to = DISCLOSURE.indexOf(END);
  assert.ok(from !== -1 && to > from, "the page marks the text's two ends");
  return DISCLOSURE.slice(from + START.length, to);
}

/**
 * The level of each heading in a piece of markup, in order.
 * @param {string} markup
 * @returns {number[]}
 */
function levelsIn(markup) {
  return [...markup.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
}

describe("the Disclosure's section headings", () => {
  it("are level 2, every one, right under the level 1 title of their page", () => {
    const sections = levelsIn(disclosureText());
    assert.ok(sections.length > 0, "the text has section headings");
    assert.deepEqual([...new Set(sections)], [2]);
    assert.deepEqual(
      levelsIn(DISCLOSURE.slice(0, DISCLOSURE.indexOf(START))),
      [1],
    );
  });

  it("close as they open", () => {
    const text = disclosureText();
    assert.equal(
      [...text.matchAll(/<\/h2>/g)].length,
      levelsIn(text).length,
      "each level 2 heading has its end",
    );
    assert.doesNotMatch(text, /<\/h[13-6]>/);
  });

  it("look, on their own page, as a level 3 heading of the manual does", () => {
    const body = /<body\b[^>]*>/.exec(DISCLOSURE);
    assert.ok(body !== null && body[0].includes(`class="${PAGE_CLASS}"`));
    const shared = ruleOf(HELP, ON_PAGE);
    assert.notEqual(shared, null, "one rule for the two");
    for (const property of [
      "font-family",
      "font-size",
      "color",
      "margin-top",
      "margin-bottom",
    ]) {
      assert.notEqual(valueOf(HELP, ON_PAGE, property), null, property);
      assert.notEqual(
        valueOf(HELP, "h2", property),
        null,
        `a level 2 heading's own ${property}, which the shared rule replaces`,
      );
    }
    assert.equal(ruleOf(HELP, "h3"), null, "no second rule to drift from it");
  });

  it("are, in the dashboard's dialog, the accent color at a size of their own", () => {
    assert.equal(valueOf(STYLE, IN_DIALOG, "color"), "var(--accent)");
    assert.notEqual(
      px(STYLE, IN_DIALOG, "font-size"),
      null,
      "a size in pixels, not the size a browser gives a level 2 heading",
    );
    assert.notEqual(px(STYLE, IN_DIALOG, "margin-top"), null);
    assert.equal(
      ruleOf(STYLE, ".disclaimer-body h3"),
      null,
      "no rule left for a level the text does not use",
    );
  });
});

describe("the About dialog's title", () => {
  it("is a level 2 heading: the dashboard's one level 1 heading is its header's", () => {
    const page = indexHtmlDocument();
    const titles = page.getElementsByClassName("9mm-pos-mgr-about-title");
    assert.equal(titles.length, 1);
    assert.equal(titles[0].tagName, "H2");
    const firsts = page.getElementsByTagName("h1");
    assert.equal(firsts.length, 1);
    assert.notEqual(firsts[0].closest("header"), null);
  });

  it("takes its look from its class, whatever its level", () => {
    const title = ".\\39 mm-pos-mgr-about-title";
    for (const property of ["font-family", "font-size", "font-weight"])
      assert.notEqual(valueOf(MGR, title, property), null, property);
  });
});
