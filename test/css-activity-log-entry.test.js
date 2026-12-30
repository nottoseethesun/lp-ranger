"use strict";

/**
 * @file test/css-activity-log-entry.test.js
 * @description How an entry of the Activity Log is laid out
 *   (src/client/web/css/style.css and 9mm-pos-mgr.css, with the entry's
 *   template in src/client/web/index.html): its icon, its title and
 *   detail, and at the right a column with its date and, for a Rebalance
 *   or a Compound, its figures.
 *
 *   The date is one line some 470 pixels wide, and the dashboard must
 *   work in a window 750 pixels wide, where an entry has about 580. A
 *   title and detail that took only what the column left would have
 *   under 30 there, and go down the entry a letter to a line. So they
 *   keep a least width, and where the entry has no room for both, the
 *   column goes to a row of its own under them, still at the entry's
 *   right edge. There it is no wider than the entry, and a line of
 *   figures too long for the row goes on to a next line between its two
 *   figures, never between a figure and its name.
 *
 *   Read from the stylesheets and the page themselves
 *   (test/helpers/css-rules.js): a jsdom page lays nothing out. How an
 *   entry looks at each width was seen in a browser.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, valueOf } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const STYLE = plainCss("style.css");
const CSS = plainCss("9mm-pos-mgr.css");
const page = indexHtmlDocument();

const ENTRY = ".ai";
const WORDS = ".ab";
const DATE = ".atm";
const COLUMN = ".\\39 mm-pos-mgr-act-side";
const FIGURE = ".\\39 mm-pos-mgr-act-fig";

/** The least width the title and detail keep, in pixels. */
const LEAST_FOR_WORDS = 200;

/** An entry as the template makes it. */
const entry = () =>
  page.getElementById("tplActItem").content.querySelector(ENTRY);

describe("an entry of the Activity Log", () => {
  it("holds its icon, its title and detail, the date's column and its position's line, in a row that goes on to a next", () => {
    assert.equal(valueOf(STYLE, ENTRY, "display"), "flex");
    assert.equal(valueOf(STYLE, ENTRY, "flex-wrap"), "wrap");
    assert.deepEqual(
      [...entry().children].map((part) => [...part.classList]),
      [["aico"], ["ab"], ["9mm-pos-mgr-act-side"], ["ai-ctx"]],
    );
  });

  it("gives its title and detail the room the date's column leaves, and never under some 20 characters of it", () => {
    const flex = /^1 1 (\d+)px$/.exec(valueOf(STYLE, WORDS, "flex"));
    assert.notEqual(flex, null, "they grow, give way, and start from a width");
    assert.ok(Number(flex[1]) >= LEAST_FOR_WORDS);
  });

  it("puts the date's column on a row of its own under them where it has no room beside them, still at the entry's right edge", () => {
    assert.equal(valueOf(CSS, COLUMN, "margin-left"), "auto");
    assert.equal(valueOf(CSS, COLUMN, "text-align"), "right");
    assert.equal(valueOf(CSS, COLUMN, "align-items"), "flex-end");
  });

  it("keeps that column no wider than the entry, by letting it give way", () => {
    assert.equal(valueOf(CSS, COLUMN, "flex-shrink"), null);
    assert.equal(valueOf(CSS, COLUMN, "flex"), null);
    assert.equal(valueOf(CSS, COLUMN, "width"), null);
    assert.equal(valueOf(CSS, COLUMN, "min-width"), null);
  });

  it("keeps the date on one line", () => {
    assert.equal(valueOf(STYLE, DATE, "white-space"), "nowrap");
    assert.ok(entry().querySelector(`${COLUMN} > ${DATE}`) !== null);
  });
});

describe("the line of figures in an entry of the Activity Log", () => {
  it("holds each figure with its name in a box of its own, the two a dot apart", () => {
    const line = entry().querySelector('[data-tpl="finFigures"]');
    assert.equal(line.textContent, "Current:  \u00b7 Historical: ");
    const boxes = [...line.children];
    assert.deepEqual(
      boxes.map((box) => [...box.classList]),
      [["9mm-pos-mgr-act-fig"], ["9mm-pos-mgr-act-fig"]],
    );
    assert.deepEqual(
      boxes.map((box) => box.firstElementChild.getAttribute("data-tpl")),
      ["finCurrent", "finHistorical"],
    );
  });

  it("goes on to a next line between the two figures, never between a figure and its name", () => {
    assert.equal(valueOf(CSS, FIGURE, "white-space"), "nowrap");
  });
});
