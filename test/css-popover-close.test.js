"use strict";

/**
 * @file test/css-popover-close.test.js
 * @description The close button of a small pop-over, the ✕ at the top
 *   right of the details of a bar of the chart under Position Stats, and
 *   of the card that shows a hover text of the range bar at a click
 *   (src/client/web/css/9mm-pos-mgr.css, with the two buttons in
 *   src/client/web/index.html): its size, how much of the screen answers
 *   for it under a finger, that its ✕ stands in its exact middle, and
 *   that it takes the pointer in a card that lets the pointer through.
 *
 *   Each is a figure or a pair of rules the button cannot be used
 *   without. A control under 24 pixels is hard to hit with a mouse, and
 *   one under 44 with a finger. The margin that answers for the button on
 *   a touch screen is placed against the button itself: against anything
 *   else, it would cover the card and close the details at any tap. And
 *   the card of the chart's details lets the pointer through to the bars
 *   under it, so its close button is clicked only if it takes the pointer
 *   back.
 *
 *   The ✕ is a drawing and not a letter. A letter stands where its font
 *   puts it, and each system draws ✕ from a font of its own, so in a
 *   button this small it shows above or below the middle. A drawing that
 *   is a block of its own is centered by the button, both ways. The
 *   button has no display of its own, so its hidden attribute, which the
 *   chart's details use, hides it.
 *
 *   Read from the stylesheet and the page themselves
 *   (test/helpers/css-rules.js): a jsdom page computes neither the
 *   cascade nor what a pointer is over.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, inside, valueOf, px } = require("./helpers/css-rules");
const { indexHtmlDocument } = require("./helpers/index-html");

const CSS = plainCss("9mm-pos-mgr.css");
const page = indexHtmlDocument();

const CLOSE = ".\\39 mm-pos-mgr-popover-close";
const DRAWING = `${CLOSE}-x`;
const CARD = ".\\39 mm-pos-mgr-pool-chart-details";
const TOUCH_SCREEN = "@media (pointer: coarse) {";

/** The least a control may be each way, and the least under a finger. */
const LEAST = 24;
const LEAST_UNDER_A_FINGER = 44;

/** Every close button of a small pop-over in the page. */
const buttons = () => [
  ...page.getElementsByClassName("9mm-pos-mgr-popover-close"),
];

describe("the close button of a small pop-over", () => {
  it("is at least 24 pixels each way", () => {
    assert.ok(px(CSS, CLOSE, "min-width") >= LEAST);
    assert.ok(px(CSS, CLOSE, "min-height") >= LEAST);
  });

  it("answers for at least 44 pixels each way on a touch screen, by a margin around itself", () => {
    const at = CSS.indexOf(TOUCH_SCREEN);
    assert.notEqual(at, -1, "the stylesheet has rules for a touch screen");
    const touch = inside(CSS, at + TOUCH_SCREEN.length);
    const margin = -px(touch, `${CLOSE}::after`, "inset");
    assert.ok(margin > 0, "the margin reaches out from the button");
    for (const side of ["min-width", "min-height"])
      assert.ok(px(CSS, CLOSE, side) + 2 * margin >= LEAST_UNDER_A_FINGER);
    assert.equal(valueOf(touch, `${CLOSE}::after`, "position"), "absolute");
    assert.equal(valueOf(CSS, CLOSE, "position"), "relative");
  });

  it("takes the pointer in the chart's details, which let the pointer through", () => {
    assert.equal(valueOf(CSS, CARD, "pointer-events"), "none");
    assert.equal(valueOf(CSS, `${CARD} ${CLOSE}`, "pointer-events"), "auto");
  });
});

describe("the ✕ of a small pop-over's close button", () => {
  it("is a drawing in each button, with no letter beside it for a font to place", () => {
    assert.deepEqual(
      buttons().map((button) => button.id),
      ["rangeHintClose", "poolChartDetClose"],
    );
    for (const button of buttons()) {
      assert.equal(button.textContent, "", button.id);
      assert.deepEqual(
        [...button.children].map((part) => part.tagName.toLowerCase()),
        ["svg"],
        button.id,
      );
      const drawing = button.firstElementChild;
      assert.deepEqual(
        [...drawing.classList],
        ["9mm-pos-mgr-popover-close-x"],
        button.id,
      );
      // The button's own label names it; the drawing says nothing.
      assert.equal(drawing.getAttribute("aria-hidden"), "true", button.id);
      assert.match(button.getAttribute("aria-label"), /^Close/, button.id);
    }
  });

  it("stands in the button's exact middle: a block of its own, as wide as it is high, which the button centers", () => {
    assert.equal(valueOf(CSS, DRAWING, "display"), "block");
    assert.equal(valueOf(CSS, DRAWING, "margin"), "0 auto");
    assert.equal(px(CSS, DRAWING, "width"), px(CSS, DRAWING, "height"));
    assert.ok(px(CSS, DRAWING, "width") < px(CSS, CLOSE, "min-width"));
    // A button centers what it holds; padding that is more on one side
    // than the other would move it from the middle.
    assert.equal(valueOf(CSS, CLOSE, "padding"), "0");
  });

  it("takes the button's color, so it changes with the button", () => {
    assert.equal(valueOf(CSS, DRAWING, "stroke"), "currentcolor");
    assert.equal(valueOf(CSS, DRAWING, "fill"), "none");
    assert.notEqual(valueOf(CSS, `${CLOSE}:hover`, "color"), null);
  });
});

describe("a small pop-over's close button that is hidden", () => {
  it("stays hidden by its attribute, the button having no display of its own", () => {
    assert.equal(valueOf(CSS, CLOSE, "display"), null);
    assert.ok(page.getElementById("poolChartDetClose").hidden);
  });
});
