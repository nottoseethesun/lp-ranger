"use strict";

/**
 * @file test/css-position-stats-layout.test.js
 * @description Where a coin's name goes in the Price Range Monitor when
 *   it is too long for its place (src/client/web/css/style.css and
 *   9mm-pos-mgr.css, with the markup in src/client/web/index.html): under
 *   the Token Composition bar, and in the Position Stats items that name
 *   a coin.
 *
 *   The dashboard's name for a coin is its name on the chain, which may
 *   be some 30 characters with no space in it. The dashboard must work in
 *   a window 750 pixels wide, where the panel has about 600 pixels and
 *   each of Position Stats' two columns under 300. A column that could
 *   not go under its widest item would take such a name's width, and the
 *   grid, with the chart that spans it, would leave the panel.
 *
 *   So the two columns are each half of the panel whatever they hold. A
 *   coin's name in its item is one line, cut with an ellipsis, and the
 *   copy icon keeps its place after it. A Pool Share label goes on to a
 *   next line between words, and a name too long for a line is cut there.
 *   A coin's residual goes under its amount where the two do not fit side
 *   by side. Under the Token Composition bar, the second coin's share
 *   goes to a row of its own where the two do not fit side by side, and
 *   stays at the right, under its end of the bar.
 *
 *   Read from the stylesheets and the page themselves
 *   (test/helpers/css-rules.js): a jsdom page lays nothing out. How each
 *   looks at each width was seen in a browser.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, valueOf } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const STYLE = plainCss("style.css");
const CSS = plainCss("9mm-pos-mgr.css");
const page = indexHtmlDocument();

const GRID = ".stat-grid";
const COIN_LABEL = ".stat-label:has(.\\39 mm-pos-mgr-token-copy-btn)";
const COIN_NAME = ".\\39 mm-pos-mgr-stat-coin-name";
const SHARE_LABEL = ".\\39 mm-pos-mgr-stat-share-label";
const AMOUNT_ROW = ".\\39 mm-pos-mgr-stat-val-row";
const SHARES = ".comp-labels";

const el = (id) => page.getElementById(id);
const classes = (node) => [...node.classList];

describe("Position Stats' two columns", () => {
  it("are each half of the panel, whatever their items hold", () => {
    assert.equal(valueOf(STYLE, GRID, "display"), "grid");
    assert.equal(
      valueOf(STYLE, GRID, "grid-template-columns"),
      "repeat(2, minmax(0, 1fr))",
    );
  });
});

describe("a coin's name in its Position Stats item", () => {
  it("is one line, cut with an ellipsis where the item has no room for it", () => {
    for (const id of ["statT0Name", "statT1Name"])
      assert.deepEqual(classes(el(id)), ["9mm-pos-mgr-stat-coin-name"], id);
    assert.equal(valueOf(CSS, COIN_NAME, "white-space"), "nowrap");
    assert.equal(valueOf(CSS, COIN_NAME, "overflow"), "hidden");
    assert.equal(valueOf(CSS, COIN_NAME, "text-overflow"), "ellipsis");
  });

  it("gives way in its label's row, so the copy icon keeps its place after it", () => {
    assert.equal(valueOf(CSS, COIN_LABEL, "display"), "flex");
    assert.equal(valueOf(CSS, COIN_NAME, "min-width"), "0");
    for (const [name, copy] of [
      ["statT0Name", "copyT0"],
      ["statT1Name", "copyT1"],
    ]) {
      assert.equal(el(name).nextElementSibling, el(copy), name);
      assert.equal(el(name).parentElement, el(copy).parentElement, name);
    }
  });
});

describe("a Pool Share label", () => {
  it("goes on to a next line between words, and cuts a name too long for a line with an ellipsis", () => {
    for (const id of ["statShare0Label", "statShare1Label"])
      assert.ok(el(id).classList.contains("9mm-pos-mgr-stat-share-label"), id);
    assert.equal(valueOf(CSS, SHARE_LABEL, "overflow"), "hidden");
    assert.equal(valueOf(CSS, SHARE_LABEL, "text-overflow"), "ellipsis");
    assert.equal(valueOf(CSS, SHARE_LABEL, "white-space"), null);
  });
});

describe("a coin's amount and its residual", () => {
  it("are side by side where they fit, the residual under the amount where they do not", () => {
    assert.equal(valueOf(CSS, AMOUNT_ROW, "display"), "flex");
    assert.equal(valueOf(CSS, AMOUNT_ROW, "flex-wrap"), "wrap");
    for (const id of ["sWpls", "sUsdc"])
      assert.ok(
        el(id).parentElement.classList.contains("9mm-pos-mgr-stat-val-row"),
        id,
      );
  });
});

describe("the two coins' shares under the Token Composition bar", () => {
  it("are each under its own end of the bar", () => {
    const row = page.querySelector(SHARES);
    assert.deepEqual(
      [...row.children].map((label) => label.id),
      ["cl0", "cl1"],
    );
    assert.equal(valueOf(STYLE, SHARES, "display"), "flex");
    assert.equal(valueOf(STYLE, SHARES, "justify-content"), "space-between");
  });

  it("go on two rows where they do not fit side by side, the second still at the right", () => {
    assert.equal(valueOf(STYLE, SHARES, "flex-wrap"), "wrap");
    assert.equal(
      valueOf(STYLE, `${SHARES} > span:last-child`, "margin-left"),
      "auto",
    );
  });

  it("each go on to a next line rather than leave the panel, for one wider than the panel by itself", () => {
    assert.equal(valueOf(STYLE, `${SHARES} > span`, "min-width"), "0");
    assert.equal(
      valueOf(STYLE, `${SHARES} > span`, "overflow-wrap"),
      "anywhere",
    );
  });
});
