"use strict";

/**
 * @file test/css-coin-colors.test.js
 * @description The colors of the two coins in the Price Range Monitor, a
 *   position's own and the entire pool's, and the color of the current
 *   price. All are from the PulseChain logo but the price's.
 *
 *   A position's own coins are red (#fb0009) and cyan (#00daf1). They
 *   color the Token Composition bar and the position's own bars in the
 *   chart under Position Stats, Your Position in the Entire Pool. The bar
 *   of the position's price range is in one of them from end to end, its
 *   handles too: the second coin's, the coin its prices are in. The
 *   entire pool's coins in the chart are magenta (#e311e8) and indigo
 *   (#4618bb); indigo is too dark against the panel for the two thin bars
 *   above the chart. In each pair the first color is the second coin's,
 *   which a pool holds below its price and so is left of the current
 *   price, and the second is the first coin's, right of it. The current
 *   price is the green of the banner that says the price is in range, on
 *   the range bar and in the chart, where its dashes lie over a dark
 *   stripe that keeps them clear of the bars' colors.
 *
 *   A color is given once, as an identifier in style.css, and used by
 *   that identifier. The tests follow each from there: the identifier's
 *   value, the rules that use it, and the elements of the page that carry
 *   those rules' classes. That the shape named for the second coin is the
 *   one left of the current price is
 *   test/dashboard-pool-chart-draw.test.js's.
 *
 *   Read from the stylesheets, the page and the scripts themselves
 *   (test/helpers/css-rules.js): a jsdom page does not compute the
 *   cascade.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { plainCss, ruleOf, valueOf } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const WEB_DIR = path.join(__dirname, "..", "src", "client", "web");

const STYLE = plainCss("style.css");
const CSS = plainCss("9mm-pos-mgr.css");
const page = indexHtmlDocument();

/*-
 *  Each pair's two identifiers and the color each holds: `left` for the
 *  second coin, left of the current price, and `right` for the first.
 */
const OWN = {
  left: { name: "--position-token1", color: "#fb0009" },
  right: { name: "--position-token0", color: "#00daf1" },
};
const POOL = {
  left: { name: "--pool-token1", color: "#e311e8" },
  right: { name: "--pool-token0", color: "#4618bb" },
};

/** The identifier of the green of the banner that says the price is in range. */
const IN_RANGE = valueOf(STYLE, ".range-status-banner.in", "color");

const PREFIX = "9mm-pos-mgr-pool-chart-";

/** A color taken by its identifier. */
const of = (identifier) => `var(${identifier.name})`;

/** A class of the chart's in a stylesheet, its first character escaped. */
const rule = (name) => `.\\39 mm-pos-mgr-pool-chart-${name}`;

/** A value with no spaces, however its stylesheet wraps it. */
const packed = (value) => (value === null ? null : value.replace(/\s+/g, ""));

/** An element's classes of the chart's, without what they all start with. */
const classesOf = (element) =>
  [...element.classList].map((name) => name.replace(PREFIX, ""));

/** The color key beside one of the amounts in a bar's details. */
const keyBeside = (id) => page.getElementById(id).previousElementSibling;

/**
 * The files of one kind in one folder of the web client.
 * @param {string} dir  The folder, within src/client/web/.
 * @param {string} ext  The extension, with its dot.
 * @returns {string[]}  Their paths within src/client/web/.
 */
function filesOf(dir, ext) {
  const names = fs.readdirSync(path.join(WEB_DIR, dir));
  return names.filter((n) => n.endsWith(ext)).map((n) => path.join(dir, n));
}

/**
 * Every place the web client writes a color's code, comments left out.
 * @param {string} color  The code, as `#rrggbb`.
 * @returns {string[]}  The file of each.
 */
function whereWritten(color) {
  const found = [];
  for (const file of [
    ...filesOf("css", ".css"),
    ...filesOf("", ".html"),
    ...filesOf("js", ".js"),
  ]) {
    const text = fs
      .readFileSync(path.join(WEB_DIR, file), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .toLowerCase();
    let at = text.indexOf(color);
    while (at !== -1) {
      found.push(file);
      at = text.indexOf(color, at + 1);
    }
  }
  return found;
}

/** A key of the legend, by the words beside it. */
function legendKey(words) {
  const legends = page.getElementsByClassName(`${PREFIX}legend`);
  assert.equal(legends.length, 1, "the chart has one legend");
  const named = [...legends[0].children].filter(
    (item) => item.textContent === words,
  );
  assert.equal(named.length, 1, `the legend names "${words}" once`);
  return named[0].firstElementChild;
}

describe("the colors of the two coins", () => {
  it("are red and cyan for a position's own, left and right of the current price", () => {
    assert.equal(valueOf(STYLE, ":root", OWN.left.name), OWN.left.color);
    assert.equal(valueOf(STYLE, ":root", OWN.right.name), OWN.right.color);
  });

  it("are magenta and indigo for the entire pool's, left and right of the current price", () => {
    assert.equal(valueOf(STYLE, ":root", POOL.left.name), POOL.left.color);
    assert.equal(valueOf(STYLE, ":root", POOL.right.name), POOL.right.color);
  });

  it("are each written once, where its identifier is given, and used by the identifier everywhere else", () => {
    for (const { color } of [OWN.left, OWN.right, POOL.left, POOL.right])
      assert.deepEqual(whereWritten(color), [path.join("css", "style.css")]);
  });
});

describe("a position's own two colors", () => {
  it("give the range bar one color from end to end, its two handles too: the second coin's, which its prices are in", () => {
    assert.equal(valueOf(STYLE, ".range-active", "background"), of(OWN.left));
    assert.equal(
      valueOf(STYLE, ".rhandle", "border"),
      `3px solid ${of(OWN.left)}`,
    );
    // Neither handle has a rule or a class of its own to color it by.
    assert.equal(ruleOf(STYLE, ".rhandle.r"), null);
    for (const id of ["hl", "hr"])
      assert.deepEqual([...page.getElementById(id).classList], ["rhandle"]);
    assert.deepEqual(
      [...page.getElementById("rangeActive").classList],
      ["range-active"],
    );
  });

  it("are the Token Composition bar's, each coin's share in its own color", () => {
    assert.equal(valueOf(STYLE, ".comp0", "background"), of(OWN.right));
    assert.equal(valueOf(STYLE, ".comp1", "background"), of(OWN.left));
    assert.deepEqual([...page.getElementById("c0").classList], ["comp0"]);
    assert.deepEqual([...page.getElementById("c1").classList], ["comp1"]);
  });

  it("fill its own bars in the chart of its entire pool, and the pool's two fill the pool's", () => {
    assert.equal(valueOf(CSS, rule("own1"), "fill"), of(OWN.left));
    assert.equal(valueOf(CSS, rule("own0"), "fill"), of(OWN.right));
    assert.equal(valueOf(CSS, rule("token1"), "fill"), of(POOL.left));
    assert.equal(valueOf(CSS, rule("token0"), "fill"), of(POOL.right));
    const shape = (id) => classesOf(page.getElementById(id));
    assert.deepEqual(shape("poolChartOwn1"), ["bars", "own1"]);
    assert.deepEqual(shape("poolChartOwn0"), ["bars", "own0"]);
    assert.deepEqual(shape("poolChartPool1"), ["bars", "pool", "token1"]);
    assert.deepEqual(shape("poolChartPool0"), ["bars", "pool", "token0"]);
  });

  it("are the legend's key for the position, side by side as its bars have them, as the pool's two are the pool's key", () => {
    const sideBySide = (pair) =>
      `linear-gradient(90deg,${of(pair.left)}50%,${of(pair.right)}50%)`;
    assert.equal(
      packed(valueOf(CSS, rule("key-own"), "background")),
      sideBySide(OWN),
    );
    // The pool's two are a layer inside its key, which alone is faded
    // (test/css-pool-chart-legend.test.js).
    assert.equal(
      packed(valueOf(CSS, `${rule("key-pool")}::before`, "background")),
      sideBySide(POOL),
    );
    assert.deepEqual(classesOf(legendKey("Your Position")), ["key", "key-own"]);
    assert.deepEqual(classesOf(legendKey("Entire Pool")), ["key", "key-pool"]);
  });

  it("are the keys of the position's two coins in a bar's details, the pool's two being the keys of the pool's", () => {
    const background = (name) => valueOf(CSS, rule(name), "background");
    assert.equal(background("key-own1"), of(OWN.left));
    assert.equal(background("key-own0"), of(OWN.right));
    assert.equal(background("key-token1"), of(POOL.left));
    assert.equal(background("key-token0"), of(POOL.right));
    const key = (id) => classesOf(keyBeside(id));
    assert.deepEqual(key("poolChartDetOwn1"), ["key", "key-own1"]);
    assert.deepEqual(key("poolChartDetOwn0"), ["key", "key-own0"]);
    assert.deepEqual(key("poolChartDetPool1"), ["key", "key-token1"]);
    assert.deepEqual(key("poolChartDetPool0"), ["key", "key-token0"]);
  });
});

describe("the color of the current price", () => {
  it("is the green of the banner that says the price is in range", () => {
    assert.match(IN_RANGE, /^var\(--[\w-]+\)$/);
  });

  it("is its line's and its figure's on the range bar", () => {
    assert.equal(valueOf(STYLE, ".pline", "background"), IN_RANGE);
    assert.equal(valueOf(STYLE, ".plabel", "color"), IN_RANGE);
    // The line is the marker on the bar; the figure is in the row over it.
    const marker = page.getElementById("pm");
    assert.deepEqual(
      [...marker.children].map((child) => [...child.classList]),
      [["pline"]],
    );
    assert.ok(page.getElementById("pmlabel").classList.contains("plabel"));
  });

  it("is its dashed line's in the chart of the entire pool, and its key's in the legend", () => {
    assert.equal(valueOf(CSS, rule("price"), "stroke"), IN_RANGE);
    assert.equal(
      valueOf(CSS, rule("key-price"), "border-left"),
      `2px dashed ${IN_RANGE}`,
    );
    assert.deepEqual(classesOf(page.getElementById("poolChartPrice")), [
      "price",
    ]);
    assert.deepEqual(classesOf(legendKey("Current Price")), [
      "key",
      "key-price",
    ]);
  });

  it("has a dark stripe under its dashes in the chart, wider than they are, so no bar's color shows between them", () => {
    const stripe = page.getElementById("poolChartPriceCasing");
    assert.deepEqual(classesOf(stripe), ["price-casing"]);
    // Before the dashes in the drawing, so under them.
    assert.equal(
      stripe.nextElementSibling,
      page.getElementById("poolChartPrice"),
    );
    assert.equal(valueOf(CSS, rule("price-casing"), "stroke"), "var(--bg)");
    assert.equal(valueOf(CSS, rule("price-casing"), "stroke-dasharray"), null);
    const width = (name) => Number(valueOf(CSS, rule(name), "stroke-width"));
    assert.ok(width("price-casing") >= width("price") + 2);
    assert.notEqual(valueOf(CSS, rule("price"), "stroke-dasharray"), null);
  });
});
