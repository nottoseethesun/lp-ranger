"use strict";

/**
 * @file test/css-pnl-breakdown-table.test.js
 * @description A dollar figure in the table of a Net P&L Breakdown
 *   dialog, Current or Lifetime, stays on one line
 *   (src/client/web/css/9mm-pos-mgr.css, with the two tables' templates
 *   in src/client/web/index.html).
 *
 *   A row of the table is its name and, in its last cell, its figure. The
 *   name of the Fees Compounded row is too long for the table, so it
 *   takes all the width it can get, and the figures' column is left a
 *   little less than its longest figure needs. A figure that may wrap
 *   then goes to two lines, between its currency and its amount: the
 *   longest figure of the table, or every figure when all are of one
 *   length. So a figure's cell keeps its text on one line, its column is
 *   as wide as the longest figure, and a row's name has the rest of the
 *   width, on as many lines as it needs.
 *
 *   Read from the stylesheet and the page themselves
 *   (test/helpers/css-rules.js, test/helpers/index-html.js): a jsdom page
 *   lays nothing out. How the table looks was seen in a browser.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, valueOf } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const CSS = plainCss("9mm-pos-mgr.css");

/** A cell of the table, and the last cell of a row. */
const CELL = ".\\39 mm-pos-mgr-pnl-breakdown-table td";
const LAST_CELL = `${CELL}:last-child`;

/** The Current dialog's table and the Lifetime dialog's. */
const TABLES = ["tplPnlBreakdownTable", "tplPnlBreakdownTableLt"];

/**
 * The rows of one of the two tables, as the page has them.
 * @param {string} id  The table's template.
 * @returns {Element[]}
 */
function rowsOf(id) {
  const template = indexHtmlDocument().getElementById(id);
  const table = template.content.querySelector(
    '[class~="9mm-pos-mgr-pnl-breakdown-table"]',
  );
  return [...table.querySelectorAll("tr")];
}

describe("a dollar figure in a Net P&L Breakdown dialog's table", () => {
  it("stays on one line, in the last cell of its row, and the row's name goes on to a next line", () => {
    for (const id of TABLES) {
      const rows = rowsOf(id);
      assert.equal(rows.length, 6, `${id} has its six rows`);
      for (const row of rows) {
        const [name, figure] = [...row.children];
        assert.equal(row.children.length, 2);
        // The page marks a dollar figure for Privacy Mode's blur.
        assert.equal(figure.getAttribute("data-privacy"), "usd");
        assert.equal(name.getAttribute("data-privacy"), null);
      }
    }
    assert.equal(valueOf(CSS, LAST_CELL, "white-space"), "nowrap");
    assert.equal(valueOf(CSS, CELL, "white-space"), null);
  });
});
