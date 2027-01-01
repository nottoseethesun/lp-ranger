"use strict";

/**
 * @file test/css-offset-row.test.js
 * @description Bot Configuration's Position Offset row where it has less
 *   room than its two coins need (src/client/web/css/9mm-pos-mgr.css, with
 *   its markup in src/client/web/index.html).
 *
 *   The row shows, for each coin of the pool, the coin's name with its
 *   copy icon, a percent field and a percent sign. A name is up to 21
 *   characters. Two such coins are some 780 pixels side by side, and in a
 *   window of the dashboard's least width, 750 pixels, the row has about
 *   560. A line that gives way nowhere runs past its card there, and the
 *   window's edge cuts the second field. So the two names give way: each
 *   is cut with an ellipsis, as far as the room asks, and the two coins
 *   stay side by side on one line, inside their card. The copy icons, the
 *   fields and the percent signs keep their size.
 *
 *   A name is cut only where there is no room for it. The row itself
 *   wraps: its label, the two coins and its two buttons. It counts the two
 *   coins at their full width, so it gives them a line of their own, under
 *   the label and over the buttons, before any name is cut. And the two
 *   coins share their line's room equally, a coin taking no more than it
 *   needs, so two long names are cut to one length and a short name stays
 *   whole beside a long one.
 *
 *   Read from the stylesheet and the page themselves
 *   (test/helpers/css-rules.js, test/helpers/index-html.js): a jsdom page
 *   lays nothing out. How the row looks at each width was seen in a
 *   browser.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, valueOf } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const CSS = plainCss("9mm-pos-mgr.css");

/** The row, the two coins in it, one coin, a coin's label and its name. */
const ROW = ".\\39 mm-pos-mgr-offset-row";
const COINS = ".\\39 mm-pos-mgr-offset-inputs";
const COIN = ".\\39 mm-pos-mgr-offset-coin";
const LABEL = ".\\39 mm-pos-mgr-offset-label";
const NAME = ".\\39 mm-pos-mgr-offset-name";

/** The copy icon in a coin's label. */
const ICON = `${LABEL} .\\39 mm-pos-mgr-token-copy-btn`;

/** The same five, as the page's own class names. */
const ROW_CLASS = "9mm-pos-mgr-offset-row";
const COINS_CLASS = "9mm-pos-mgr-offset-inputs";
const COIN_CLASS = "9mm-pos-mgr-offset-coin";
const LABEL_CLASS = "9mm-pos-mgr-offset-label";
const NAME_CLASS = "9mm-pos-mgr-offset-name";

/**
 * The row in the page.
 * @returns {Element}
 */
function row() {
  const field = indexHtmlDocument().getElementById("inOffsetToken0");
  const found = field.closest(".prow");
  assert.ok(found.classList.contains(ROW_CLASS), "the field is in the row");
  return found;
}

/**
 * The element in the row that holds the two coins.
 * @returns {Element}
 */
function coins() {
  const found = [...row().children].filter((part) =>
    part.classList.contains(COINS_CLASS),
  );
  assert.equal(found.length, 1, "the row has one such element");
  return found[0];
}

describe("the Position Offset row", () => {
  it("gives its two coins a line of their own, under its label and over its buttons, before any name is cut", () => {
    const parts = [...row().children];
    assert.equal(parts.length, 3);
    assert.ok(parts[0].classList.contains("plbl"), "the row's label");
    assert.ok(parts[1].classList.contains(COINS_CLASS), "the two coins");
    assert.deepEqual(
      [...parts[2].querySelectorAll("button")].map((button) => button.id),
      ["resetOffsetBtn", "saveOffsetBtn"],
    );
    // The row goes on to a next line, and counts the coins at full width.
    assert.equal(valueOf(CSS, ROW, "flex-wrap"), "wrap");
    assert.equal(valueOf(CSS, COINS, "flex"), "1 1 auto");
  });
});

describe("the two coins of the Position Offset row", () => {
  it("are the only items of their line, each coin one item", () => {
    const items = [...coins().children];
    assert.equal(items.length, 2);
    for (const item of items)
      assert.deepEqual([...item.classList], [COIN_CLASS]);
  });

  it("stay side by side on one line, in the middle of the room they are given", () => {
    assert.equal(valueOf(CSS, COINS, "display"), "grid");
    assert.match(
      valueOf(CSS, COINS, "grid-template-columns"),
      /^repeat\(2, /,
      "two columns, so never a second line",
    );
    assert.equal(valueOf(CSS, COINS, "justify-content"), "center");
  });

  it("share their line's room equally, a coin taking no more than it needs", () => {
    assert.equal(
      valueOf(CSS, COINS, "grid-template-columns"),
      "repeat(2, minmax(0, max-content))",
    );
  });

  it("are further apart than a coin's own parts, by the line's gap and no margin of a coin's own", () => {
    assert.equal(valueOf(CSS, COINS, "column-gap"), "18px");
    assert.equal(valueOf(CSS, COIN, "column-gap"), "9px");
    for (const label of coins().querySelectorAll(".plbl"))
      assert.deepEqual([...label.classList], ["plbl", LABEL_CLASS]);
  });
});

describe("one coin of the Position Offset row", () => {
  it("holds the coin's name with its copy icon, its percent field and its percent sign, in that order", () => {
    const items = [...coins().children];
    items.forEach((coin, index) => {
      const [label, field, sign] = [...coin.children];
      assert.equal(coin.children.length, 3);
      assert.deepEqual(
        [...label.children].map((part) => part.id),
        [`offsetT${index}Name`, `copyOffsetT${index}`],
      );
      assert.equal(field.id, `inOffsetToken${index}`);
      assert.equal(field.tagName, "INPUT");
      assert.ok(sign.classList.contains("punit"));
      assert.equal(sign.textContent, "%");
    });
  });

  it("gives way in its name alone: its field and its percent sign keep their size", () => {
    assert.equal(valueOf(CSS, COIN, "display"), "grid");
    assert.equal(
      valueOf(CSS, COIN, "grid-template-columns"),
      "minmax(0, max-content) max-content max-content",
    );
    assert.equal(valueOf(CSS, COIN, "align-items"), "center");
  });
});

describe("a coin's name in the Position Offset row", () => {
  /** The two names in the page. */
  const names = () =>
    [0, 1].map((index) => coins().querySelector(`[id="offsetT${index}Name"]`));

  it("is on one line of text with its copy icon, as far from it as one character", () => {
    for (const name of names())
      assert.ok(name.parentElement.classList.contains(LABEL_CLASS));
    assert.equal(valueOf(CSS, LABEL, "display"), "flex");
    assert.equal(valueOf(CSS, LABEL, "flex-wrap"), null);
    assert.equal(valueOf(CSS, LABEL, "align-items"), "baseline");
    assert.equal(valueOf(CSS, ICON, "align-self"), "baseline");
    assert.equal(valueOf(CSS, LABEL, "gap"), "1ch");
  });

  it("is cut with an ellipsis where it has less room than it needs", () => {
    for (const name of names())
      assert.deepEqual([...name.classList], [NAME_CLASS]);
    assert.equal(valueOf(CSS, NAME, "white-space"), "nowrap");
    assert.equal(valueOf(CSS, NAME, "overflow"), "hidden");
    assert.equal(valueOf(CSS, NAME, "text-overflow"), "ellipsis");
  });
});
