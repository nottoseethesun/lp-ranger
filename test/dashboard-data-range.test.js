"use strict";

/**
 * @file test/dashboard-data-range.test.js
 * @description The three prices on the bar of a position's price range
 *   (src/client/web/js/dashboard-data-range.js): the current price over
 *   the bar and the range's two ends under it. Each label has two parts in
 *   the page, the figure and, after it, what the price is in: the second
 *   coin's logo and symbol, a slash, and the first coin's
 *   (src/client/web/js/dashboard-token-logos.js). A price is written into
 *   the figure's own place, to two decimal places, so what it is in stays
 *   where it was painted, and the label's hover text says the price in
 *   full with the same two symbols. The hover texts of the two rebalance
 *   triggers name them too.
 *
 *   Where each mark is along the bar is a percent of the bar's width. The
 *   handles, the triggers and the price's line are put there directly;
 *   the three prices are text, placed by the stylesheet from the percents
 *   this module writes on the bar as properties
 *   (test/css-range-bar-layout.test.js has the rules).
 *
 *   Runs the real modules under jsdom, on the page's markup from
 *   src/client/web/index.html. The chain is learned through the real
 *   `loadActiveChain` and its token list read through a scripted fetch,
 *   so no test asks an outside service.
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { indexHtmlDocument } = require("./helpers/index-html");
const { learnUiSettings } = require("./helpers/ui-settings");

const JS_DIR = path.join(__dirname, "..", "src", "client", "web", "js");
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const LOGO = "https://logos.example/";
// A token list in the Uniswap format, its addresses in lower case.
const LIST = {
  tokens: [
    { address: HEX.toLowerCase(), symbol: "HEX", logoURI: `${LOGO}hex.png` },
    { address: WPLS.toLowerCase(), symbol: "WPLS", logoURI: `${LOGO}w.png` },
  ],
};
/*-
 *  A position as the store holds it. The dashboard's own name for a token
 *  is its name on the chain; the list's symbol for it is shorter.
 */
const POSITION = {
  walletAddress: "0x1111111111111111111111111111111111111111",
  contractAddress: "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2",
  positionType: "nft",
  tokenId: "101",
  token0: HEX,
  token1: WPLS,
  token0Symbol: "HEX",
  token1Symbol: "Wrapped Pulse",
  fee: 2500,
  tickLower: -100,
  tickUpper: 100,
  liquidity: "1000",
};
const UNIT = "WPLS / HEX";

const el = (id) => document.getElementById(id);
const text = (id) => el(id).textContent;
const bar = () => document.querySelector(".range-visual");
/** A place along the bar that the script told the stylesheet. */
const told = (name) => bar().style.getPropertyValue(name);

let helpers, logos, range, store;

before(async () => {
  document.body.innerHTML = indexHtmlDocument().body.innerHTML;
  await learnUiSettings();
  const chain = await import("../src/client/web/js/dashboard-chain.js");
  helpers = await import("../src/client/web/js/dashboard-helpers.js");
  logos = await import("../src/client/web/js/dashboard-token-logos.js");
  store = await import("../src/client/web/js/dashboard-positions-store.js");
  range = await import("../src/client/web/js/dashboard-data-range.js");
  await chain.loadActiveChain({
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        chainId: "pulsechain",
        tokenListUrls: ["https://list.example/tokens.json"],
      }),
    }),
    onUnanswered: () => {},
    onAnswered: () => {},
  });
  await logos.loadTokenLogos({
    fetchFn: async () => ({ ok: true, status: 200, json: async () => LIST }),
  });
  // The position on screen, with what its prices are in painted for it.
  const added = store.posStore.add(POSITION);
  store.posStore.select(added.entry.index);
  logos.paintRangeUnits(POSITION);
});

describe("a figure on the range bar", () => {
  it("has two decimal places", () => {
    assert.equal(range.rangeBarFigure(1.1218669872482208), "1.12");
    assert.equal(range.rangeBarFigure(6.956), "6.96");
    assert.equal(range.rangeBarFigure(2), "2.00");
    assert.equal(range.rangeBarFigure(0.6387547123), "0.64");
    assert.equal(range.rangeBarFigure(123456.789), "123456.79");
  });

  it("keeps its first two digits that are not zero when it is under a tenth, where two decimal places would show one or none", () => {
    assert.equal(range.rangeBarFigure(0.1), "0.10");
    assert.equal(range.rangeBarFigure(0.0999), "0.10");
    assert.equal(range.rangeBarFigure(0.05612), "0.056");
    assert.equal(range.rangeBarFigure(0.0046321), "0.0046");
    assert.equal(range.rangeBarFigure(0.00001234), "0.000012");
  });

  it("is written with an exponent from a trillion up", () => {
    assert.equal(range.rangeBarFigure(999999999999), "999999999999.00");
    assert.equal(range.rangeBarFigure(1e12), "1.00e+12");
    assert.equal(range.rangeBarFigure(1.23456e15), "1.23e+15");
  });
});

describe("a price on the range bar", () => {
  it("goes into the figure's own place, to two decimal places, and what it is in stays after it", () => {
    range.showRangePrice("pmlabel", 0.6387547123, POSITION);
    assert.equal(text("pmPrice"), "0.64");
    assert.equal(text("pmUnit"), UNIT);
    assert.equal(el("pmUnit").querySelectorAll("img").length, 2);
    // The figure first and what it is in after, both inside the one label.
    assert.deepEqual(
      [...el("pmlabel").children].map((part) => part.id),
      ["pmPrice", "pmUnit"],
    );
  });

  it("is said in full in its label's hover text, with the two symbols and a slash between", () => {
    range.showRangePrice("pmlabel", 0.6387547123, POSITION);
    assert.equal(el("pmlabel").title, `0.6387547123 ${UNIT}`);
  });

  it("is written the same way under each end of the range", () => {
    range.showRangePrice("rlL", 0.5627214, POSITION);
    range.showRangePrice("rlR", 0.8436719, POSITION);
    assert.deepEqual([text("rlLPrice"), text("rlRPrice")], ["0.56", "0.84"]);
    assert.deepEqual([text("rlLUnit"), text("rlRUnit")], [UNIT, UNIT]);
    assert.equal(el("rlL").title, `0.5627214 ${UNIT}`);
    assert.equal(el("rlR").title, `0.8436719 ${UNIT}`);
  });

  it("is written nowhere for a label the page does not have", () => {
    const before = el("pmlabel").title;
    range.showRangePrice("noSuchLabel", 1.5, POSITION);
    assert.equal(el("pmlabel").title, before);
  });

  it("has only its figure taken away as another position comes on screen", () => {
    range.showRangePrice("pmlabel", 0.6387547123, POSITION);
    store._applyLocalPositionData(POSITION);
    assert.equal(text("pmPrice"), "");
    assert.equal(text("pmUnit"), UNIT);
  });
});

describe("the range bar of the position on screen", () => {
  /** The dashboard's figures for a position, as its answers leave them. */
  function figures(lower, upper, price) {
    Object.assign(helpers.botConfig, { lower, upper, price, oorThreshold: 5 });
  }

  it("shows the price at each end of the range, each followed by what it is in", () => {
    figures(0.5, 0.8, 0.6);
    range.positionRangeVisual();
    assert.deepEqual([text("rlLPrice"), text("rlRPrice")], ["0.50", "0.80"]);
    assert.deepEqual([text("rlLUnit"), text("rlRUnit")], [UNIT, UNIT]);
    assert.deepEqual(
      [el("rlL").title, el("rlR").title],
      [`0.5 ${UNIT}`, `0.8 ${UNIT}`],
    );
  });

  it("names the two coins in the hover texts of the two rebalance triggers", () => {
    figures(0.5, 0.8, 0.6);
    range.positionRangeVisual();
    assert.equal(
      el("rangeLnL").title,
      `Rebalance trigger: 0.485000 ${UNIT} (5% of the range's width below its lower bound)`,
    );
    assert.equal(
      el("rangeLnR").title,
      `Rebalance trigger: 0.815000 ${UNIT} (5% of the range's width above its upper bound)`,
    );
  });

  it("puts the marks on the bar itself where they are along it", () => {
    /*-
     *  A mark's place, as the percent of the bar's width it is at. The
     *  page reads a percent back in its own spelling, 25% for 25.00%, so
     *  the figure is what is compared.
     */
    const percent = (value) => {
      assert.match(value, /^-?[\d.]+%$/);
      return Number.parseFloat(value);
    };
    figures(0.5, 0.8, 0.6);
    range.positionRangeVisual();
    assert.deepEqual(
      ["hl", "hr", "rangeLnL", "rangeLnR", "pm"].map((id) =>
        percent(el(id).style.left),
      ),
      [27.27, 72.73, 25, 75, 42.42],
    );
    assert.equal(percent(el("rangeActive").style.left), 27.27);
    assert.equal(percent(el("rangeActive").style.width), 45.45);
  });

  it("tells the stylesheet where the three prices and the two triggers are, and places no price itself", () => {
    figures(0.5, 0.8, 0.6);
    range.positionRangeVisual();
    assert.deepEqual(
      [
        "--range-low",
        "--range-high",
        "--range-price",
        "--range-trigger-low",
        "--range-trigger-high",
      ].map(told),
      ["27.27%", "72.73%", "42.42%", "25.00%", "75.00%"],
    );
    for (const id of ["pmlabel", "rlL", "rlR"]) {
      assert.equal(el(id).style.left, "", id);
      assert.equal(el(id).style.transform, "", id);
    }
  });

  it("says where a price outside what the bar shows really is, which the stylesheet keeps at that end", () => {
    figures(0.5, 0.8, 0.05);
    range.positionRangeVisual();
    assert.equal(told("--range-price"), "-40.91%");
    assert.equal(el("pm").style.left, "-40.91%");
    figures(0.5, 0.8, 1.5);
    range.positionRangeVisual();
    assert.equal(told("--range-price"), "178.79%");
  });

  it("shows the current price's line and figure only once there is a price", () => {
    for (const id of ["pm", "pmlabel"]) el(id).style.visibility = "";
    const before = told("--range-price");
    figures(0.5, 0.8, 0);
    range.positionRangeVisual();
    assert.deepEqual(
      ["pm", "pmlabel"].map((id) => el(id).style.visibility),
      ["", ""],
    );
    assert.equal(told("--range-price"), before);
    figures(0.5, 0.8, 0.6);
    range.positionRangeVisual();
    assert.deepEqual(
      ["pm", "pmlabel"].map((id) => el(id).style.visibility),
      ["visible", "visible"],
    );
  });

  it("shows the current price in the middle, with what it is in, for a position over the full range", () => {
    figures(1e-40, 1e40, 0.6);
    el("pmPrice").textContent = "";
    range.positionRangeVisual();
    assert.equal(text("pmPrice"), "0.60");
    assert.equal(text("pmUnit"), UNIT);
    assert.equal(el("pmlabel").title, `0.6 ${UNIT}`);
    assert.equal(told("--range-price"), "50%");
    assert.equal(el("pm").style.left, "50%");
    for (const id of ["rlL", "rlR", "rangeLnL", "rangeLnR", "hl", "hr"])
      assert.equal(el(id).style.display, "none", id);
  });

  it("shows the two ends and the two triggers again for a position with a range of its own", () => {
    figures(1e-40, 1e40, 0.6);
    range.positionRangeVisual();
    figures(0.5, 0.8, 0.6);
    range.positionRangeVisual();
    for (const id of ["rlL", "rlR", "rangeLnL", "rangeLnR", "hl", "hr"])
      assert.equal(el(id).style.display, "", id);
    assert.equal(told("--range-price"), "42.42%");
  });

  it("shows the 0 and the infinity sign under a full-range position's bar, for one drawn after a position with a range of its own too", () => {
    const row = el("fullRangeLabels");
    figures(0.5, 0.8, 0.6);
    range.positionRangeVisual();
    assert.equal(row.hidden, true);
    figures(1e-40, 1e40, 0.6);
    range.positionRangeVisual();
    assert.equal(row.hidden, false);
    /*-
     *  The attribute alone hides the row and shows it; the stylesheet's
     *  rule for it is test/css-range-bar-layout.test.js's. A display
     *  written on the row itself would keep it out of sight here.
     */
    assert.equal(row.style.display, "");
    figures(0.5, 0.8, 0.6);
    range.positionRangeVisual();
    assert.equal(row.hidden, true);
    assert.equal(row.style.display, "");
  });
});

describe("every writer of a price on the range bar", () => {
  /*-
   *  A script that set a label's own text would take away what the price
   *  is in, which is painted once for the position on screen. So each of
   *  the three labels is written by one module only, and the others write
   *  a price through its `showRangePrice`. The module that shows a hover
   *  text at a click names the three once, in its list of the parts it
   *  listens to, and writes to none of them.
   */
  // Each script with its white space taken out, so a wrapped call reads as one.
  const scripts = fs
    .readdirSync(JS_DIR)
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({
      name,
      src: fs.readFileSync(path.join(JS_DIR, name), "utf8").replace(/\s+/g, ""),
    }));
  const naming = (quoted) =>
    scripts.filter(({ src }) => src.includes(quoted)).map(({ name }) => name);
  const LABELS = ['"pmlabel"', '"rlL"', '"rlR"'];

  it("goes through the one function that keeps what the price is in", () => {
    for (const id of LABELS)
      for (const { name, src } of scripts) {
        if (name === "dashboard-data-range.js") continue;
        if (name === "dashboard-range-hint.js") continue;
        const uses = src.split(id).length - 1;
        const writes = src.split(`showRangePrice(${id},`).length - 1;
        assert.equal(uses, writes, `${name} names ${id}`);
      }
    assert.deepEqual(naming('showRangePrice("pmlabel",').sort(), [
      "dashboard-data-range.js",
      "dashboard-data-status.js",
      "dashboard-unmanaged-apply.js",
    ]);
  });

  it("is not the module that shows a hover text at a click, which only lists the three", () => {
    const hint = scripts.find(
      ({ name }) => name === "dashboard-range-hint.js",
    ).src;
    const from = hint.indexOf("RANGE_HINT_PARTS=Object.freeze([");
    assert.notEqual(from, -1, "the module lists the parts it listens to");
    const list = hint.slice(from, hint.indexOf("]);", from));
    for (const id of LABELS) {
      assert.equal(hint.split(id).length - 1, 1, id);
      assert.ok(list.includes(id), id);
    }
  });

  it("leaves the place of what the price is in to the module that paints it", () => {
    for (const id of ['"pmUnit"', '"rlLUnit"', '"rlRUnit"'])
      assert.deepEqual(naming(id), ["dashboard-token-logos.js"], id);
  });
});
