"use strict";

/**
 * @file test/css-pool-chart-measures.test.js
 * @description The two measuring lines under the chart of a position in
 *   its entire pool, and the label under each
 *   (src/client/web/css/9mm-pos-mgr.css): where a label goes under its
 *   line, how wide it may be, and when the second line is drawn under the
 *   first.
 *
 *   The lower line's label starts where its line starts, and the upper
 *   line's ends where its line ends. dashboard-pool-chart-draw.js gives
 *   each line where it starts and how long it is, as two figures of its
 *   own, and the stylesheet makes of them the column beside the label:
 *   as wide as the line is far from that end of the chart, and narrower
 *   when the label needs the room, so a label never leaves the chart.
 *
 *   Side by side, each label keeps to its own half of the chart, so the
 *   two never run into each other, whatever they say. Under each other,
 *   each has the chart's whole width. The second goes under the first in
 *   an item too narrow for two labels side by side, as on a phone, and
 *   wherever the script says so (`data-rows`). In a window of the
 *   dashboard's least width, 750 pixels, the chart has room for the two
 *   side by side, and there they are. Their row has no set height: it is
 *   as high as the two it holds.
 *
 *   Read from the stylesheet itself (test/helpers/css-rules.js): a jsdom
 *   page computes neither the cascade nor a container's width.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { plainCss, inside, ruleOf, valueOf } = require("./helpers/css-rules");

const CSS = plainCss("9mm-pos-mgr.css");

const ROW = ".\\39 mm-pos-mgr-pool-chart-measures";
const ONE = ".\\39 mm-pos-mgr-pool-chart-measure";
const FIRST = `${ONE}-lower`;
const SECOND = `${ONE}-upper`;
const LINE = `${ONE}-line`;
const LABEL = `${ONE}-label`;
const BOTH_SHOWN = `${ROW}:not(:has([hidden]))`;
const SIDE_BY_SIDE = `${ROW}[data-rows="1"]:not(:has([hidden]))`;
const UNDER = `${ROW}[data-rows="2"]`;

/** Where a line starts and how long it is, as the script gives them. */
const FROM = "var(--measure-from)";
const LENGTH = "var(--measure-length)";

/** The whole width of the chart, and half of it less half a gap. */
const WHOLE = "100cqw";
const HALF = /^calc\(50cqw - \d+px\)$/;

/*-
 *  How wide the chart is in a window of the dashboard's least width, 750
 *  pixels: some 580 pixels, and a little less in a window with a
 *  scrollbar of its own. Seen in a browser.
 */
const CHART_AT_LEAST_WIDTH = 560;

/**
 * Each block of rules the stylesheet has for an item under some width.
 * @returns {{under: number, at: number, rules: string}[]}  The width in
 *   pixels, where the block starts in the stylesheet, and its rules.
 */
function narrowItems() {
  const blocks = [];
  const opening = /@container \(width < (\d+)px\) \{/g;
  for (let m = opening.exec(CSS); m !== null; m = opening.exec(CSS))
    blocks.push({
      under: Number(m[1]),
      at: m.index,
      rules: inside(CSS, m.index + m[0].length),
    });
  return blocks;
}

/** The one block of them that puts the second line under the first. */
function stacking() {
  const found = narrowItems().filter(
    (block) =>
      valueOf(block.rules, `${BOTH_SHOWN} ${SECOND}`, "grid-row") === "2",
  );
  assert.equal(found.length, 1, "one block puts the second under the first");
  return found[0];
}

describe("the chart's two measuring lines", () => {
  it("are in one row that is as high as the two it holds, each as wide as the chart", () => {
    assert.equal(valueOf(CSS, ROW, "display"), "grid");
    assert.equal(valueOf(CSS, ROW, "grid-template-columns"), "minmax(0, 1fr)");
    assert.equal(valueOf(CSS, ONE, "grid-area"), "1 / 1");
    for (const selector of [ROW, ONE, UNDER])
      for (const property of ["height", "min-height", "position", "top"])
        assert.equal(valueOf(CSS, selector, property), null, selector);
  });

  it("are drawn from where the script says, as long as it says", () => {
    assert.equal(valueOf(CSS, LINE, "margin-left"), FROM);
    assert.equal(valueOf(CSS, LINE, "width"), LENGTH);
    assert.equal(valueOf(CSS, LINE, "grid-column"), "1 / -1");
  });

  it("stay hidden when hidden, though each has a display of its own", () => {
    for (const selector of [ROW, ONE]) {
      assert.notEqual(valueOf(CSS, selector, "display"), null, selector);
      assert.equal(valueOf(CSS, `${selector}[hidden]`, "display"), "none");
    }
  });
});

describe("the label under a measuring line", () => {
  it("starts where the lower line starts, and gives way to stay inside the chart", () => {
    assert.equal(
      valueOf(CSS, FIRST, "grid-template-columns"),
      `minmax(0, ${FROM}) auto minmax(0, 1fr)`,
    );
    assert.equal(valueOf(CSS, `${FIRST} ${LABEL}`, "text-align"), "left");
    assert.equal(valueOf(CSS, LABEL, "grid-column"), "2");
  });

  it("ends where the upper line ends, and gives way to stay inside the chart", () => {
    assert.equal(
      valueOf(CSS, SECOND, "grid-template-columns"),
      `minmax(0, 1fr) auto minmax(0, calc(100% - ${FROM} - ${LENGTH}))`,
    );
    assert.equal(valueOf(CSS, `${SECOND} ${LABEL}`, "text-align"), "right");
  });

  it("keeps to its own half of the chart when the two are side by side", () => {
    assert.match(valueOf(CSS, `${SIDE_BY_SIDE} ${LABEL}`, "max-width"), HALF);
  });

  it("has the chart's whole width otherwise, and goes on to a next line past it", () => {
    assert.equal(valueOf(CSS, LABEL, "max-width"), WHOLE);
    assert.equal(valueOf(CSS, LABEL, "white-space"), null);
    assert.equal(valueOf(CSS, LABEL, "width"), null);
  });
});

describe("the second measuring line, under the first", () => {
  it("is so wherever the script says, at any width", () => {
    assert.equal(valueOf(CSS, `${UNDER} ${SECOND}`, "grid-row"), "2");
  });

  it("is so in an item too narrow for two labels side by side whenever both are shown, each label with the chart's whole width", () => {
    const narrow = stacking();
    assert.equal(
      valueOf(narrow.rules, `${SIDE_BY_SIDE} ${LABEL}`, "max-width"),
      WHOLE,
    );
    // The narrow item's rule comes after the one it overrides, which it
    // is exactly as strong as.
    assert.ok(narrow.at > CSS.indexOf(`${SIDE_BY_SIDE} ${LABEL} {`));
    assert.notEqual(ruleOf(CSS, `${SIDE_BY_SIDE} ${LABEL}`), null);
  });

  it("is not so in a window of the dashboard's least width, where the chart has room for the two side by side", () => {
    assert.ok(stacking().under <= CHART_AT_LEAST_WIDTH);
  });
});
