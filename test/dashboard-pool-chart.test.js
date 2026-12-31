"use strict";

/**
 * @file test/dashboard-pool-chart.test.js
 * @description The chart under Position Stats, Your Position in the Entire
 *   Pool: where it is, that the dashboard's start sets it up, when the bot
 *   is asked for it, and which of its parts the page shows for a managed,
 *   an unmanaged and a closed position, across a switch, and when the pool
 *   could not be read.
 *
 *   Driven on the page's own markup (src/client/web/index.html) through
 *   its own switch (`activateByTokenId`) and poll (`pollNow`), with the
 *   server's answers scripted (test/helpers/pool-chart-page.js). Where the
 *   bars go is test/dashboard-pool-chart-draw.test.js's, the details of a
 *   bar test/dashboard-pool-chart-details.test.js's, a tab no one is at
 *   test/dashboard-pool-chart-idle.test.js's, and the bars themselves the
 *   bot's (test/pool-bars.test.js).
 */

require("global-jsdom/register");

const fs = require("node:fs");
const path = require("node:path");
const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const {
  openChartPage,
  chartAnswer,
  answerTo,
  answered,
} = require("./helpers/pool-chart-page");

const TITLE = "Your Position in the Entire Pool";

let page, el, server;

before(async () => {
  page = await openChartPage();
  ({ el, server } = page);
});

/** Which of the chart's parts shows: its item's `data-state`, or none. */
const state = () => el("poolChart").dataset.state ?? null;
const asked = () => server.asked.length;
const bandAt = () => el("poolChartBand").getAttribute("x");

/**
 * Run `work` with the chart's answers held back, as a slow chain's are,
 * until it calls the `release` it is given.
 *
 * @param {(body: object) => boolean} holds  Which requests to hold.
 * @param {(release: () => Promise<void>) => Promise<void>} work
 */
async function withChartHeld(holds, work) {
  const real = server.chart;
  const held = [];
  server.chart = (body) =>
    holds(body)
      ? new Promise((give) => held.push(() => give(real(body))))
      : real(body);
  const release = async () => {
    for (const give of held.splice(0)) give();
    await page.settled();
  };
  try {
    await work(release);
  } finally {
    server.chart = real;
    await release();
  }
}

/** Have the bot read the managed position's pool again, and poll. */
async function botReadsAgain() {
  server.readAt += 1;
  await page.polled();
}

describe("the chart's place", () => {
  it("is the first item under Position Stats, under the name it was given", () => {
    const item = el("poolChart");
    const grid = item.parentElement;
    assert.equal(grid.firstElementChild, item);
    assert.equal(grid.previousElementSibling.textContent, "Position Stats");
    const [label] = item.querySelector(".stat-label").childNodes;
    assert.equal(label.textContent.trim(), TITLE);
  });

  it("is hidden with the page's other graphics while a position's figures are stale", () => {
    const body = el("poolChart").querySelector("[data-position-graphic]");
    assert.ok(body.contains(el("poolChartSvg")));
    assert.ok(body.contains(el("poolChartMeasures")));
  });
});

describe("the chart's set-up", () => {
  it("is run from the dashboard's start, so a bar shows its details and the chart follows its width", () => {
    /*-
     *  dashboard-init.js is the page's entry point, and loading it runs
     *  the whole page, so it is read rather than run. This file's page
     *  calls `bindPoolChart` itself (test/helpers/pool-chart-page.js), so
     *  without this case the real page could lose the call with every
     *  other case passing: it is made once, among the page's other
     *  controls, and not inside a function that might never be called.
     */
    const src = fs.readFileSync(
      path.join(__dirname, "../src/client/web/js/dashboard-init.js"),
      "utf8",
    );
    assert.deepEqual(src.match(/^bindPoolChart\(\);$/gm), ["bindPoolChart();"]);
    assert.equal(src.split("bindPoolChart(").length, 2, "and only there");
  });
});

describe("a managed position's chart", () => {
  it("is asked of the bot with the position's own range and liquidity, and shown", async () => {
    await page.switchTo(page.managed);
    assert.deepEqual(server.asked.at(-1), {
      tokenId: "101",
      token0: page.managed.token0,
      token1: page.managed.token1,
      fee: 2500,
      tickLower: -100,
      tickUpper: 150,
      liquidity: "1000000000000000000000",
    });
    assert.equal(state(), "chart");
    assert.equal(bandAt(), "360");
    assert.notEqual(el("poolChartPool1").getAttribute("d"), "");
    assert.notEqual(el("poolChartOwn0").getAttribute("d"), "");
  });

  it("names the two coins, the price, and whose price the measuring lines are of", async () => {
    await page.switchTo(page.managed);
    assert.equal(el("poolChartKey0").textContent, "AAA");
    assert.equal(el("poolChartKey1").textContent, "BBB");
    assert.equal(el("poolChartAxisTitle").textContent, "Price: BBB per AAA");
    assert.equal(el("poolChartMeasureLowerPct").textContent, "8.61% drop");
    assert.equal(el("poolChartMeasureUpperPct").textContent, "8.87% increase");
    for (const side of ["Lower", "Upper"])
      assert.equal(
        el(`poolChartMeasure${side}Of`).textContent,
        "AAA $usd price",
      );
  });

  it("is not asked for again while the bot's reading of the pool is the same", async () => {
    await page.switchTo(page.managed);
    const before = asked();
    for (let i = 0; i < 3; i++) await page.polled();
    assert.equal(asked(), before);
  });

  it("is read again once the bot has read the pool again, the chart staying meanwhile", async () => {
    await page.switchTo(page.managed);
    const before = asked();
    await withChartHeld(
      () => true,
      async (release) => {
        await botReadsAgain();
        assert.equal(asked(), before + 1);
        assert.equal(state(), "chart");
        // One request is out at a time, whatever the bot reads meanwhile.
        await botReadsAgain();
        assert.equal(asked(), before + 1);
        await release();
        assert.equal(state(), "chart");
        // The reading that came while it was out is asked for next.
        await page.polled();
        assert.equal(asked(), before + 2);
      },
    );
  });

  it("shows what the new reading holds", async () => {
    await page.switchTo(page.managed);
    assert.equal(el("poolChartPrice").getAttribute("x1"), "400");
    const real = server.chart;
    // The price has moved up two ticks of the pool's spacing.
    server.chart = async (body) =>
      answered(
        chartAnswer({
          own: { ...body, liquidity: BigInt(body.liquidity) },
          tick: 100,
        }),
      );
    try {
      await botReadsAgain();
      assert.equal(el("poolChartPrice").getAttribute("x1"), "440");
    } finally {
      server.chart = real;
      await botReadsAgain();
    }
    assert.equal(el("poolChartPrice").getAttribute("x1"), "400");
  });

  it("says so when the pool could not be read, and asks again at the bot's next reading", async () => {
    await page.switchTo(page.managed);
    const real = server.chart;
    server.chart = async () =>
      answered({ ok: false, error: "The pool could not be read" }, 503);
    try {
      await botReadsAgain();
      assert.equal(state(), "failed");
      const before = asked();
      await page.polled();
      assert.equal(asked(), before, "not asked again at the same reading");
    } finally {
      server.chart = real;
    }
    await botReadsAgain();
    assert.equal(state(), "chart");
  });

  it("says so when the server gives no answer at all", async () => {
    await page.switchTo(page.managed);
    const real = server.chart;
    server.chart = async () => {
      throw new TypeError("Failed to fetch");
    };
    try {
      await botReadsAgain();
      assert.equal(state(), "failed");
    } finally {
      server.chart = real;
    }
    await botReadsAgain();
    assert.equal(state(), "chart");
  });

  it("has a part for each state, a line of text for each but the chart", () => {
    const parts = [
      ...el("poolChart").querySelectorAll("[data-pool-chart-state]"),
    ];
    assert.deepEqual(
      parts.map((part) => part.dataset.poolChartState),
      ["reading", "failed", "nothing", "chart"],
    );
    assert.deepEqual(
      parts.slice(0, 3).map((part) => part.textContent),
      [
        "Reading the pool\u2026",
        "The pool could not be read.",
        "This position holds no coins in the pool, so there is nothing to chart.",
      ],
    );
  });
});

describe("an unmanaged position's chart", () => {
  it("is asked for with that position's details, by its own range and liquidity", async () => {
    const position = page.newUnmanaged({
      tickLower: -200,
      tickUpper: 300,
      liquidity: "7000000000000000000000",
    });
    await page.switchTo(position);
    assert.deepEqual(server.asked.at(-1), {
      tokenId: position.tokenId,
      token0: position.token0,
      token1: position.token1,
      fee: 2500,
      tickLower: -200,
      tickUpper: 300,
      liquidity: "7000000000000000000000",
    });
    assert.equal(state(), "chart");
    // Its band is its own: from tick -200 to tick 300.
    assert.equal(bandAt(), "320");
    assert.equal(el("poolChartBand").getAttribute("width"), "200");
  });

  it("shows a line of text while its pool is read", async () => {
    const position = page.newUnmanaged();
    await withChartHeld(
      (body) => body.tokenId === position.tokenId,
      async (release) => {
        await page.switchTo(position);
        assert.equal(state(), "reading");
        await release();
        assert.equal(state(), "chart");
      },
    );
  });
});

describe("a closed position", () => {
  it("has a line of text in place of a chart, which the bot answers without a reading", async () => {
    await page.switchTo(page.managed);
    await page.switchTo(page.closed);
    assert.equal(server.asked.at(-1).tokenId, "301");
    assert.equal(server.asked.at(-1).liquidity, "0");
    assert.deepEqual(answerTo(server.asked.at(-1)), {
      ok: true,
      position: null,
    });
    assert.equal(state(), "nothing");
  });
});

describe("a switch of the position on screen", () => {
  it("takes the chart away at once", async () => {
    await page.switchTo(page.managed);
    assert.equal(state(), "chart");
    page.modules.positions.activateByTokenId(page.newUnmanaged().tokenId);
    assert.equal(state(), null);
    await page.settled();
    assert.equal(state(), "chart");
  });

  it("drops an answer that comes for a position no longer on screen", async () => {
    const position = page.newUnmanaged({ tickLower: -500, tickUpper: 500 });
    await withChartHeld(
      (body) => body.tokenId === position.tokenId,
      async (release) => {
        await page.switchTo(position);
        assert.equal(state(), "reading");
        await page.switchTo(page.managed);
        assert.equal(state(), "chart");
        assert.equal(bandAt(), "360");
        await release();
        // Still the managed position's chart, not the one that came late.
        assert.equal(state(), "chart");
        assert.equal(bandAt(), "360");
      },
    );
  });
});

describe("its circle-i", () => {
  it("opens help that names the pool's two coins and quotes the shipped settings", async () => {
    await page.switchTo(page.managed);
    el("poolChart").querySelector("[data-param-help]").click();
    const dialog = el("9mm-param-help-modal");
    const text = dialog.textContent.replace(/\s+/g, " ");
    assert.equal(dialog.querySelector("h3").textContent, TITLE);
    assert.match(
      text,
      /holds only BBB at prices below the current price, and only AAA at prices above it/,
    );
    assert.match(
      text,
      /holds 99% of the pool.s coins by worth, which leaves out 0\.5% at each end/,
    );
    assert.match(
      text,
      /change in the \$usd price of AAA, with the \$usd price of BBB staying/,
    );
    assert.match(text, /each time it checks the position, every 5 minutes,/);
    dialog.remove();
  });
});
