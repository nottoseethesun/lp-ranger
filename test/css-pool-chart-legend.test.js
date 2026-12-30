"use strict";

/**
 * @file test/css-pool-chart-legend.test.js
 * @description The legend of the chart under Position Stats, Your
 *   Position in the Entire Pool (src/client/web/css/9mm-pos-mgr.css, with
 *   its markup in src/client/web/index.html): the border around each
 *   color's key, and what the legend calls its keys.
 *
 *   A key is a small square of its color on the dark page, and the
 *   entire pool's indigo, faded as its bars are, is close to the page's
 *   own color. So each color's key has a border one pixel wide in the gray
 *   of the legend's text, which shows where the key is whatever its
 *   color. The border goes around the color, which stays as large as it
 *   was. The entire pool's two colors are faded in a layer of their own
 *   inside the key, so the fade leaves the border at its full strength.
 *   The current price's key is a dashed line, as its mark in the chart
 *   is, and has no border around it.
 *
 *   The legend names a key as a label, each word with a capital. The two
 *   coins' names are written by the script
 *   (test/dashboard-pool-chart-names.test.js), and which color each key
 *   has is test/css-coin-colors.test.js's.
 *
 *   Read from the stylesheet and the page themselves
 *   (test/helpers/css-rules.js): a jsdom page does not compute the
 *   cascade.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, valueOf, px } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const CSS = plainCss("9mm-pos-mgr.css");
const page = indexHtmlDocument();

const PREFIX = "9mm-pos-mgr-pool-chart-";
const LEGEND = ".\\39 mm-pos-mgr-pool-chart-legend";
const KEY = ".\\39 mm-pos-mgr-pool-chart-key";
const PRICE_KEY = `${KEY}-price`;
const POOL_KEY = `${KEY}-pool`;
/** Every key of the legend that is a color, which is all but the price's. */
const COLOR_KEY = `${LEGEND} ${KEY}:not(${PRICE_KEY})`;

/** The legend's items, in the page's order. */
function items() {
  const legends = page.getElementsByClassName(`${PREFIX}legend`);
  assert.equal(legends.length, 1, "the chart has one legend");
  return [...legends[0].children];
}

describe("a color's key in the chart's legend", () => {
  it("has a border one pixel wide in the gray of the legend's own text", () => {
    const gray = valueOf(CSS, LEGEND, "color");
    assert.match(gray, /^var\(--[\w-]+\)$/);
    assert.equal(valueOf(CSS, COLOR_KEY, "border"), `1px solid ${gray}`);
  });

  it("keeps its color as large as it was, the border going around it", () => {
    assert.equal(valueOf(CSS, COLOR_KEY, "box-sizing"), "content-box");
    assert.ok(px(CSS, KEY, "width") > 0);
    assert.ok(px(CSS, KEY, "height") > 0);
  });

  it("is every key of the legend but the current price's, which is a line", () => {
    const keys = items().map((item) => item.firstElementChild);
    const lines = keys.filter((key) =>
      key.classList.contains(`${PREFIX}key-price`),
    );
    assert.equal(keys.length, 5);
    assert.equal(lines.length, 1);
    for (const key of keys)
      assert.ok(key.classList.contains(`${PREFIX}key`), key.className);
    assert.match(valueOf(CSS, PRICE_KEY, "border-left"), /^\d+px dashed /);
    assert.equal(valueOf(CSS, PRICE_KEY, "border"), null);
  });

  it("keeps its border at full strength for the entire pool, whose two colors alone are faded", () => {
    const fill = `${POOL_KEY}::before`;
    assert.equal(valueOf(CSS, POOL_KEY, "opacity"), null);
    assert.equal(valueOf(CSS, POOL_KEY, "background"), null);
    assert.equal(
      valueOf(CSS, fill, "opacity"),
      "var(--pool-chart-pool-opacity)",
    );
    // The layer covers the key's color and nothing of its border.
    assert.equal(valueOf(CSS, POOL_KEY, "position"), "relative");
    assert.equal(valueOf(CSS, fill, "position"), "absolute");
    assert.equal(valueOf(CSS, fill, "inset"), "0");
    assert.equal(valueOf(CSS, fill, "content"), '""');
  });
});

describe("what the chart's legend calls its keys", () => {
  it("is a label for each, every word with a capital", () => {
    const words = items().map((item) => item.textContent);
    // The first two are the pool's coins, which the script names.
    assert.deepEqual(words.slice(2), [
      "Entire Pool",
      "Your Position",
      "Current Price",
    ]);
  });
});
