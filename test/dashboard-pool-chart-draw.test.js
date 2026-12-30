"use strict";

/**
 * @file test/dashboard-pool-chart-draw.test.js
 * @description Where the chart under Position Stats, Your Position in the
 *   Entire Pool, puts its bars, its band, its current price, the prices
 *   under it and its two measuring lines
 *   (src/client/web/js/dashboard-pool-chart-draw.js).
 *
 *   Each chart is of an answer the bot's own bars make of a made-up pool
 *   (test/helpers/pool-chart-page.js), laid out for a size the test names
 *   and drawn on the page's own elements (src/client/web/index.html). When
 *   the page asks for a chart, and the details of a bar, are
 *   test/dashboard-pool-chart.test.js's and
 *   test/dashboard-pool-chart-details.test.js's.
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const { chartAnswer, showIndexHtml } = require("./helpers/pool-chart-page");

/** The size the charts are laid out for, and the height that leaves the bars. */
const SIZE = { width: 800, height: 260 };
const PLOT_HEIGHT = 230;
const TOP = 6;

/** A position inside the pool's range, holding a fifth of each of its ticks. */
const OWN = { tickLower: -100, tickUpper: 150, liquidity: 10n ** 21n };
const FULL_RANGE = { tickLower: -887250, tickUpper: 887250 };

let draw;

before(async () => {
  showIndexHtml();
  draw = await import("../src/client/web/js/dashboard-pool-chart-draw.js");
});

const el = (id) => document.getElementById(id);
const worthOf = (answer, coins) => coins.amount0 * answer.price + coins.amount1;
const within = (actual, wanted, by, what) =>
  assert.ok(
    Math.abs(actual - wanted) <= by,
    `${what}: ${actual}, wanted ${wanted} within ${by}`,
  );

/** The boxes of one of the drawing's four shapes. */
function boxesOf(id) {
  return (el(id).getAttribute("d") ?? "")
    .split("M")
    .slice(1)
    .map((box) => {
      const [left, bottom, top, right] = box.match(/\d+/g).map(Number);
      return { left, bottom, top, right };
    });
}

/** The prices written under the bars: each figure and how far across it is. */
function pricesWritten() {
  return [...el("poolChartAxis").querySelectorAll(".tick")].map((tick) => ({
    text: tick.querySelector("text").textContent,
    at: Number(tick.getAttribute("transform").match(/[\d.]+/)[0]),
  }));
}

/** Lay an answer out and draw it on the page. */
function drawn(answer, size = SIZE) {
  const layout = draw.layoutPoolChart(answer, size);
  draw.drawPoolChart(layout);
  return layout;
}

describe("where the bars go", () => {
  it("gives every tick the same width, left to right over the whole drawing", () => {
    const answer = chartAnswer({ own: OWN });
    const { bars } = draw.layoutPoolChart(answer, SIZE);
    assert.equal(bars.length, answer.bars.length);
    assert.equal(bars.length, 40);
    bars.forEach((bar, i) => {
      assert.equal(bar.left, i * 20, `bar ${i} starts`);
      assert.equal(bar.right, i * 20 + 20, `bar ${i} ends`);
      assert.equal(bar.ticks, 1);
      assert.equal(bar.bar, answer.bars[i]);
    });
  });

  it("has every bar end where the next starts, at any width, so no gap is left to draw", () => {
    /*-
     *  A gap would be one of the page's pixels. That is less than one of
     *  the screen's in a browser zoomed out, and the screen then draws
     *  some of the gaps and not others.
     */
    const answer = chartAnswer({ own: OWN });
    for (const width of [800, 716, 437, 300, 123, 61]) {
      const { bars } = draw.layoutPoolChart(answer, { width, height: 260 });
      assert.equal(bars[0].left, 0, `the first bar at ${width} wide`);
      assert.equal(bars.at(-1).right, width, `the last bar at ${width} wide`);
      bars.slice(1).forEach((bar, i) => {
        assert.equal(bar.left, bars[i].right, `bar ${i + 1} at ${width} wide`);
        assert.ok(bar.right > bar.left, `bar ${i + 1} has a width`);
      });
    }
  });

  it("makes a bar as high as its tick's coins are worth, the fullest reaching the top", () => {
    const answer = chartAnswer({ own: OWN });
    const { bars, plotHeight } = draw.layoutPoolChart(answer, SIZE);
    assert.equal(plotHeight, PLOT_HEIGHT);
    const worths = answer.bars.map((bar) => worthOf(answer, bar.pool));
    const most = Math.max(...worths);
    assert.equal(Math.min(...bars.map((bar) => bar.top)), TOP);
    bars.forEach((bar, i) =>
      within(
        PLOT_HEIGHT - bar.top,
        (worths[i] / most) * (PLOT_HEIGHT - TOP),
        0.5,
        `the height of bar ${i}`,
      ),
    );
    // The ticks three positions cover are higher than those one covers.
    assert.ok(bars[20].top < bars[0].top);
  });

  it("draws the position's own bar to the pool's scale, and none where it holds no coins", () => {
    const answer = chartAnswer({ own: OWN });
    const { bars } = draw.layoutPoolChart(answer, SIZE);
    const own = bars.filter((bar) => bar.bar.own !== null);
    assert.deepEqual(
      own.map((bar) => bar.fromTick),
      [-100, -50, 0, 50, 100],
    );
    for (const bar of own)
      within(
        PLOT_HEIGHT - bar.ownTop,
        (PLOT_HEIGHT - bar.top) / 5,
        1,
        `the position's bar at tick ${bar.fromTick}`,
      );
    for (const bar of bars.filter((b) => b.bar.own === null))
      assert.equal(bar.ownTop, PLOT_HEIGHT, `tick ${bar.fromTick}`);
  });

  it("never draws a bar of the position's lower than a thin strip", () => {
    const answer = chartAnswer({ own: { ...OWN, liquidity: 10n ** 12n } });
    const { bars } = draw.layoutPoolChart(answer, SIZE);
    const own = bars.filter((bar) => bar.bar.own !== null);
    assert.equal(own.length, 5);
    for (const bar of own) assert.equal(PLOT_HEIGHT - bar.ownTop, 3);
  });

  it("puts the current price at its tick, and the band where the position starts and stops", () => {
    const answer = chartAnswer({ own: OWN });
    const layout = draw.layoutPoolChart(answer, SIZE);
    // Ticks -1000 to 1000 over 800 pixels: tick 0 is halfway.
    assert.equal(layout.priceX, 400);
    assert.deepEqual(layout.band, {
      left: 360,
      right: 460,
      hasLower: true,
      hasUpper: true,
    });
  });

  it("has no edge on a side where the position covers every price", () => {
    const answer = chartAnswer({
      own: { ...FULL_RANGE, liquidity: 10n ** 21n },
    });
    assert.deepEqual(answer.toEdgePct, { lower: null, upper: null });
    const layout = drawn(answer);
    assert.deepEqual(layout.band, {
      left: 0,
      right: 800,
      hasLower: false,
      hasUpper: false,
    });
    // An edge with no height is no line.
    for (const id of ["poolChartBandLower", "poolChartBandUpper"])
      assert.equal(el(id).getAttribute("y2"), "0", id);
    const oneSided = drawn(
      chartAnswer({ own: { ...OWN, tickLower: FULL_RANGE.tickLower } }),
    );
    assert.equal(oneSided.band.hasLower, false);
    assert.equal(oneSided.band.hasUpper, true);
    assert.equal(el("poolChartBandLower").getAttribute("y2"), "0");
    assert.equal(el("poolChartBandUpper").getAttribute("y2"), "230");
  });
});

describe("a pool with more ticks than the drawing has pixels", () => {
  const fine = () =>
    chartAnswer({
      tickSpacing: 1,
      others: [
        { tickLower: -2000, tickUpper: 2000, liquidity: 10n ** 21n },
        { tickLower: -300, tickUpper: 500, liquidity: 2n * 10n ** 21n },
      ],
      own: { tickLower: -120, tickUpper: 81, liquidity: 10n ** 21n },
    });

  it("draws each group of ticks as its fullest, and says how many a bar stands for", () => {
    const answer = fine();
    const layout = draw.layoutPoolChart(answer, { width: 300, height: 260 });
    const { bars } = layout;
    assert.ok(bars.length <= 150, `${bars.length} bars in 300 pixels`);
    assert.ok(bars.length > 100, `${bars.length} bars in 300 pixels`);
    assert.equal(bars[0].fromTick, answer.chart.tickLower);
    assert.equal(bars[bars.length - 1].toTick, answer.chart.tickUpper);
    bars.forEach((bar, i) => {
      if (i > 0) assert.equal(bar.fromTick, bars[i - 1].toTick, `bar ${i}`);
      assert.equal(bar.ticks, bar.toTick - bar.fromTick);
      const stoodFor = answer.bars.filter(
        (b) => b.fromTick >= bar.fromTick && b.toTick <= bar.toTick,
      );
      const most = Math.max(...stoodFor.map((b) => worthOf(answer, b.pool)));
      assert.ok(stoodFor.includes(bar.bar), `bar ${i} shows one of its ticks`);
      assert.equal(
        worthOf(answer, bar.bar.pool),
        most,
        `bar ${i} is its fullest`,
      );
    });
    assert.equal(layout.ticksPerBar, Math.max(...bars.map((bar) => bar.ticks)));
    assert.ok(layout.ticksPerBar > 1);
  });

  it("never groups across an edge of the position", () => {
    const answer = fine();
    const { bars } = draw.layoutPoolChart(answer, { width: 300, height: 260 });
    for (const edge of [-120, 81])
      assert.ok(
        bars.some((bar) => bar.fromTick === edge),
        `a bar starts at the position's edge ${edge}`,
      );
    for (const bar of bars) {
      const inside = bar.fromTick >= -120 && bar.toTick <= 81;
      assert.equal(bar.bar.own !== null, inside, `ticks from ${bar.fromTick}`);
    }
  });
});

describe("on the page", () => {
  it("colors the coins by their side of the price, and cuts the price's own bar there", () => {
    // The price is inside its tick: halfway through bar 20.
    const layout = drawn(chartAnswer({ own: OWN, tick: 25 }));
    assert.equal(layout.priceX, 410);
    const second = boxesOf("poolChartPool1");
    const first = boxesOf("poolChartPool0");
    assert.equal(second.length, 21);
    assert.equal(first.length, 20);
    assert.ok(second.every((box) => box.right <= 410));
    assert.ok(first.every((box) => box.left >= 410));
    assert.deepEqual(
      [second[20].left, second[20].right, first[0].left, first[0].right],
      [400, 410, 410, 420],
    );
    assert.equal(second[20].top, first[0].top);
    // The position's own, over them: its five ticks, the price's cut too.
    const own = [...boxesOf("poolChartOwn1"), ...boxesOf("poolChartOwn0")];
    assert.deepEqual(
      own.map((box) => [box.left, box.right]),
      [
        [360, 380],
        [380, 400],
        [400, 410],
        [410, 420],
        [420, 440],
        [440, 460],
      ],
    );
    for (const box of [...second, ...first, ...own])
      assert.equal(box.bottom, PLOT_HEIGHT);
    assert.equal(el("poolChartPrice").getAttribute("x1"), "410");
    assert.equal(el("poolChartBand").getAttribute("x"), "360");
    assert.equal(el("poolChartBand").getAttribute("width"), "100");
  });

  it("draws the current price's dashes over a dark stripe, at the same place and as high", () => {
    drawn(chartAnswer({ own: OWN, tick: 25 }));
    const at = (id) =>
      ["x1", "x2", "y1", "y2"].map((name) => el(id).getAttribute(name));
    assert.deepEqual(at("poolChartPrice"), [
      "410",
      "410",
      "0",
      String(PLOT_HEIGHT),
    ]);
    assert.deepEqual(at("poolChartPriceCasing"), at("poolChartPrice"));
    // The stripe comes first in the drawing, so the dashes are over it.
    assert.equal(
      el("poolChartPrice").previousElementSibling,
      el("poolChartPriceCasing"),
    );
  });

  /** A pool whose coins lie over nearly four powers of ten of price. */
  const wide = () =>
    chartAnswer({
      others: [{ tickLower: -46050, tickUpper: 46050, liquidity: 10n ** 21n }],
      own: OWN,
    });

  it("writes round prices under the bars, the powers of ten first", () => {
    drawn(wide());
    const written = pricesWritten();
    const texts = written.map((price) => price.text);
    for (const power of ["0.1", "1", "10"])
      assert.ok(texts.includes(power), `${power} among ${texts}`);
    assert.deepEqual(
      texts.map(Number),
      texts.map(Number).sort((a, b) => a - b),
    );
    // Each is one figure and its zeros: 0.02, 50.
    for (const text of texts) assert.match(text, /^(0\.0*)?[1-9]0*$/);
  });

  it("writes none too near another, nor so near an end that it would leave the chart", () => {
    for (const answer of [wide(), chartAnswer({ own: OWN })]) {
      drawn(answer);
      const written = pricesWritten();
      assert.ok(written.length >= 3, `${written.length} prices`);
      written.forEach((price, i) => {
        assert.ok(
          price.at >= 40 && price.at <= 760.5,
          `${price.text} at ${price.at}`,
        );
        if (i > 0)
          assert.ok(
            price.at - written[i - 1].at >= 175,
            `${written[i - 1].text} and ${price.text}`,
          );
      });
    }
  });

  it("steps evenly through a range too narrow for round prices", () => {
    // Prices from about 0.905 to about 1.105: one power of ten, and no more.
    drawn(chartAnswer({ own: OWN }));
    assert.deepEqual(
      pricesWritten().map((price) => price.text),
      ["0.95", "1", "1.05"],
    );
  });

  it("still writes prices enough to read a narrow chart by", () => {
    for (const answer of [wide(), chartAnswer({ own: OWN })]) {
      drawn(answer, { width: 300, height: 200 });
      const written = pricesWritten();
      assert.ok(written.length >= 2, `${written.map((p) => p.text)}`);
      written.forEach((price, i) => {
        if (i > 0) assert.ok(price.at - written[i - 1].at >= 75);
      });
    }
  });
});

describe("the two measuring lines", () => {
  /*-
   *  A line as the page has it. Where it starts and how long it is are two
   *  figures of its own, which the stylesheet places it and its label by.
   */
  const measure = (side) => {
    const line = el(`poolChartMeasure${side}`);
    return {
      hidden: line.hidden,
      from: line.style.getPropertyValue("--measure-from"),
      length: line.style.getPropertyValue("--measure-length"),
      pct: el(`poolChartMeasure${side}Pct`).textContent,
      of: el(`poolChartMeasure${side}Of`).textContent,
    };
  };

  it("run from each edge of the position to the pool's edge on that side", () => {
    // Edges a quarter of the chart in from each end, which a percent is exact for.
    const answer = chartAnswer({
      own: { tickLower: -500, tickUpper: 500, liquidity: 10n ** 21n },
    });
    assert.deepEqual(
      [answer.pool.tickLower, answer.pool.tickUpper],
      [-1000, 1000],
    );
    const { lower, upper, rows } = draw.measuresOf(answer);
    assert.deepEqual(
      [lower.from, lower.to, lower.leftPct, lower.widthPct],
      [-1000, -500, 0, 25],
    );
    assert.deepEqual(
      [upper.from, upper.to, upper.leftPct, upper.widthPct],
      [500, 1000, 75, 25],
    );
    assert.equal(rows, 1);
    draw.drawMeasures(answer, "AAA $usd price");
    // From tick -500 down to -1000, and from 500 up to 1000.
    assert.deepEqual(measure("Lower"), {
      hidden: false,
      from: "0%",
      length: "25%",
      pct: "4.88% drop",
      of: "AAA $usd price",
    });
    assert.deepEqual(measure("Upper"), {
      hidden: false,
      from: "75%",
      length: "25%",
      pct: "5.13% increase",
      of: "AAA $usd price",
    });
    assert.equal(el("poolChartMeasures").hidden, false);
    assert.equal(el("poolChartMeasures").dataset.rows, "1");
  });

  it("say how far the price moves as a drop or an increase, to two decimals, the thousands separated", () => {
    assert.equal(draw.moveLabel(-38.214), "38.21% drop");
    assert.equal(draw.moveLabel(64.9), "64.90% increase");
    assert.equal(draw.moveLabel(999.999), "1,000.00% increase");
    assert.equal(draw.moveLabel(23878.1), "23,878.10% increase");
    assert.equal(draw.moveLabel(1634380.004), "1,634,380.00% increase");
    assert.equal(draw.moveLabel(0), "0%");
  });

  it("read 0% where the position's edge is the pool's own", () => {
    const answer = chartAnswer({
      own: { tickLower: -1000, tickUpper: 1000, liquidity: 10n ** 21n },
    });
    draw.drawMeasures(answer, "AAA $usd price");
    for (const [side, from] of [
      ["Lower", "0%"],
      ["Upper", "100%"],
    ])
      assert.deepEqual(measure(side), {
        hidden: false,
        from,
        length: "0%",
        pct: "0%",
        of: "AAA $usd price",
      });
  });

  it("go on two rows for a position wholly outside the range holding the pool's coins", () => {
    // Below every other position: both of its edges are under the pool's.
    const answer = chartAnswer({
      own: { tickLower: -3000, tickUpper: -2500, liquidity: 10n ** 12n },
    });
    assert.equal(answer.pool.tickLower, -1000);
    draw.drawMeasures(answer, "AAA $usd price");
    assert.equal(el("poolChartMeasures").dataset.rows, "2");
    assert.deepEqual(measure("Lower"), {
      hidden: false,
      from: "0%",
      length: "50%",
      pct: "22.14% increase",
      of: "AAA $usd price",
    });
    assert.deepEqual(measure("Upper"), {
      hidden: false,
      from: "12.5%",
      length: "87.5%",
      pct: "41.90% increase",
      of: "AAA $usd price",
    });
  });

  it("go on two rows when the chart starts at a current price below both the pool and the position", () => {
    /*-
     *  The lower line then starts inside the chart, not at its left end,
     *  and its label, which starts where the line does, could reach the
     *  upper line's.
     */
    const answer = chartAnswer({
      own: { tickLower: -500, tickUpper: 500, liquidity: 10n ** 21n },
      tick: -3000,
    });
    assert.deepEqual(
      [answer.pool.tickLower, answer.pool.tickUpper],
      [-1000, 1000],
    );
    assert.equal(answer.chart.tickLower, -3000);
    const { lower, upper, rows } = draw.measuresOf(answer);
    assert.deepEqual([lower.from, lower.to], [-1000, -500]);
    assert.deepEqual([upper.from, upper.to], [500, 1000]);
    assert.ok(lower.leftPct > 0, "the lower line starts inside the chart");
    assert.equal(rows, 2);
    draw.drawMeasures(answer, "AAA $usd price");
    assert.equal(el("poolChartMeasures").dataset.rows, "2");
    // With the price back between them, the two are side by side again.
    draw.drawMeasures(
      chartAnswer({
        own: { tickLower: -500, tickUpper: 500, liquidity: 10n ** 21n },
      }),
      "AAA $usd price",
    );
    assert.equal(el("poolChartMeasures").dataset.rows, "1");
  });

  it("are left out on a side with no edge, and take no room when there is neither", () => {
    draw.drawMeasures(
      chartAnswer({ own: { ...OWN, tickLower: FULL_RANGE.tickLower } }),
      "AAA $usd price",
    );
    assert.equal(measure("Lower").hidden, true);
    assert.equal(measure("Upper").hidden, false);
    assert.equal(el("poolChartMeasures").hidden, false);
    draw.drawMeasures(
      chartAnswer({ own: { ...FULL_RANGE, liquidity: 10n ** 21n } }),
      "AAA $usd price",
    );
    assert.equal(measure("Lower").hidden, true);
    assert.equal(measure("Upper").hidden, true);
    assert.equal(el("poolChartMeasures").hidden, true);
    // And they come back with the next position that has edges.
    draw.drawMeasures(chartAnswer({ own: OWN }), "AAA $usd price");
    assert.equal(el("poolChartMeasures").hidden, false);
  });
});
