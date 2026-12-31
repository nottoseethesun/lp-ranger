"use strict";

/**
 * @file test/helpers/pool-chart-page.js
 * @description For the tests of the chart under Position Stats, Your
 *   Position in the Entire Pool: the answers the bot gives for it, and the
 *   dashboard's own page with a scripted server to show them on.
 *
 *   `chartAnswer` makes an answer with the bot's own bars
 *   (src/bot/pool-bars.js) from a made-up pool, as the server sends it, so
 *   the page is tested on the shape the bot really answers with.
 *
 *   `openChartPage` puts src/client/web/index.html's body into the test's
 *   document and joins the dashboard's modules as dashboard-init.js does,
 *   with the server's answers scripted. jsdom lays nothing out, so two
 *   things a browser gives the chart are stood in for: the size of its
 *   drawing, which a test sets (`drawing.resize`), and the notice that the
 *   size changed (`ResizeObserver`), which that same call gives. A caller
 *   registers jsdom (`global-jsdom/register`) before calling it.
 */

const assert = require("node:assert/strict");
const { madeUpPool } = require("./made-up-pool");
const { learnActiveChain } = require("./active-chain");
const { learnUiSettings } = require("./ui-settings");
const { indexHtmlDocument } = require("./index-html");
const { poolBars } = require("../../src/bot/pool-bars");
const { loadShippedDefaults } = require("../../src/lib/load-merged-defaults");
const { shippedFigures } = require("../../scripts/build-manual-content");

const WALLET = "0x1111111111111111111111111111111111111111";
const PM = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";

/** The pool every test position is in: its spacing, as its fee tier has it. */
const FEE = 2500;
const TICK_SPACING = 50;

/** The other positions in that pool: a wide one, and a narrower, deeper one. */
const OTHERS = [
  { tickLower: -1000, tickUpper: 1000, liquidity: 10n ** 21n },
  { tickLower: -200, tickUpper: 300, liquidity: 3n * 10n ** 21n },
];

/**
 * The answer the bot gives about a position in a made-up pool: its own
 * bars, as the server sends them.
 *
 * @param {object} o
 * @param {{tickLower: number, tickUpper: number, liquidity: bigint}} o.own
 *   The position asked about.
 * @param {object[]} [o.others]  The pool's other positions, `OTHERS`
 *   unless given.
 * @param {number} [o.tickSpacing]  The pool's, `TICK_SPACING` unless given.
 * @param {number} [o.tick]  The tick the price is in, 0 unless given.
 * @param {number} [o.block]  The block read at, 5000 unless given.
 * @returns {object}  `{ok: true, ...}` with the chart (`poolBars`).
 */
function chartAnswer({
  own,
  others = OTHERS,
  tickSpacing = TICK_SPACING,
  tick = 0,
  block = 5000,
}) {
  const pool = madeUpPool({ tickSpacing, tick, positions: [...others, own] });
  const reading = {
    block,
    tick: pool.tick,
    sqrtPriceX96: pool.sqrtPriceX96,
    ticks: [...pool.net]
      .sort((a, b) => a[0] - b[0])
      .map(([at, net]) => ({ tick: at, net })),
  };
  const settings = loadShippedDefaults(
    "bot-config-defaults.json",
  ).poolLiquidityChart;
  const chart = poolBars(reading, pool, own, settings);
  return JSON.parse(JSON.stringify({ ok: true, ...chart }));
}

/** What the bot answers a chart request with: a closed position has none. */
function answerTo(body) {
  const liquidity = BigInt(body.liquidity);
  if (liquidity === 0n) return { ok: true, position: null };
  return chartAnswer({
    own: { tickLower: body.tickLower, tickUpper: body.tickUpper, liquidity },
  });
}

/** A position's entry in the dashboard's store. */
function entry(tokenId, o = {}) {
  return {
    walletAddress: WALLET,
    contractAddress: PM,
    positionType: "nft",
    tokenId,
    token0: "0x" + "a1".repeat(20),
    token1: "0x" + "a2".repeat(20),
    token0Symbol: "AAA",
    token1Symbol: "BBB",
    fee: FEE,
    tickLower: o.tickLower ?? -100,
    tickUpper: o.tickUpper ?? 150,
    liquidity: o.liquidity ?? "1000000000000000000000",
  };
}

/** An answer as `fetch` gives one. */
function answered(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    clone() {
      return this;
    },
  };
}

/**
 * Let every request under way be answered and shown. The scripted server
 * answers at once, so a few turns of the event loop see every answer
 * through. No timer is used, so a test may stand in for the timers
 * (test/dashboard-pool-chart-idle.test.js).
 */
async function settled() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

/**
 * The scripted server. `readAt` is when the bot last read the managed
 * position's pool, which a test moves on to have the bot read it again.
 * `chart` answers a chart request, `details` an unmanaged position's
 * details; a test replaces either to hold an answer back or to fail.
 * `asked` keeps each chart request's body.
 */
function scriptedServer(managed) {
  const server = {
    readAt: 1000,
    managedPrices: { price0: 0.5, price1: 0.5 },
    detailsPrices: { price0: 0.25, price1: 0.25 },
    asked: [],
    chart: async (body) => answered(answerTo(body)),
  };
  const key = `pulsechain-${WALLET}-${PM}-${managed.tokenId}`;
  const hodl = { hodlAmount0: 1, hodlAmount1: 1, compoundedRemoved: 0 };
  server.status = () => ({
    global: {
      walletAddress: WALLET,
      managedPositions: [{ tokenId: managed.tokenId, status: "running" }],
    },
    positions: {
      [key]: {
        status: "running",
        running: true,
        rebalanceScanComplete: true,
        lifetimeScanComplete: true,
        poolState: {
          price: 1,
          tick: 0,
          decimals0: 18,
          decimals1: 18,
          readAt: server.readAt,
        },
        pnlSnapshot: {
          currentValue: 1206.46,
          snapshotDateUtc: "2026-12-01",
          ilInputs: {
            lpValue: 1206.46,
            residualValueUsd: null,
            ...server.managedPrices,
            cur: hodl,
            lt: hodl,
          },
        },
        positionStats: {
          compositionRatio: 0.5,
          balance0: "1.000000",
          balance1: "1.000000",
        },
      },
    },
  });
  server.details = async () =>
    answered({
      ok: true,
      poolState: { price: 1, tick: 0 },
      lowerPrice: 0.99,
      upperPrice: 1.01,
      amounts: { amount0: 1, amount1: 1 },
      value: 2,
      ...server.detailsPrices,
      feesUsd: 0,
    });
  server.fetch = async (url, request) => {
    if (url === "/api/position/pool-liquidity") {
      const body = JSON.parse(request.body);
      server.asked.push(body);
      return server.chart(body);
    }
    if (url === "/api/status") return answered(server.status());
    if (url === "/api/position/details") return server.details();
    if (/^\/api\/position\/\d+\/history$/.test(url))
      return answered({ exitValueUsd: 10, entryValueUsd: 9 });
    if (url === "/api/wallet/status")
      return answered({ loaded: true, locked: false, address: WALLET });
    if (url.startsWith("/api/is-position-managed"))
      return answered({ managed: url.endsWith(`-${managed.tokenId}`) });
    return answered({ ok: false });
  };
  return server;
}

/**
 * Stand in for the size a browser gives the chart's drawing and for its
 * notice that the size changed.
 *
 * @returns {{width: number, height: number, attach: Function,
 *   resize: Function}}  `attach(svg)` has the drawing report this size;
 *   `resize(width, height)` changes it and tells whoever watches.
 */
function drawingStandIn() {
  const watchers = [];
  const drawing = { width: 800, height: 260 };
  /*-
   *  TEST-ONLY global swap: the chart watches its width with the browser's
   *  ResizeObserver, takes no stand-in for it, and jsdom has none. This
   *  one stays for the whole file, which runs in a process of its own.
   */
  globalThis.ResizeObserver = class {
    constructor(onResize) {
      watchers.push(onResize);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  drawing.attach = (svg) => {
    svg.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: drawing.width,
      bottom: drawing.height,
      width: drawing.width,
      height: drawing.height,
    });
  };
  drawing.resize = (width, height) => {
    drawing.width = width;
    drawing.height = height;
    for (const onResize of watchers) onResize([]);
  };
  return drawing;
}

/** Put index.html's body into the test's document. */
function showIndexHtml() {
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    ...[...page.body.childNodes].map((n) => document.importNode(n, true)),
  );
}

/**
 * Open the dashboard's page with a scripted server and one managed
 * position, a closed one, and its first poll answered.
 *
 * @returns {Promise<object>}  `server` (`scriptedServer`); `drawing`
 *   (`drawingStandIn`); `managed` and `closed`, the two positions;
 *   `newUnmanaged(o)`, which adds an unmanaged position of a test's own;
 *   `switchTo(position)`, the position browser's switch; `polled()`, one
 *   status poll; `settled`; `el(id)`; and `modules`, the dashboard modules
 *   a test drives directly.
 */
async function openChartPage() {
  const managed = entry("101");
  const closed = entry("301", { liquidity: "0" });
  const server = scriptedServer(managed);
  const drawing = drawingStandIn();
  /*-
   *  TEST-ONLY global swap: the dashboard asks the server through the
   *  browser's fetch and takes no stand-in for it. It stays for the whole
   *  file, which runs in a process of its own.
   */
  globalThis.fetch = (url, request) => server.fetch(url, request);
  await learnActiveChain("pulsechain", "PulseChain");
  await learnUiSettings();
  showIndexHtml();
  const el = (id) => document.getElementById(id);
  drawing.attach(el("poolChartSvg"));
  const js = "../../src/client/web/js/";
  const store = await import(js + "dashboard-positions-store.js");
  const data = await import(js + "dashboard-data.js");
  const unmanaged = await import(js + "dashboard-unmanaged.js");
  const closedView = await import(js + "dashboard-closed-pos.js");
  const wallet = await import(js + "dashboard-wallet.js");
  const events = await import(js + "dashboard-events.js");
  const manage = await import(js + "dashboard-events-manage.js");
  const help = await import(js + "dashboard-param-help.js");
  const figures = await import(js + "dashboard-help-figures.js");
  const poll = await import(js + "dashboard-data-poll.js");
  const positions = await import(js + "dashboard-positions.js");
  const kpi = await import(js + "dashboard-data-kpi.js");
  const chart = await import(js + "dashboard-pool-chart.js");
  await wallet.checkWalletLocked();
  wallet.wallet.address = WALLET;
  // As dashboard-init.js joins them, and binds the page's clicks.
  positions.injectPositionDeps({
    fetchUnmanagedDetails: unmanaged.fetchUnmanagedDetails,
    enterClosedPosView: closedView.enterClosedPosView,
    exitClosedPosView: closedView.exitClosedPosView,
    isViewingClosedPos: closedView.isViewingClosedPos,
    resetHistoryFlag: data.resetHistoryFlag,
    pollNow: poll.pollNow,
    resetCurrentKpis: kpi._resetCurrentKpis,
  });
  events.bindAllEvents();
  help.bindParamHelpButtons();
  chart.bindPoolChart();
  // A dialog of help opens once the figures it quotes have arrived.
  await figures.loadHelpFigures({
    fetchFn: async () =>
      answered({ figures: shippedFigures(), botDefaults: {} }),
    warnFn: () => assert.fail("answered at once"),
    onUnanswered: () => {},
    onAnswered: () => {},
  });
  for (const p of [managed, closed]) store.posStore.add(p);
  const polled = async () => {
    poll.pollNow();
    await settled();
  };
  // The page learns which positions are managed, as its first poll does.
  await polled();
  let lastId = 200;
  return {
    server,
    drawing,
    managed,
    closed,
    newUnmanaged(o) {
      lastId += 1;
      const p = entry(String(lastId), o);
      store.posStore.add(p);
      return p;
    },
    async switchTo(p) {
      positions.activateByTokenId(p.tokenId);
      await settled();
    },
    polled,
    settled,
    el,
    modules: { chart, manage, positions },
  };
}

module.exports = {
  chartAnswer,
  answerTo,
  answered,
  entry,
  settled,
  showIndexHtml,
  drawingStandIn,
  openChartPage,
  OTHERS,
  TICK_SPACING,
};
