"use strict";

/**
 * @file test/css-pool-line.test.js
 * @description The Pool line, at the top of a position's bar in the
 *   wallet strip, where it has less room than its two coins' names need
 *   (src/client/web/css/9mm-pos-mgr.css, with its markup in
 *   src/client/web/index.html and its pair written by
 *   src/client/web/js/dashboard-token-logos.js).
 *
 *   The line reads "Pool:", then the pair: a logo and a name for each
 *   coin, with a slash between the two. The Pool Details button is at the
 *   right end of the same line, and the Fee Tier line is under it. A name
 *   is shown up to 22 characters wide in the three-column view and up to
 *   17 in the narrower one. Two names of that width do not fit between
 *   "Pool:" and the button in a window of the dashboard's least width,
 *   750 pixels, and a single one of them reaches the button there. So the
 *   pair has the room between "Pool:" and the button and no more, and
 *   its names give way: each is cut with an ellipsis, as far as the room
 *   asks, and the whole name shows on hover. The logos, the slash and the
 *   button keep their size, and the two names share the room equally, a
 *   name taking no more than it needs, so two long names are cut to one
 *   length and a short name stays whole beside a long one.
 *
 *   The button is taller than the Pool line. It stands at the row's top
 *   right and reaches down beside the Fee Tier line, so neither line is
 *   the taller for it.
 *
 *   The rules are read from the stylesheet and the page themselves
 *   (test/helpers/css-rules.js, test/helpers/index-html.js), since a
 *   jsdom page lays nothing out, and the pair is written by the real
 *   module. How the line looks at each width was seen in a browser.
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, inside, valueOf, px } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const CSS = plainCss("9mm-pos-mgr.css");

/** The Pool line's row, the pair, a name, the Fee Tier line, the button. */
const ROW = ".\\39 mm-pos-mgr-nft-bar .\\39 mm-pos-mgr-nft-row:first-child";
const PAIR = ".\\39 mm-pos-mgr-nft-pool-pair";
const NAME = ".\\39 mm-pos-mgr-nft-bar-tok";
const FEE = ".\\39 mm-pos-mgr-nft-fee-group";
const BUTTON = ".\\39 mm-pos-mgr-nft-detail-btn";

/** The same, as the page's own class names. */
const BAR_CLASS = "9mm-pos-mgr-nft-bar";
const ROW_CLASS = "9mm-pos-mgr-nft-row";
const PAIR_CLASS = "9mm-pos-mgr-nft-pool-pair";
const NAME_CLASS = "9mm-pos-mgr-nft-bar-tok";
const FEE_CLASS = "9mm-pos-mgr-nft-fee-group";
const BUTTON_CLASS = "9mm-pos-mgr-nft-detail-btn";

/** The narrower view's rules: every window up to 1980 pixels wide. */
const NARROWER = "@media (width <= 1980px) {";

/** What a column is that gives way, and one that keeps its size. */
const GIVES_WAY = "minmax(0, max-content)";
const KEEPS_ITS_SIZE = "max-content";

let logos;

before(async () => {
  document.body.innerHTML = indexHtmlDocument().body.innerHTML;
  logos = await import("../src/client/web/js/dashboard-token-logos.js");
});

/**
 * The Pool line's row in the page: the first row of the position's bar.
 * @returns {Element}
 */
function row() {
  const found = document.getElementById("wsPool").parentElement;
  assert.ok(found.classList.contains(ROW_CLASS), "the pair is in a row");
  assert.ok(found.parentElement.classList.contains(BAR_CLASS));
  assert.equal(found.parentElement.firstElementChild, found);
  return found;
}

/**
 * The columns a rule gives its grid, one entry a column.
 * @param {string} selector  The rule's whole selector.
 * @returns {string[]}
 */
function columnsOf(selector) {
  const value = valueOf(CSS, selector, "grid-template-columns");
  assert.notEqual(value, null, `${selector} has columns`);
  // A comma and a space inside minmax() are not a break between columns.
  return value.match(/minmax\([^)]*\)|\S+/g);
}

describe("the Pool line's row", () => {
  it('holds "Pool:", the pair, the Fee Tier line and the Pool Details button', () => {
    const [label, pair, fee, button] = [...row().children];
    assert.equal(row().children.length, 4);
    assert.equal(label.textContent, "Pool:");
    assert.equal(pair.id, "wsPool");
    assert.deepEqual([...pair.classList], [PAIR_CLASS]);
    assert.ok(fee.classList.contains(FEE_CLASS));
    assert.equal(button.id, "poolDetailsBtn");
    assert.ok(button.classList.contains(BUTTON_CLASS));
  });

  it('gives the pair the room between "Pool:" and the button, and no more', () => {
    assert.equal(valueOf(CSS, ROW, "display"), "grid");
    // "Pool:" and the button keep their size, and the pair has the rest.
    assert.deepEqual(columnsOf(ROW), [
      KEEPS_ITS_SIZE,
      "minmax(0, 1fr)",
      KEEPS_ITS_SIZE,
    ]);
    // The button takes its own column, so it is never over the pair.
    assert.equal(valueOf(CSS, BUTTON, "grid-column"), "3");
    assert.equal(valueOf(CSS, BUTTON, "position"), null);
  });

  it("keeps the button at its top right, beside the Pool line and the Fee Tier line, neither line the taller for it", () => {
    assert.equal(valueOf(CSS, BUTTON, "grid-row"), "1 / span 2");
    assert.equal(valueOf(CSS, BUTTON, "align-self"), "start");
    // The row is pulled up, and the button starts as far under its top.
    const pulledUp = px(CSS, ROW, "margin-top");
    assert.ok(pulledUp < 0, "the row is pulled up");
    assert.equal(px(CSS, BUTTON, "margin-top"), -pulledUp);
  });

  it("has the Fee Tier line under the Pool line, as wide as the row", () => {
    assert.equal(valueOf(CSS, FEE, "grid-row"), "2");
    assert.equal(valueOf(CSS, FEE, "grid-column"), "1 / -1");
  });
});

describe("the pair of the Pool line", () => {
  it("is a logo, a name, the slash, a logo and a name on one line, each a column of its own", () => {
    logos.paintTokenPair("wsPool", "HEX", "A Coin With A Long Name");
    const parts = [...document.getElementById("wsPool").childNodes];
    assert.deepEqual(
      parts.map((part) =>
        part.nodeName === "IMG" ? "logo" : part.textContent,
      ),
      ["logo", "HEX", " / ", "logo", "A Coin With A Long Name"],
    );
    assert.equal(valueOf(CSS, PAIR, "display"), "grid");
    assert.equal(columnsOf(PAIR).length, parts.length);
  });

  it("gives way in its names alone: the logos and the slash keep their size", () => {
    logos.paintTokenPair("wsPool", "HEX", "A Coin With A Long Name");
    const parts = [...document.getElementById("wsPool").childNodes];
    const isName = (part) =>
      part.nodeType === 1 && part.classList.contains(NAME_CLASS);
    assert.equal(parts.filter(isName).length, 2);
    assert.deepEqual(
      columnsOf(PAIR),
      parts.map((part) => (isName(part) ? GIVES_WAY : KEEPS_ITS_SIZE)),
    );
  });

  it("keeps the space on each side of its slash, and every part on the line's lower edge", () => {
    assert.equal(valueOf(CSS, PAIR, "white-space"), "pre");
    assert.equal(valueOf(CSS, PAIR, "align-items"), "end");
  });
});

describe("a coin's name in the Pool line", () => {
  it("is cut with an ellipsis where the pair has no room for it, never wider than 22 characters, or 17 in the narrower view, and shows whole on hover", () => {
    logos.paintTokenPair("wsPool", "HEX", "A Coin With A Long Name");
    const names = [
      ...document
        .getElementById("wsPool")
        .querySelectorAll(`[class~="${NAME_CLASS}"]`),
    ];
    assert.deepEqual(
      names.map((name) => name.title),
      ["HEX", "A Coin With A Long Name"],
    );
    assert.equal(valueOf(CSS, NAME, "white-space"), "nowrap");
    assert.equal(valueOf(CSS, NAME, "overflow"), "hidden");
    assert.equal(valueOf(CSS, NAME, "text-overflow"), "ellipsis");
    assert.equal(valueOf(CSS, NAME, "max-width"), "22ch");
    assert.notEqual(CSS.indexOf(NARROWER), -1, "the narrower view has rules");
    const narrower = inside(CSS, CSS.indexOf(NARROWER) + NARROWER.length);
    assert.equal(valueOf(narrower, NAME, "max-width"), "17ch");
    // Shorter than that, it is as wide as its column of the pair.
    assert.equal(columnsOf(PAIR).filter((c) => c === GIVES_WAY).length, 2);
  });
});
