"use strict";

/**
 * @file test/dashboard-pool-chart-names.test.js
 * @description What the chart under Position Stats, Your Position in the
 *   Entire Pool, calls the pool's two coins
 *   (src/client/web/js/dashboard-pool-chart.js): each coin's symbol from
 *   the chain's token list, as "WPLS", and not the dashboard's own name
 *   for the coin, which is its name on the chain and the longer of the
 *   two. A coin the list leaves out keeps the dashboard's name, and
 *   either is cut to twelve characters. A coin with neither is "Token 0"
 *   or "Token 1", by which of the pool's two it is.
 *
 *   The names are beside the legend's two colors, in the line that says
 *   what the chart's prices are in, under the two measuring lines and in
 *   a bar's details. The token list is read as the page starts, which may
 *   be after a chart is on screen, so the dashboard names that chart's
 *   coins again once the list is read (`renamePoolChartCoins`; that
 *   startup calls it is test/dashboard-token-logos.test.js's).
 *
 *   Driven on the page's own markup with the server's answers scripted
 *   (test/helpers/pool-chart-page.js). The token list is read through a
 *   scripted fetch, so no test asks an outside service.
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const { openChartPage } = require("./helpers/pool-chart-page");

/** A symbol of the list's that is longer than the chart has room for. */
const LONG = "ABCDEFGHIJKLMNOP";
const CUT = "ABCDEFGHIJKL\u2026";

let page, el, chart, chain, logos;

before(async () => {
  page = await openChartPage();
  ({ el } = page);
  ({ chart } = page.modules);
  chain = await import("../src/client/web/js/dashboard-chain.js");
  logos = await import("../src/client/web/js/dashboard-token-logos.js");
});

const text = (id) => el(id).textContent;
/** Every place outside a bar's details where the chart names a coin. */
const names = () => ({
  first: text("poolChartKey0"),
  second: text("poolChartKey1"),
  prices: text("poolChartAxisTitle"),
  lower: text("poolChartMeasureLowerOf"),
  upper: text("poolChartMeasureUpperOf"),
});
/** The names as the chart has them from the dashboard's own names. */
const OWN = {
  first: "AAA",
  second: "BBB",
  prices: "Price: BBB per AAA",
  lower: "AAA $usd price",
  upper: "AAA $usd price",
};
/** The names as the chart has them from the token list's symbols. */
const LISTED = {
  first: "TKA",
  second: CUT,
  prices: `Price: ${CUT} per TKA`,
  lower: "TKA $usd price",
  upper: "TKA $usd price",
};

/** Have the page read a token list that names the managed position's coins. */
async function readTokenList() {
  await chain.loadActiveChain({
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        chainId: "pulsechain",
        displayName: "PulseChain",
        tokenListUrls: ["https://list.example/tokens.json"],
      }),
    }),
    onUnanswered: () => {},
    onAnswered: () => {},
  });
  await logos.loadTokenLogos({
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tokens: [
          { address: page.managed.token0, symbol: "TKA" },
          { address: page.managed.token1, symbol: LONG },
        ],
      }),
    }),
  });
}

/** Keep the details of the bar the current price is in. */
function keepDetails() {
  el("poolChartPlot").dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(el("poolChartDetails").hidden, false);
}

describe("the chart's names for the pool's two coins", () => {
  it("are the dashboard's own names for them until the token list is read", async () => {
    await page.switchTo(page.managed);
    assert.equal(el("poolChart").dataset.state, "chart");
    assert.deepEqual(names(), OWN);
  });

  it("become the list's symbols, a long one cut to twelve characters, when the dashboard names a chart on screen again", async () => {
    await page.switchTo(page.managed);
    await readTokenList();
    // Reading the list changes nothing by itself: the dashboard says when.
    assert.deepEqual(names(), OWN);
    chart.renamePoolChartCoins(page.managed);
    assert.deepEqual(names(), LISTED);
  });

  it("change in a bar's details that are open, which stay open", async () => {
    await readTokenList();
    await page.switchTo(page.closed);
    await page.switchTo(page.managed);
    keepDetails();
    const said = text("poolChartDetPrice");
    assert.match(said, new RegExp(` ${CUT} per TKA$`));
    // The same chart under the dashboard's own names, as before the list.
    await logos.loadTokenLogos({
      fetchFn: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ tokens: [] }),
      }),
    });
    chart.renamePoolChartCoins(page.managed);
    assert.equal(el("poolChartDetails").hidden, false);
    assert.equal(
      text("poolChartDetPrice"),
      said.replace(`${CUT} per TKA`, "BBB per AAA"),
    );
    assert.deepEqual(names(), OWN);
  });

  it("are the list's symbols from the start for a chart shown once the list is read", async () => {
    await readTokenList();
    await page.switchTo(page.closed);
    await page.switchTo(page.managed);
    assert.equal(el("poolChart").dataset.state, "chart");
    assert.deepEqual(names(), LISTED);
  });

  it("are left as they are when the dashboard names the chart of a position that is not the one on screen, or of none", async () => {
    await readTokenList();
    await page.switchTo(page.closed);
    await page.switchTo(page.managed);
    // Another position of the same wallet, of two other coins.
    const another = {
      ...page.managed,
      tokenId: "999",
      token0: "0x" + "b1".repeat(20),
      token1: "0x" + "b2".repeat(20),
      token0Symbol: "CCC",
      token1Symbol: "DDD",
    };
    for (const position of [another, null, undefined]) {
      chart.renamePoolChartCoins(position);
      assert.deepEqual(names(), LISTED);
    }
  });

  it("say which coin it is for one with neither a symbol in the list nor a name of the dashboard's", async () => {
    await readTokenList();
    await page.switchTo(page.closed);
    await page.switchTo(page.managed);
    // The position on screen, as the store holds one whose names were not read.
    const unnamed = {
      ...page.managed,
      token0: "0x" + "b1".repeat(20),
      token1: "0x" + "b2".repeat(20),
      token0Symbol: undefined,
      token1Symbol: "",
    };
    chart.renamePoolChartCoins(unnamed);
    assert.deepEqual(names(), {
      first: "Token 0",
      second: "Token 1",
      prices: "Price: Token 1 per Token 0",
      lower: "Token 0 $usd price",
      upper: "Token 0 $usd price",
    });
  });

  it("are written nowhere while no chart is on screen", async () => {
    await readTokenList();
    await page.switchTo(page.closed);
    const before = names();
    assert.equal(el("poolChart").dataset.state, "nothing");
    chart.renamePoolChartCoins(page.closed);
    chart.clearPoolChart();
    chart.renamePoolChartCoins(page.managed);
    assert.deepEqual(names(), before);
  });
});
