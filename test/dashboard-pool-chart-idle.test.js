"use strict";

/**
 * @file test/dashboard-pool-chart-idle.test.js
 * @description The chart under Position Stats, Your Position in the Entire
 *   Pool, in a tab no one is at: it keeps the chart it has, since a chart
 *   nobody sees is worth no read of the chain, and is read again at the
 *   first reading after someone comes back
 *   (src/client/web/js/dashboard-pool-chart.js, by
 *   src/client/web/js/dashboard-idle.js).
 *
 *   The dashboard counts a tab as unattended after fifteen minutes with no
 *   input. This file stands in for `setTimeout` for its whole run, so those
 *   minutes pass at the test's word and no timer of that length is left
 *   waiting. It is a file of its own for that, and because the idle
 *   tracker, once started, stays started.
 */

require("global-jsdom/register");

const { describe, it, before, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const { openChartPage } = require("./helpers/pool-chart-page");

/** How long with no input before the dashboard counts the tab unattended. */
const NO_INPUT_MS = 15 * 60_000;

let page, server, idle;

before(async () => {
  page = await openChartPage();
  ({ server } = page);
  mock.timers.enable({ apis: ["setTimeout"] });
  idle = await import("../src/client/web/js/dashboard-idle.js");
  // As dashboard-init.js starts it.
  idle.startBrowserIdleTracker();
});

after(() => mock.timers.reset());

const state = () => page.el("poolChart").dataset.state ?? null;
const asked = () => server.asked.length;

/** Have the bot read the managed position's pool again, and poll. */
async function botReadsAgain() {
  server.readAt += 1;
  await page.polled();
}

describe("the chart in a tab no one is at", () => {
  it("is read again at each reading of the pool while someone is there", async () => {
    await page.switchTo(page.managed);
    assert.equal(idle.isBrowserPaused(), false);
    const before = asked();
    await botReadsAgain();
    assert.equal(asked(), before + 1);
  });

  it("keeps the chart it has once the tab has had no input for fifteen minutes", async () => {
    mock.timers.tick(NO_INPUT_MS);
    assert.equal(idle.isBrowserPaused(), true);
    const before = asked();
    await botReadsAgain();
    await botReadsAgain();
    assert.equal(asked(), before);
    assert.equal(state(), "chart");
  });

  it("still shows the chart of a position that comes on screen meanwhile", async () => {
    const before = asked();
    await page.switchTo(page.newUnmanaged());
    assert.equal(idle.isBrowserPaused(), true);
    assert.equal(asked(), before + 1);
    assert.equal(state(), "chart");
    await page.switchTo(page.managed);
    assert.equal(asked(), before + 2);
    assert.equal(state(), "chart");
  });

  it("is read again at the first poll after someone comes back", async () => {
    await botReadsAgain();
    const before = asked();
    await page.polled();
    assert.equal(asked(), before, "still no one there");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    assert.equal(idle.isBrowserPaused(), false);
    // The reading that came while no one was there is asked for now.
    await page.polled();
    assert.equal(asked(), before + 1);
    assert.equal(state(), "chart");
  });
});
