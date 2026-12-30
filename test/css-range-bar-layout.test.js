"use strict";

/**
 * @file test/css-range-bar-layout.test.js
 * @description Where the three prices on the bar of a position's price
 *   range go (src/client/web/css/style.css and 9mm-pos-mgr.css, with the
 *   bar's markup in src/client/web/index.html): the current price over
 *   the bar and the range's two ends under it. The dashboard must work in
 *   a window 750 pixels wide, where the bar is about 600, and each price
 *   is a figure, two logos and two symbols.
 *
 *   The bar is three rows, each as high as its text: the current price,
 *   the bar itself, and the two ends' prices, each in its own half of the
 *   width, so the two never meet. Nothing with text in it is in a box
 *   that cuts off what leaves it, and no row has a set height, so a price
 *   too long for its place takes a second line. A price is centered on
 *   its mark where there is room and is otherwise kept inside its place:
 *   an empty box on each side of it takes up the room that centers it,
 *   and only the empty boxes give way. dashboard-data-range.js says where
 *   each mark is, as a percent of the bar's width
 *   (test/dashboard-data-range.test.js), and the rules here make the
 *   empty boxes of it.
 *
 *   The card that shows a hover text at a click
 *   (test/dashboard-range-hint.test.js) is placed the same way, over the
 *   current price's figure or under the ends' prices, and takes no room
 *   in the rows.
 *
 *   Read from the stylesheets and the page themselves
 *   (test/helpers/css-rules.js): a jsdom page computes neither the
 *   cascade nor a width. How it looks at each width was seen in a
 *   browser.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, inside, valueOf } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const STYLE = plainCss("style.css");
const CSS = plainCss("9mm-pos-mgr.css");
const page = indexHtmlDocument();

const VISUAL = ".range-visual";
const BAR = ".\\39 mm-pos-mgr-range-bar";
const SLOT = ".\\39 mm-pos-mgr-range-slot";
const LABEL = ".\\39 mm-pos-mgr-range-label";
const LINE = ".\\39 mm-pos-mgr-range-line";
const HINT = ".\\39 mm-pos-mgr-range-hint";
const CARD = ".\\39 mm-pos-mgr-range-hint-card";
const TOUCH = "@media (pointer: coarse) {";
const about = (id) => `${HINT}[data-about="${id}"]`;

/** The track's place down the bar, which every mark on the bar takes. */
const ON_THE_TRACK = "var(--range-track-top)";
/** A point along a place, from its left edge. */
const AT = "var(--range-at)";

const el = (id) => page.getElementById(id);
const classes = (node) => [...node.classList];

/** Every rule for a touch screen, whichever block it is in. */
function touchRules() {
  let rules = "";
  for (let at = CSS.indexOf(TOUCH); at !== -1; at = CSS.indexOf(TOUCH, at + 1))
    rules += inside(CSS, at + TOUCH.length);
  return rules;
}

describe("the range bar's rows", () => {
  it("are three, in two equal columns that may each grow no wider than half the bar", () => {
    assert.equal(valueOf(STYLE, VISUAL, "display"), "grid");
    assert.equal(
      valueOf(STYLE, VISUAL, "grid-template-columns"),
      "minmax(0,1fr) minmax(0,1fr)",
    );
    assert.equal(
      valueOf(STYLE, VISUAL, "grid-template-rows"),
      "auto auto auto",
    );
    assert.deepEqual([...page.querySelector(VISUAL).children].map(classes), [
      ["9mm-pos-mgr-range-slot", "9mm-pos-mgr-range-slot-price"],
      ["9mm-pos-mgr-range-bar"],
      ["9mm-pos-mgr-range-slot", "9mm-pos-mgr-range-slot-low"],
      ["9mm-pos-mgr-range-slot", "9mm-pos-mgr-range-slot-high"],
      ["rlabel", "9mm-pos-mgr-range-start"],
      ["rlabel", "9mm-pos-mgr-range-end"],
      ["9mm-pos-mgr-range-slot", "9mm-pos-mgr-range-hint"],
    ]);
  });

  it("are as high as their text, and cut nothing off: a price too long for its place takes another line", () => {
    for (const property of ["height", "max-height", "overflow", "overflow-y"])
      for (const selector of [VISUAL, SLOT, LABEL, ".rlabel", ".plabel"]) {
        const sheet = selector.startsWith(".\\39") ? CSS : STYLE;
        assert.equal(valueOf(sheet, selector, property), null, selector);
      }
    assert.equal(valueOf(CSS, LABEL, "white-space"), "normal");
    for (const selector of [".rlabel", ".plabel"])
      for (const property of ["white-space", "position", "transform"])
        assert.equal(valueOf(STYLE, selector, property), null, selector);
  });

  it("have the current price over the bar, across its whole width, and one end's price in each half under it", () => {
    const slot = (id) => classes(el(id).parentElement).at(-1);
    assert.equal(slot("pmlabel"), "9mm-pos-mgr-range-slot-price");
    assert.equal(slot("rlL"), "9mm-pos-mgr-range-slot-low");
    assert.equal(slot("rlR"), "9mm-pos-mgr-range-slot-high");
    for (const id of ["pmlabel", "rlL", "rlR"])
      assert.equal(el(id).parentElement.children.length, 1, id);
    assert.equal(valueOf(CSS, `${SLOT}-price`, "grid-column"), "1 / -1");
    for (const half of ["low", "high"])
      assert.equal(valueOf(CSS, `${SLOT}-${half}`, "grid-column"), null);
  });

  it("are hidden together with the page's other graphics while a position's figures are stale", () => {
    assert.ok(page.querySelector(VISUAL).hasAttribute("data-position-graphic"));
  });
});

describe("the bar itself", () => {
  it("holds the track and every mark on it, and no price", () => {
    const bar = page.querySelector(BAR);
    assert.deepEqual(
      [...bar.children].map((part) => part.id || classes(part)[0]),
      ["range-track", "rangeActive", "hl", "hr", "rangeLnL", "rangeLnR", "pm"],
    );
    assert.equal(bar.querySelector("button:not([id^='rangeLn'])"), null);
    assert.equal(bar.querySelector(".rlabel, .plabel"), null);
  });

  it("is as wide as both columns and a set height, with the track at one place down it for every mark", () => {
    assert.equal(valueOf(CSS, BAR, "grid-column"), "1 / -1");
    assert.equal(valueOf(CSS, BAR, "position"), "relative");
    assert.match(valueOf(CSS, BAR, "height"), /^[\d.]+px$/);
    assert.match(valueOf(CSS, BAR, "--range-track-top"), /^[\d.]+px$/);
    for (const mark of [".range-track", ".range-active", ".rhandle"])
      assert.equal(valueOf(STYLE, mark, "top"), ON_THE_TRACK, mark);
    assert.equal(valueOf(STYLE, ".price-marker", "top"), ON_THE_TRACK);
    assert.equal(valueOf(CSS, LINE, "top"), ON_THE_TRACK);
  });

  it("cuts off what is drawn past either end, as the line of a price far outside the range, and nothing above or below", () => {
    assert.equal(valueOf(CSS, BAR, "overflow-x"), "clip");
    assert.equal(valueOf(CSS, BAR, "overflow"), null);
    assert.equal(valueOf(CSS, BAR, "overflow-y"), null);
  });
});

describe("a price's place along the bar", () => {
  it("centers the price on its mark where there is room, by an empty box on each side of it", () => {
    assert.equal(valueOf(CSS, SLOT, "display"), "flex");
    assert.equal(valueOf(CSS, SLOT, "justify-content"), "center");
    assert.equal(
      valueOf(CSS, `${SLOT}::before`, "flex"),
      `0 1 max(0px, calc(2 * ${AT} - 100%))`,
    );
    assert.equal(
      valueOf(CSS, `${SLOT}::after`, "flex"),
      `0 1 max(0px, calc(100% - 2 * ${AT}))`,
    );
    for (const box of ["before", "after"])
      assert.equal(valueOf(CSS, `${SLOT}::${box}`, "content"), '""', box);
  });

  it("keeps the price inside: only the empty boxes give way, and the price is never wider than its place", () => {
    assert.equal(valueOf(CSS, `${SLOT} > *`, "flex"), "0 0 auto");
    assert.equal(valueOf(CSS, `${SLOT} > *`, "max-width"), "100%");
  });

  it("is the whole bar for the current price, which a price past either end stays at the end of", () => {
    assert.equal(
      valueOf(CSS, `${SLOT}-price`, "--range-at"),
      "clamp(0%, var(--range-price), 100%)",
    );
  });

  it("is a half of the bar for each end, where a point along the bar is twice as far along", () => {
    assert.equal(
      valueOf(CSS, `${SLOT}-low`, "--range-at"),
      "calc(2 * var(--range-low))",
    );
    assert.equal(
      valueOf(CSS, `${SLOT}-high`, "--range-at"),
      "calc(2 * var(--range-high) - 100%)",
    );
  });
});

describe("a price on the bar", () => {
  it("is its figure, a space a line may break at, and what it is in", () => {
    for (const [id, figure, unit] of [
      ["pmlabel", "pmPrice", "pmUnit"],
      ["rlL", "rlLPrice", "rlLUnit"],
      ["rlR", "rlRPrice", "rlRUnit"],
    ]) {
      const [first, space, last] = el(id).childNodes;
      assert.equal(el(id).childNodes.length, 3, id);
      assert.equal(first.id, figure);
      assert.equal(space.nodeType, window.Node.TEXT_NODE, id);
      assert.equal(space.textContent, " ", id);
      assert.equal(last.id, unit);
      assert.deepEqual(classes(last), ["9mm-pos-mgr-range-unit"]);
    }
  });

  it("sends what it is in to the next line whole where both do not fit on one, and breaks that between its two coins only", () => {
    const unit = ".\\39 mm-pos-mgr-range-unit";
    const coin = ".\\39 mm-pos-mgr-range-coin";
    assert.equal(valueOf(CSS, unit, "display"), "inline-block");
    assert.equal(valueOf(CSS, unit, "white-space"), null);
    assert.equal(valueOf(CSS, coin, "white-space"), "nowrap");
  });

  it("looks like the text it is, with its lines centered, and keeps the help cursor of a thing with a hover text", () => {
    for (const id of ["pmlabel", "rlL", "rlR"])
      assert.ok(el(id).classList.contains("9mm-pos-mgr-range-label"), id);
    assert.equal(valueOf(CSS, LABEL, "background"), "none");
    assert.equal(valueOf(CSS, LABEL, "border"), "0");
    assert.equal(valueOf(CSS, LABEL, "font-family"), "inherit");
    assert.equal(valueOf(CSS, LABEL, "text-align"), "center");
    assert.equal(valueOf(CSS, LABEL, "cursor"), "help");
  });

  it("has room each side of it, so two prices whose places meet stay apart", () => {
    assert.match(valueOf(CSS, LABEL, "padding"), /^0 [1-9]\d*px$/);
  });

  it("shows, like its line, only once there is a price: the current price's figure", () => {
    assert.equal(valueOf(STYLE, ".plabel", "visibility"), "hidden");
    assert.equal(valueOf(STYLE, ".price-marker", "visibility"), "hidden");
  });
});

describe("a rebalance trigger on the bar", () => {
  it("is a plain line that answers for a strip around itself, wide enough to point at", () => {
    assert.equal(valueOf(CSS, LINE, "border"), "0");
    assert.equal(valueOf(CSS, LINE, "padding"), "0");
    assert.equal(valueOf(CSS, LINE, "cursor"), "help");
    assert.equal(valueOf(CSS, `${LINE}::after`, "position"), "absolute");
    assert.equal(valueOf(CSS, `${LINE}::after`, "inset"), "0 -11px");
    assert.equal(valueOf(CSS, `${LINE}::after`, "content"), '""');
  });

  it("answers for a wider strip on a touch screen, where a price answers for more height too", () => {
    const touch = touchRules();
    assert.equal(valueOf(touch, `${LINE}::after`, "inset"), "0 -21px");
    assert.equal(valueOf(touch, `${LABEL}::after`, "inset"), "-9px 0");
    assert.equal(valueOf(touch, `${LABEL}::after`, "position"), "absolute");
    assert.equal(valueOf(CSS, LABEL, "position"), "relative");
  });

  it("shows where the keyboard is, as a price does", () => {
    const focused = `${LABEL}:focus-visible, ${LINE}:focus-visible`;
    assert.match(valueOf(CSS, focused, "outline"), /^2px solid var\(--/);
  });
});

describe("the card that shows a hover text at a click", () => {
  it("takes no room in the rows, and stays hidden when hidden though it has a display of its own", () => {
    assert.equal(valueOf(CSS, HINT, "position"), "absolute");
    assert.equal(valueOf(CSS, HINT, "grid-column"), "1 / -1");
    assert.equal(valueOf(CSS, HINT, "left"), "0");
    assert.equal(valueOf(CSS, HINT, "right"), "0");
    assert.equal(valueOf(CSS, `${HINT}[hidden]`, "display"), "none");
  });

  it("is over the current price's figure for that part, at the price's own place along the bar", () => {
    const rule = about("pmlabel");
    assert.equal(valueOf(CSS, rule, "grid-row"), "1");
    assert.match(valueOf(CSS, rule, "bottom"), /^calc\(100% \+ \d+px\)$/);
    assert.equal(
      valueOf(CSS, rule, "--range-at"),
      valueOf(CSS, `${SLOT}-price`, "--range-at"),
    );
  });

  it("is under the two ends' prices for every other part, so it never covers the bar", () => {
    const others = ["rlL", "rlR", "rangeLnL", "rangeLnR"].map(about).join(", ");
    assert.equal(valueOf(CSS, others, "grid-row"), "3");
    assert.match(valueOf(CSS, others, "top"), /^calc\(100% \+ \d+px\)$/);
  });

  it("is at its part's own place along the whole bar", () => {
    assert.equal(valueOf(CSS, about("rlL"), "--range-at"), "var(--range-low)");
    assert.equal(valueOf(CSS, about("rlR"), "--range-at"), "var(--range-high)");
    assert.equal(
      valueOf(CSS, about("rangeLnL"), "--range-at"),
      "clamp(0%, var(--range-trigger-low), 100%)",
    );
    assert.equal(
      valueOf(CSS, about("rangeLnR"), "--range-at"),
      "clamp(0%, var(--range-trigger-high), 100%)",
    );
  });

  it("alone takes a click: the room beside it lets one through to what is under it", () => {
    assert.equal(valueOf(CSS, HINT, "pointer-events"), "none");
    assert.equal(valueOf(CSS, CARD, "pointer-events"), "auto");
  });

  it("is no wider than the bar, and takes more lines for a long text", () => {
    assert.match(valueOf(CSS, CARD, "max-width"), /^min\(100%, \d+px\)$/);
    assert.equal(valueOf(CSS, CARD, "overflow-wrap"), "anywhere");
    assert.equal(valueOf(CSS, CARD, "white-space"), null);
  });

  it("holds the text and the close button, in the card's own box", () => {
    const card = page.querySelector(CARD);
    assert.equal(card.parentElement, el("rangeHint"));
    assert.deepEqual(
      [...card.children].map((part) => part.id),
      ["rangeHintText", "rangeHintClose"],
    );
  });
});

describe("what stands under a bar with no range of its own", () => {
  it("is drawn up to the bar for a full-range position, whose ends have no prices", () => {
    const row = ".\\39 mm-pos-mgr-fullrange-labels";
    assert.match(valueOf(CSS, row, "margin-top"), /^-\d+px$/);
    assert.ok(el("fullRangeLabels").hasAttribute("data-position-graphic"));
  });

  it("shows for a full-range position alone: its attribute hides it, though it has a display of its own", () => {
    const row = ".\\39 mm-pos-mgr-fullrange-labels";
    assert.notEqual(valueOf(CSS, row, "display"), null);
    assert.equal(valueOf(CSS, `${row}[hidden]`, "display"), "none");
    // Hidden in the page as it loads, before any position is on the bar.
    assert.ok(el("fullRangeLabels").hidden);
  });

  it("is at the two ends of the bar before any position is on it, out of the rows' way", () => {
    for (const end of ["start", "end"]) {
      const selector = `.\\39 mm-pos-mgr-range-${end}`;
      const both = ".\\39 mm-pos-mgr-range-start, .\\39 mm-pos-mgr-range-end";
      assert.equal(valueOf(CSS, both, "position"), "absolute");
      assert.notEqual(valueOf(CSS, selector, "bottom"), null, end);
    }
    assert.equal(valueOf(CSS, ".\\39 mm-pos-mgr-range-start", "left"), "0");
    assert.equal(valueOf(CSS, ".\\39 mm-pos-mgr-range-end", "right"), "0");
    assert.equal(valueOf(STYLE, VISUAL, "position"), "relative");
  });
});
