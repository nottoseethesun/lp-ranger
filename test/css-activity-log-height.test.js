"use strict";

/**
 * @file test/css-activity-log-height.test.js
 * @description How high the Activity Log's list is
 *   (src/client/web/css/style.css). Beside the Price Range Monitor it
 *   fills its panel, which is as high as that panel, and scrolls inside.
 *   A list with a height of its own stops short of the panel's bottom
 *   there whenever the Price Range Monitor is the higher of the two.
 *
 *   To fill the panel the list asks for no height of its own, so with
 *   the two panels in one column, where no panel beside it gives the row
 *   a height, it would have none and show no entry. There it has a set
 *   height, and that rule must stand in the very block that puts the row
 *   in one column.
 *
 *   Read from the stylesheet itself (test/helpers/css-rules.js): a jsdom
 *   page lays nothing out.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, inside, valueOf, px } = require("./helpers/css-rules");

const CSS = plainCss("style.css");

const LIST = ".activity-list";
const PANEL = ".card:has(> .activity-list)";
const ROWS = ".row.c2, .row.c3, .row.c2-hist";
const ONE_COLUMN = "@media (width <= 1980px) {";

describe("the Activity Log's list", () => {
  it("fills its panel beside the Price Range Monitor, and scrolls inside", () => {
    assert.equal(valueOf(CSS, PANEL, "display"), "flex");
    assert.equal(valueOf(CSS, PANEL, "flex-direction"), "column");
    assert.equal(valueOf(CSS, LIST, "flex"), "1 1 0");
    assert.equal(valueOf(CSS, LIST, "overflow-y"), "auto");
  });

  it("has no height of its own there, to stop it short of the panel's bottom", () => {
    assert.equal(valueOf(CSS, LIST, "height"), null);
    assert.equal(valueOf(CSS, LIST, "max-height"), null);
  });

  it("has a set height wherever the two panels are in one column", () => {
    const at = CSS.indexOf(ONE_COLUMN);
    assert.notEqual(at, -1, "the stylesheet has rules for a narrower page");
    const narrow = inside(CSS, at + ONE_COLUMN.length);
    assert.equal(valueOf(narrow, ROWS, "grid-template-columns"), "1fr");
    assert.equal(valueOf(narrow, LIST, "flex"), "none");
    assert.ok(px(narrow, LIST, "max-height") > 0);
  });
});
