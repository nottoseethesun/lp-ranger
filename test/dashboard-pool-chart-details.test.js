"use strict";

/**
 * @file test/dashboard-pool-chart-details.test.js
 * @description The details of one bar of the chart under Position Stats,
 *   Your Position in the Entire Pool: what pointing at a bar, clicking it
 *   and the keyboard show, how the card's close button closes them, what
 *   the details say, and what becomes of them when the chart is drawn again
 *   (src/client/web/js/dashboard-pool-chart-details.js).
 *
 *   Driven on the page's own markup with the server's answers scripted
 *   (test/helpers/pool-chart-page.js). The chart is 800 pixels wide over
 *   ticks -1000 to 1000 of a pool whose spacing is 50, so each of its 40
 *   bars is 20 pixels: bar 19 is ticks -50 to 0, just under the price, and
 *   bar 20 is the tick the price is in.
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const {
  openChartPage,
  chartAnswer,
  answered,
  OTHERS,
} = require("./helpers/pool-chart-page");

const BLUR = "9mm-pos-mgr-privacy-blur";

let page, el, server, details;

before(async () => {
  page = await openChartPage();
  ({ el, server } = page);
  details =
    await import("../src/client/web/js/dashboard-pool-chart-details.js");
});

beforeEach(async () => {
  page.drawing.resize(800, 260);
  await page.switchTo(page.managed);
  details.closeBarDetails();
});

const plot = () => el("poolChartPlot");
const card = () => el("poolChartDetails");
const text = (id) => el(id).textContent;
const mark = () =>
  ["x", "width", "height"].map((name) =>
    el("poolChartMark").getAttribute(name),
  );

/** The pointer at a place over the drawing. */
function pointer(type, x, y = 100) {
  plot().dispatchEvent(
    new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }),
  );
}

/** A key pressed with the plot holding the keyboard; whether it was taken. */
function key(name) {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
  });
  plot().dispatchEvent(event);
  return event.defaultPrevented;
}

describe("pointing at a bar", () => {
  it("shows its ticks, its prices, the pool's coins in it and the position's own", () => {
    assert.equal(card().hidden, true);
    pointer("pointermove", 390);
    assert.equal(card().hidden, false);
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
    assert.equal(text("poolChartDetPrice"), "0.995013 to 1.000000 BBB per AAA");
    assert.equal(el("poolChartDetGrouped").hidden, true);
    // Below the price a tick holds only the second coin.
    assert.equal(text("poolChartDetPool0"), "0 AAA");
    assert.equal(text("poolChartDetPool1"), "12.48376 BBB");
    assert.equal(text("poolChartDetPoolUsd"), "$usd 6.24");
    assert.equal(text("poolChartDetPoolPct"), "6.77%");
    // The position holds a fifth of this tick's liquidity.
    assert.equal(el("poolChartDetOwnNone").hidden, true);
    assert.equal(el("poolChartDetOwn").hidden, false);
    assert.equal(text("poolChartDetOwn0"), "0 AAA");
    assert.equal(text("poolChartDetOwn1"), "2.496753 BBB");
    assert.equal(text("poolChartDetOwnUsd"), "$usd 1.25");
    assert.equal(text("poolChartDetOwnPct"), "20.00%");
  });

  it("says each figure as a phrase: a worth after its word, a percent before what it is a part of", () => {
    pointer("pointermove", 390);
    /** A row of the card as it reads, part by part. */
    const reads = (id) =>
      [...el(id).parentElement.children].map((part) => part.textContent);
    assert.deepEqual(reads("poolChartDetPoolUsd"), ["Worth", "$usd 6.24"]);
    assert.deepEqual(reads("poolChartDetPoolPct"), ["6.77%", "of the pool"]);
    assert.deepEqual(reads("poolChartDetOwnUsd"), ["Worth", "$usd 1.25"]);
    assert.deepEqual(reads("poolChartDetOwnPct"), ["20.00%", "of this tick"]);
  });

  it("marks the bar, and puts the card beside it on the side with more room", () => {
    pointer("pointermove", 390);
    assert.deepEqual(mark(), ["380", "20", "230"]);
    assert.equal(card().dataset.side, "after");
    assert.equal(card().style.left, "48.75%");
    pointer("pointermove", 610);
    assert.deepEqual(mark(), ["600", "20", "230"]);
    assert.equal(card().dataset.side, "before");
    assert.equal(card().style.left, "76.25%");
  });

  it("shows the first coin above the price, and both in the tick the price is in", async () => {
    pointer("pointermove", 430);
    assert.equal(text("poolChartDetTicks"), "Ticks 50 to 100");
    assert.equal(text("poolChartDetPool1"), "0 BBB");
    assert.match(text("poolChartDetPool0"), /^12\.\d+ AAA$/);
    // A price partway through its tick: that tick holds some of each coin.
    const real = server.chart;
    server.chart = async (body) =>
      answered(
        chartAnswer({
          own: { ...body, liquidity: BigInt(body.liquidity) },
          tick: 25,
        }),
      );
    try {
      server.readAt += 1;
      await page.polled();
      pointer("pointermove", 405);
      assert.equal(text("poolChartDetTicks"), "Ticks 0 to 50");
      assert.match(text("poolChartDetPool0"), /^6\.\d+ AAA$/);
      assert.match(text("poolChartDetPool1"), /^6\.\d+ BBB$/);
    } finally {
      server.chart = real;
      server.readAt += 1;
      await page.polled();
    }
  });

  it("says so where none of the position's coins are in the tick", () => {
    pointer("pointermove", 10);
    assert.equal(text("poolChartDetTicks"), "Ticks -1000 to -950");
    assert.equal(el("poolChartDetOwnNone").hidden, false);
    assert.equal(
      text("poolChartDetOwnNone"),
      "None of your coins are in this tick.",
    );
    assert.equal(el("poolChartDetOwn").hidden, true);
    assert.match(text("poolChartDetPoolPct"), /^1\.\d\d%$/);
  });

  it("closes when the pointer leaves the plot, or goes down among the prices", () => {
    pointer("pointermove", 390);
    assert.equal(card().hidden, false);
    pointer("pointerleave", 390);
    assert.equal(card().hidden, true);
    assert.deepEqual(mark(), ["380", "0", "0"]);
    pointer("pointermove", 390);
    assert.equal(card().hidden, false);
    pointer("pointermove", 390, 245);
    assert.equal(card().hidden, true);
  });
});

describe("a click on a bar", () => {
  it("keeps its details while the pointer goes to other bars or leaves", () => {
    pointer("click", 390);
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
    pointer("pointermove", 10);
    pointer("pointerleave", 10);
    assert.equal(card().hidden, false);
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
  });

  it("moves them to another bar clicked, and lets go when the kept bar is clicked", () => {
    pointer("click", 390);
    pointer("click", 10);
    assert.equal(text("poolChartDetTicks"), "Ticks -1000 to -950");
    pointer("click", 10);
    assert.equal(card().hidden, true);
    // Let go, the details follow the pointer again.
    pointer("pointermove", 390);
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
    pointer("pointerleave", 390);
    assert.equal(card().hidden, true);
  });
});

describe("the card's close button", () => {
  const close = () => el("poolChartDetClose");

  it("shows on details that are kept, and not on details that follow the pointer", () => {
    pointer("pointermove", 390);
    assert.equal(card().hidden, false);
    assert.equal(close().hidden, true);
    pointer("click", 390);
    assert.equal(close().hidden, false);
    pointer("click", 390);
    key("ArrowRight");
    assert.equal(close().hidden, false);
    assert.equal(close().getAttribute("aria-label"), "Close the details");
  });

  it("closes the details, and keeps none of the bar it is over", () => {
    pointer("click", 390);
    // The button is over the plot: this click of it is at a place over bar 0.
    close().dispatchEvent(
      new MouseEvent("click", { clientX: 10, clientY: 100, bubbles: true }),
    );
    assert.equal(card().hidden, true);
    assert.deepEqual(mark().slice(1), ["0", "0"]);
    // Let go, the details follow the pointer again.
    pointer("pointermove", 390);
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
    assert.equal(close().hidden, true);
  });

  it("leaves the keyboard with the plot, as Escape pressed on the button does", () => {
    key("ArrowRight");
    close().focus();
    close().click();
    assert.equal(document.activeElement, plot());
    key("ArrowRight");
    close().focus();
    close().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    assert.equal(card().hidden, true);
    assert.equal(document.activeElement, plot());
  });
});

describe("the keyboard", () => {
  it("starts at the bar the current price is in, and steps from bar to bar", () => {
    assert.equal(key("ArrowRight"), true);
    assert.equal(text("poolChartDetTicks"), "Ticks 0 to 50");
    key("ArrowRight");
    assert.equal(text("poolChartDetTicks"), "Ticks 50 to 100");
    key("ArrowLeft");
    key("ArrowLeft");
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
    details.closeBarDetails();
    key("ArrowLeft");
    assert.equal(text("poolChartDetTicks"), "Ticks 0 to 50");
  });

  it("goes to the first and the last bar, and stops at either end", () => {
    assert.equal(key("Home"), true);
    assert.equal(text("poolChartDetTicks"), "Ticks -1000 to -950");
    key("ArrowLeft");
    assert.equal(text("poolChartDetTicks"), "Ticks -1000 to -950");
    assert.equal(key("End"), true);
    assert.equal(text("poolChartDetTicks"), "Ticks 950 to 1000");
    key("ArrowRight");
    assert.equal(text("poolChartDetTicks"), "Ticks 950 to 1000");
  });

  it("keeps the details it shows, closes them at Escape, and leaves other keys alone", () => {
    key("ArrowRight");
    pointer("pointermove", 10);
    pointer("pointerleave", 10);
    assert.equal(text("poolChartDetTicks"), "Ticks 0 to 50");
    assert.equal(key("a"), false);
    assert.equal(key("Tab"), false);
    assert.equal(card().hidden, false);
    key("Escape");
    assert.equal(card().hidden, true);
  });

  it("is told to whoever cannot see the chart", () => {
    assert.equal(plot().getAttribute("tabindex"), "0");
    assert.equal(plot().getAttribute("aria-describedby"), "poolChartHint");
    assert.match(text("poolChartHint"), /arrow keys step from bar to bar/);
    assert.equal(card().getAttribute("aria-live"), "polite");
  });
});

describe("the figures", () => {
  it("are in $usd at the prices the position's other figures use", async () => {
    // The managed position's come with its status, an unmanaged one's with its details.
    pointer("pointermove", 390);
    assert.equal(text("poolChartDetPoolUsd"), "$usd 6.24");
    await page.switchTo(page.newUnmanaged());
    pointer("pointermove", 390);
    assert.equal(text("poolChartDetPool1"), "12.48376 BBB");
    assert.equal(text("poolChartDetPoolUsd"), "$usd 3.12");
    assert.equal(text("poolChartDetOwnUsd"), "$usd 0.62");
  });

  it("show a dash for $usd while a coin has no price, and the percents all the same", async () => {
    const real = server.managedPrices;
    try {
      for (const none of [
        { price0: 0.5, price1: 0 },
        { price0: null, price1: 0.5 },
        {},
      ]) {
        const which = JSON.stringify(none);
        server.managedPrices = none;
        server.readAt += 1;
        await page.polled();
        pointer("pointermove", 390);
        assert.equal(text("poolChartDetPoolUsd"), "\u2014", which);
        assert.equal(text("poolChartDetOwnUsd"), "\u2014", which);
        assert.equal(text("poolChartDetPoolPct"), "6.77%");
        assert.equal(text("poolChartDetOwnPct"), "20.00%");
        details.closeBarDetails();
      }
    } finally {
      server.managedPrices = real;
      server.readAt += 1;
      await page.polled();
    }
    pointer("pointermove", 390);
    assert.equal(text("poolChartDetPoolUsd"), "$usd 6.24");
  });

  it("say less than 0.01% for a part too small for two decimals", async () => {
    const tiny = page.newUnmanaged({ liquidity: "1000000000000" });
    await page.switchTo(tiny);
    pointer("pointermove", 390);
    assert.equal(text("poolChartDetOwnPct"), "less than 0.01%");
  });

  it("blur the position's own in Privacy Mode, its $usd worth by the threshold, and never the pool's", async () => {
    const blurred = (id) => el(id).classList.contains(BLUR);
    const real = server.managedPrices;
    el("privacySwitch").checked = true;
    page.modules.manage._togglePrivacy();
    try {
      pointer("pointermove", 390);
      assert.equal(blurred("poolChartDetOwn0"), true);
      assert.equal(blurred("poolChartDetOwn1"), true);
      assert.equal(blurred("poolChartDetPool0"), false);
      assert.equal(blurred("poolChartDetPool1"), false);
      // A worth no higher than the shipped threshold of $usd 99 stays readable.
      assert.equal(text("poolChartDetOwnUsd"), "$usd 1.25");
      assert.equal(blurred("poolChartDetOwnUsd"), false);
      // The coins' prices rise, and the same bar's worth is now above it.
      server.managedPrices = { price0: 100, price1: 100 };
      server.readAt += 1;
      await page.polled();
      assert.equal(text("poolChartDetOwnUsd"), "$usd 249.68");
      assert.equal(blurred("poolChartDetOwnUsd"), true);
      assert.equal(blurred("poolChartDetOwn1"), true);
      assert.equal(text("poolChartDetPoolUsd"), "$usd 1,248.38");
      assert.equal(blurred("poolChartDetPoolUsd"), false);
    } finally {
      server.managedPrices = real;
      el("privacySwitch").checked = false;
      page.modules.manage._togglePrivacy();
      server.readAt += 1;
      await page.polled();
    }
    assert.equal(blurred("poolChartDetOwn0"), false);
    assert.equal(blurred("poolChartDetOwnUsd"), false);
  });
});

describe("a chart with more ticks than pixels", () => {
  it("says a bar stands for several ticks, and shows the fullest of them", () => {
    assert.equal(el("poolChartGrouped").hidden, true);
    page.drawing.resize(60, 260);
    assert.equal(el("poolChartGrouped").hidden, false);
    assert.equal(
      text("poolChartGrouped"),
      "This pool has more ticks than the chart has room for, so each bar shows the fullest of up to 2 ticks.",
    );
    // Bars of three pixels, two ticks each: the one at 27 is ticks -100 to 0.
    pointer("pointermove", 29);
    assert.equal(el("poolChartDetGrouped").hidden, false);
    assert.equal(
      text("poolChartDetGrouped"),
      "The fullest of the 2 ticks this bar stands for",
    );
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
    page.drawing.resize(800, 260);
    assert.equal(el("poolChartGrouped").hidden, true);
  });
});

describe("the chart drawn again", () => {
  it("for another width keeps the details on their tick", () => {
    pointer("click", 390);
    page.drawing.resize(400, 260);
    assert.equal(card().hidden, false);
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
    assert.deepEqual(mark(), ["190", "10", "230"]);
    // Still kept, and still that bar: clicking it lets go.
    pointer("pointermove", 10);
    assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
    pointer("click", 195);
    assert.equal(card().hidden, true);
  });

  it("from another reading of the pool keeps them, with the figures as they now are", async () => {
    pointer("click", 390);
    assert.equal(text("poolChartDetPool1"), "12.48376 BBB");
    const real = server.chart;
    // Another position has come into the pool over the same ticks.
    server.chart = async (body) =>
      answered(
        chartAnswer({
          own: { ...body, liquidity: BigInt(body.liquidity) },
          others: [
            ...OTHERS,
            { tickLower: -100, tickUpper: 150, liquidity: 5n * 10n ** 21n },
          ],
        }),
      );
    try {
      server.readAt += 1;
      await page.polled();
      assert.equal(card().hidden, false);
      assert.equal(text("poolChartDetTicks"), "Ticks -50 to 0");
      assert.equal(text("poolChartDetPool1"), "24.96753 BBB");
      assert.equal(text("poolChartDetOwnPct"), "10.00%");
      pointer("pointerleave", 390);
      assert.equal(card().hidden, false, "still kept");
    } finally {
      server.chart = real;
      server.readAt += 1;
      await page.polled();
    }
  });

  it("closes them when the chart no longer reaches their tick", async () => {
    pointer("click", 10);
    assert.equal(text("poolChartDetTicks"), "Ticks -1000 to -950");
    const real = server.chart;
    // The pool's widest position has gone: its coins now start at tick -200.
    server.chart = async (body) =>
      answered(
        chartAnswer({
          own: { ...body, liquidity: BigInt(body.liquidity) },
          others: [OTHERS[1]],
        }),
      );
    try {
      server.readAt += 1;
      await page.polled();
      assert.equal(card().hidden, true);
      assert.deepEqual(mark().slice(1), ["0", "0"]);
    } finally {
      server.chart = real;
      server.readAt += 1;
      await page.polled();
    }
  });

  it("closes them at once when the position on screen changes", async () => {
    pointer("click", 390);
    assert.equal(card().hidden, false);
    // Before the next position's own answers have come.
    page.modules.positions.activateByTokenId(page.newUnmanaged().tokenId);
    assert.equal(card().hidden, true);
    assert.deepEqual(mark().slice(1), ["0", "0"]);
    await page.settled();
    assert.equal(card().hidden, true);
    // And no key brings back the details of a chart that is gone.
    await page.switchTo(page.managed);
    key("ArrowRight");
    page.modules.positions.activateByTokenId(page.closed.tokenId);
    assert.equal(card().hidden, true);
    await page.settled();
    assert.equal(key("ArrowRight"), false);
    assert.equal(card().hidden, true);
  });
});

describe("the bar under a place across the drawing", () => {
  const bars = [{ left: 0 }, { left: 20 }, { left: 40 }, { left: 60 }];

  it("is the last one starting at or before it", () => {
    for (const [x, bar] of [
      [0, 0],
      [19.9, 0],
      [20, 1],
      [45, 2],
      [60, 3],
      [79, 3],
    ])
      assert.equal(details.barAt(bars, x), bar, `at ${x}`);
  });

  it("is the first or the last for a place off either end", () => {
    assert.equal(details.barAt(bars, -5), 0);
    assert.equal(details.barAt(bars, 500), 3);
    assert.equal(details.barAt([{ left: 0 }], 7), 0);
  });
});
