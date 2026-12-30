"use strict";

/**
 * @file test/css-header-row.test.js
 * @description The header's row of the position's buttons, the swap
 *   route, the sync badge and the bot's status, in a window too narrow to
 *   hold them on one line (src/client/web/css/style.css, with its markup
 *   in src/client/web/index.html).
 *
 *   Side by side the row's items are wider than a window of the
 *   dashboard's least width, 750 pixels. A row that cannot wrap runs past
 *   the window's edge there and takes the bot's status out of sight. So
 *   the row wraps: the items that do not fit go to a line under the
 *   first, each at its full width, in every layout of the page.
 *
 *   The swap route and its circle-i are one item of the row, so no line
 *   breaks between a route and the circle-i that explains it. Inside that
 *   item the two are as far apart as the row's own items are, by taking
 *   the row's gap and writing no length of their own.
 *
 *   Read from the stylesheet and the page themselves
 *   (test/helpers/css-rules.js, test/helpers/index-html.js): a jsdom page
 *   lays nothing out.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, inside, valueOf, px } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const CSS = plainCss("style.css");

/** The row, and the item in it that holds the route with its circle-i. */
const ROW = ".header-middle";
const ROUTE = ".header-route";

/**
 * Every rule a stylesheet has for a selector, the ones inside a block of
 * a width included.
 * @param {string} css       A stylesheet made plain.
 * @param {string} selector  The rule's whole selector.
 * @returns {string[]}  Each rule's declarations.
 */
function everyRuleOf(css, selector) {
  const head = `${selector} {`;
  const rules = [];
  for (let at = css.indexOf(head); at !== -1; at = css.indexOf(head, at + 1))
    if (/(^|[{}])\s*$/.test(css.slice(0, at)))
      rules.push(inside(css, at + head.length));
  return rules;
}

/**
 * The row in the page.
 * @returns {Element}
 */
function row() {
  const rows = indexHtmlDocument().querySelectorAll(`header ${ROW}`);
  assert.equal(rows.length, 1, "the header has one such row");
  return rows[0];
}

describe("the header's row of buttons and badges", () => {
  it("wraps, so what does not fit a narrow window goes to a line under the first", () => {
    assert.equal(valueOf(CSS, ROW, "display"), "flex");
    assert.equal(valueOf(CSS, ROW, "flex-wrap"), "wrap");
  });

  it("wraps in every layout: no rule for a width takes the wrap back", () => {
    const rules = everyRuleOf(CSS, ROW);
    assert.ok(rules.length > 1, "a narrower layout has its own rule for it");
    for (const rule of rules) {
      assert.doesNotMatch(rule, /flex-wrap\s*:\s*nowrap/);
      assert.doesNotMatch(rule, /flex-flow\s*:/);
      assert.doesNotMatch(rule, /overflow(-x)?\s*:/);
    }
  });

  it("keeps a gap between its items, and between its lines, of one length", () => {
    assert.notEqual(px(CSS, ROW, "gap"), null, "one length, in pixels");
  });

  it("holds its items in the order they are read in", () => {
    const names = [...row().children].map(
      (item) => item.id || item.className.split(" ")[0],
    );
    assert.deepEqual(names, [
      "posBrowserBtn",
      "allPositionsStatsBtn",
      "header-route",
      "syncBadge",
      "botStatusPill",
    ]);
  });
});

describe("the swap route and its circle-i in the header's row", () => {
  it("are one item of the row, so no line breaks between the two", () => {
    const page = indexHtmlDocument();
    const badge = page.getElementById("swapSourcesBadge");
    const item = badge.parentElement;
    assert.ok(item.matches(ROUTE), "the route is inside the item");
    assert.ok(item.parentElement.matches(ROW), "the item is the row's own");
    assert.equal(item.children.length, 2, "the item holds the two alone");
    assert.equal(item.children[0], badge);
    assert.equal(item.children[1].dataset.paramHelp, "swapRouting");
  });

  it("sit side by side, as far apart as the row's own items", () => {
    assert.equal(valueOf(CSS, ROUTE, "display"), "flex");
    assert.equal(valueOf(CSS, ROUTE, "gap"), "inherit");
    assert.equal(valueOf(CSS, ROUTE, "flex-wrap"), null, "the two never part");
  });
});
